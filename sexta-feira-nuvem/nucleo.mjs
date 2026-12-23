// Núcleo da orquestração, sem interface. O chat de terminal usa esta classe,
// e a Capri poderá usar a mesma depois.
//
// Eventos:
//   texto       { delta }                              fala da Sexta-Feira
//   agente      { id, agente, tarefa, estado, ms }     iniciou | concluiu | falhou
//   ferramenta  { agente, ferramenta, alvo }           o que cada agente está usando
//   permissao   { id, agente, acao, alvo, detalhe }    responder com responder(id, sim)
//   permissao-fim { id }                               respondida ou cancelada
//   aviso       { mensagem }
//   modelos     { modelos }                            a equipe trocou de modelo
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as pausa } from 'node:timers/promises';
import { ambiente, executavel, provedoresComChave, RAIZ } from './opencode.mjs';

export function lerPerfis(arquivo = path.join(RAIZ, 'modelos.json')) {
  return JSON.parse(readFileSync(arquivo, 'utf8')).perfis;
}

/** Sem `nome`, usa o Claude se houver chave dele aqui, ou os gratuitos. */
export function escolherPerfil(nome, dados) {
  const perfis = lerPerfis();
  const escolhido = nome ?? (provedoresComChave(dados).includes('anthropic') ? 'claude' : 'gratis');
  if (!Object.hasOwn(perfis, escolhido))
    throw new Error(`Perfil desconhecido. Use: ${Object.keys(perfis).join(', ')}.`);
  return { nome: escolhido, ...perfis[escolhido] };
}

const provedorDe = (modelo) => modelo.split('/')[0];
const FALTA_COTA =
  'A cota gratuita acabou e não há outro modelo para usar. Ela costuma voltar no dia seguinte. ' +
  'Para usar agora, feche esta janela e abra o chave.cmd.';

/** Primeiro modelo disponível de cada agente. */
export function escolherModelos(agentes, disponiveis) {
  const escolhidos = {};
  for (const [agente, candidatos] of Object.entries(agentes)) {
    const modelo = candidatos.find((id) => disponiveis.has(id));
    if (!modelo)
      throw new Error(
        `Nenhum modelo disponível para "${agente}" (${candidatos.join(', ')}). ` +
          'Se ele precisa de chave, abra o chave.cmd. Se for gratuito, atualize o modelos.json.',
      );
    escolhidos[agente] = modelo;
  }
  return escolhidos;
}

async function portaLivre() {
  const servidor = net.createServer();
  await new Promise((ok, falha) => servidor.once('error', falha).listen(0, '127.0.0.1', ok));
  const { port } = servidor.address();
  await new Promise((ok) => servidor.close(ok));
  return port;
}

export class Orquestrador extends EventEmitter {
  constructor({ perfil, pasta, extra = {}, dados, limites } = {}) {
    super();
    Object.assign(this, { perfil, pasta, extra, dados });
    // Sem sinal do OpenCode, ele travou. Sem sinal do modelo, vale tentar outro.
    this.limites = { travado: 30000, resposta: 45000, ...limites };
    this.sessoes = new Map(); // id da sessão -> agente
    this.mensagens = new Map(); // id da mensagem -> uso
    this.tarefas = new Map();
    this.vistas = new Set();
    this.textos = new Set();
    this.pendentes = new Map(); // confirmações esperando o usuário
  }

  async iniciar() {
    const inicio = performance.now();
    this.esgotados = new Set(); // Provedores sem cota até a próxima abertura.
    // Palpite para subir uma vez só: quem tem chave, mais o OpenCode, que não precisa.
    const provaveis = [
      'opencode',
      ...provedoresComChave(this.dados),
      ...Object.keys(this.extra.provider ?? {}),
    ];
    this.modelos = Object.fromEntries(
      Object.entries(this.perfil.agentes).map(([agente, lista]) => [
        agente,
        lista.find((id) => provaveis.includes(provedorDe(id))) ?? lista[0],
      ]),
    );
    await this.#subir();
    const disponiveis = (this.disponiveis = await this.#disponiveis());
    const escolhidos = escolherModelos(this.perfil.agentes, disponiveis);
    this.reservas = this.perfil.agentes['sexta-feira'].filter((id) => disponiveis.has(id));
    if (JSON.stringify(escolhidos) !== JSON.stringify(this.modelos)) {
      // Um modelo preferido saiu do catálogo: sobe de novo com os reservas.
      this.modelos = escolhidos;
      await this.#derrubar();
      await this.#subir();
    }
    await this.#ouvir();
    await this.novaConversa();
    this.msInicio = performance.now() - inicio;
  }

  async novaConversa() {
    const sessao = await this.#api('POST', '/session', {
      title: 'Sexta-Feira',
      agent: 'sexta-feira',
    });
    this.principal = sessao.id;
    this.sessoes.set(sessao.id, 'sexta-feira');
  }

  /**
   * Envia um pedido e espera a resposta final. `sistema` é uma instrução só para este
   * pedido. Se o modelo da Sexta-Feira não der sinal, tenta os reservas.
   */
  async pedir(texto, { sistema } = {}) {
    if (this.ocupado) throw new Error('Já existe um pedido em andamento.');
    const antes = new Set(this.mensagens.keys());
    const inicio = performance.now();
    this.ocupado = true;
    this.cancelado = false;
    this.msPrimeira = null;
    this.inicioPedido = inicio;
    const corpo = {
      agent: 'sexta-feira',
      ...(sistema && { system: sistema }),
      parts: [{ type: 'text', text: texto }],
    };
    try {
      let r;
      let reiniciou = false;
      for (;;) {
        if (Object.values(this.modelos).some((id) => this.esgotados.has(provedorDe(id))))
          await this.#trocarProvedor();
        r = await this.#tentar(corpo);
        if (r.motivo === 'cota' && !this.cancelado) continue;
        if (this.cancelado || r.produziu || !(r.motivo || r.erro)) break;
        if (r.motivo === 'travado') {
          if (reiniciou)
            throw new Error('O OpenCode travou de novo. Feche a janela e abra outra vez.');
          reiniciou = true;
          this.emit('aviso', { mensagem: 'O OpenCode travou. Reiniciando e tentando de novo.' });
          await this.reiniciar();
          continue;
        }
        const reserva = this.reservas[this.reservas.indexOf(this.modelos['sexta-feira']) + 1];
        if (!reserva) break;
        this.emit('aviso', {
          mensagem: `${this.modelos['sexta-feira']} ${r.motivo ? 'não respondeu' : 'falhou'}. Tentando ${reserva}.`,
        });
        this.modelos['sexta-feira'] = reserva;
      }
      return {
        texto: r.texto ?? '',
        erro: this.cancelado
          ? 'Pedido interrompido.'
          : (r.erro ??
            (r.motivo ? 'Nenhum modelo respondeu. Tente de novo em alguns minutos.' : null)),
        ms: performance.now() - inicio,
        msPrimeira: this.msPrimeira,
        uso: this.uso((id) => !antes.has(id)),
      };
    } finally {
      this.ocupado = false;
      for (const id of this.pendentes.keys()) this.#fimDaPermissao(id);
    }
  }

  /** Uma tentativa com o modelo atual. `motivo` diz por que ela foi abandonada. */
  async #tentar(corpo) {
    const [provedor, ...modelo] = this.modelos['sexta-feira'].split('/');
    this.recebeu = this.produziu = false;
    const falaCompleta = new Promise((ok) => (this.aoTerminar = ok));
    const controle = new AbortController();
    let vigia;
    const desistir = new Promise((ok) => {
      this.semCota = () => ok({ motivo: 'cota' });
      const { travado, resposta } = this.limites;
      const inicio = performance.now();
      vigia = setInterval(() => {
        const ms = performance.now() - inicio;
        if (!this.recebeu && ms > travado) ok({ motivo: 'travado' });
        else if (!this.produziu && ms > resposta) ok({ motivo: 'calado' });
      }, 250);
    });
    const envio = this.#requisitar('POST', `/session/${this.principal}/message`, {
      corpo: { ...corpo, model: { providerID: provedor, modelID: modelo.join('/') } },
      signal: controle.signal,
    }).then((resposta) => resposta.json());
    envio.catch(() => {}); // Pode falhar depois de desistirmos.
    try {
      const resposta = await Promise.race([envio, desistir]);
      if (resposta.motivo) {
        controle.abort();
        if (resposta.motivo !== 'travado')
          await this.#requisitar('POST', `/session/${this.principal}/abort`, {
            signal: AbortSignal.timeout(5000),
          }).catch(() => {});
        return resposta;
      }
      this.#registrar(resposta.info);
      // A resposta pode chegar antes dos últimos pedaços da fala.
      await Promise.race([falaCompleta, pausa(2000, null, { ref: false })]);
      const { error } = resposta.info;
      return {
        produziu: this.produziu,
        erro: error ? (error.data?.message ?? error.name) : null,
        texto: resposta.parts
          .filter((parte) => parte.type === 'text')
          .map((parte) => parte.text)
          .join('\n'),
      };
    } finally {
      clearInterval(vigia);
    }
  }

  /** Reescolhe a equipe sem os provedores que ficaram sem cota. */
  async #trocarProvedor() {
    const restantes = new Set(
      [...this.disponiveis].filter((id) => !this.esgotados.has(provedorDe(id))),
    );
    let modelos;
    try {
      modelos = escolherModelos(this.perfil.agentes, restantes);
    } catch {
      throw new Error(FALTA_COTA);
    }
    this.modelos = modelos;
    this.reservas = this.perfil.agentes['sexta-feira'].filter((id) => restantes.has(id));
    this.emit('aviso', {
      mensagem: 'A cota gratuita acabou. Continuando com outro provedor, em uma conversa nova.',
    });
    this.emit('modelos', { modelos });
    await this.reiniciar();
  }

  /** O OpenCode ficaria horas repetindo um pedido sem cota. */
  #tratarEspera(p) {
    const agente = this.sessoes.get(p.sessionID) ?? 'agente';
    const { message, next } = p.status;
    const longa = next - Date.now() > 60000;
    if (!longa && !/usage (exceeded|limit)|quota|insufficient|credit/i.test(message))
      return this.emit('aviso', { mensagem: `${agente}: ${message}. Tentando de novo.` });
    this.esgotados.add(provedorDe(this.modelos[agente] ?? this.modelos['sexta-feira']));
    if (p.sessionID === this.principal) return this.semCota?.();
    // Um ajudante sem cota devolve erro à Sexta-Feira, que segue com o resto.
    this.emit('aviso', { mensagem: `${agente}: a cota do modelo dele acabou.` });
    void this.#requisitar('POST', `/session/${p.sessionID}/abort`).catch(() => {});
  }

  /** Sobe outro servidor. A conversa anterior se perde. */
  async reiniciar() {
    this.escuta?.abort();
    await this.#derrubar();
    await this.#subir();
    await this.#ouvir();
    await this.novaConversa();
  }

  async interromper() {
    this.cancelado = true;
    if (this.principal) await this.#api('POST', `/session/${this.principal}/abort`);
  }

  async responder(id, permitir) {
    if (!this.pendentes.has(id)) throw new Error('Essa confirmação já não vale.');
    await this.#api('POST', `/permission/${id}/reply`, { reply: permitir ? 'once' : 'reject' });
    this.#fimDaPermissao(id);
  }

  #fimDaPermissao(id) {
    if (this.pendentes.delete(id)) this.emit('permissao-fim', { id });
  }

  /** Pedidos, tokens e custo (US$) por agente. */
  uso(filtro = () => true) {
    const total = {};
    for (const [id, m] of this.mensagens) {
      if (!filtro(id)) continue;
      const linha = (total[m.agente] ??= {
        modelo: m.modelo,
        pedidos: 0,
        entrada: 0,
        saida: 0,
        custo: 0,
      });
      linha.pedidos++;
      linha.entrada += m.entrada;
      linha.saida += m.saida;
      linha.custo += m.custo;
    }
    return total;
  }

  async encerrar() {
    this.encerrando = true;
    this.escuta?.abort();
    await this.#derrubar();
  }

  async #subir() {
    this.senha = randomBytes(24).toString('hex');
    const agent = Object.fromEntries(
      Object.entries(this.modelos).map(([agente, model]) => [agente, { model }]),
    );
    // Sem porta definida, o OpenCode usaria a 4096, que pode ser do seu.
    const porta = String(await portaLivre());
    const processo = spawn(executavel(), ['serve', '--hostname', '127.0.0.1', '--port', porta], {
      cwd: this.pasta,
      env: {
        ...ambiente(this.dados),
        OPENCODE_SERVER_USERNAME: 'opencode',
        OPENCODE_SERVER_PASSWORD: this.senha,
        OPENCODE_CONFIG_CONTENT: JSON.stringify({
          ...this.extra,
          model: this.modelos['sexta-feira'],
          small_model: this.modelos['sexta-feira'],
          agent,
        }),
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.processo = processo;
    const matar = () => processo.kill('SIGKILL');
    process.once('exit', matar);
    processo.once('exit', () => process.off('exit', matar));
    this.base = await new Promise((resolve, reject) => {
      let saida = '';
      const limite = setTimeout(() => {
        processo.kill();
        reject(new Error('O OpenCode não respondeu em 60 segundos.'));
      }, 60000);
      const ler = (pedaco) => {
        saida = (saida + pedaco).slice(-4000);
        const url = saida.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
        if (url) {
          clearTimeout(limite);
          resolve(url);
        }
      };
      processo.stdout.on('data', ler);
      processo.stderr.on('data', ler);
      processo.once('error', (erro) => {
        clearTimeout(limite);
        reject(erro);
      });
      processo.once('exit', (codigo) => {
        clearTimeout(limite);
        reject(new Error(`O OpenCode fechou ao iniciar (código ${codigo}).\n${saida}`));
      });
    });
  }

  async #derrubar() {
    const processo = this.processo;
    if (!processo || processo.exitCode !== null || processo.signalCode !== null) return;
    const saiu = new Promise((resolve) => processo.once('exit', resolve));
    const forcar = setTimeout(() => processo.kill('SIGKILL'), 3000);
    processo.kill();
    await saiu;
    clearTimeout(forcar);
  }

  async #disponiveis() {
    const { all, connected } = await this.#api('GET', '/provider');
    return new Set(
      all
        .filter((provedor) => connected.includes(provedor.id))
        .flatMap((provedor) => Object.keys(provedor.models).map((id) => `${provedor.id}/${id}`)),
    );
  }

  async #requisitar(metodo, rota, { corpo, signal } = {}) {
    const resposta = await fetch(this.base + rota, {
      method: metodo,
      signal,
      headers: {
        authorization: 'Basic ' + Buffer.from(`opencode:${this.senha}`).toString('base64'),
        ...(corpo && { 'content-type': 'application/json' }),
      },
      body: corpo && JSON.stringify(corpo),
    });
    if (!resposta.ok)
      throw new Error(`OpenCode recusou ${rota} (${resposta.status}): ${await resposta.text()}`);
    return resposta;
  }

  async #api(metodo, rota, corpo) {
    return (await this.#requisitar(metodo, rota, { corpo })).json();
  }

  async #ouvir() {
    const escuta = (this.escuta = new AbortController());
    const resposta = await this.#requisitar('GET', '/event', { signal: escuta.signal });
    void (async () => {
      const texto = new TextDecoder();
      let resto = '';
      for await (const pedaco of resposta.body) {
        resto += texto.decode(pedaco, { stream: true });
        const blocos = resto.split('\n\n');
        resto = blocos.pop();
        for (const bloco of blocos) {
          const dados = bloco.split('\n').find((linha) => linha.startsWith('data:'));
          if (dados) this.#receber(JSON.parse(dados.slice(5)));
        }
      }
      throw new Error('conexão encerrada');
    })().catch((erro) => {
      if (!this.encerrando && !escuta.signal.aborted)
        this.emit('aviso', { mensagem: `Perdi o contato com o OpenCode: ${erro.message}` });
    });
  }

  #receber({ type, properties: p }) {
    if (p?.sessionID === this.principal || p?.info?.sessionID === this.principal) {
      this.recebeu ||= type === 'message.updated' && p.info.role === 'assistant';
      this.produziu ||=
        type === 'message.part.delta' ||
        (type === 'message.part.updated' && p.part.type === 'tool');
    }
    if (type === 'message.updated') this.#registrar(p.info);
    else if (type === 'message.part.updated') this.#parte(p.part);
    else if (type === 'message.part.delta') {
      if (p.sessionID !== this.principal || p.field !== 'text' || !this.textos.has(p.partID))
        return;
      this.msPrimeira ??= performance.now() - this.inicioPedido;
      this.emit('texto', { delta: p.delta });
    } else if (type === 'permission.asked') {
      const pedido = {
        id: p.id,
        agente: this.sessoes.get(p.sessionID) ?? 'agente',
        acao: p.permission,
        alvo: p.patterns.join(', '),
        detalhe: p.metadata?.diff ?? p.metadata?.command ?? '',
      };
      this.pendentes.set(p.id, pedido);
      this.emit('permissao', pedido);
    } else if (type === 'permission.replied') this.#fimDaPermissao(p.requestID);
    else if (type === 'session.idle' && p.sessionID === this.principal) this.aoTerminar?.();
    else if (type === 'session.status' && p.status?.type === 'retry') this.#tratarEspera(p);
  }

  #parte(parte) {
    if (parte.type === 'text') this.textos.add(parte.id);
    if (parte.type !== 'tool') return;
    const { status, input, time, metadata } = parte.state;
    if (parte.tool === 'task') {
      const agente = input?.subagent_type;
      if (!agente) return;
      if (metadata?.sessionId) this.sessoes.set(metadata.sessionId, agente);
      const estado = { running: 'iniciou', completed: 'concluiu', error: 'falhou' }[status];
      if (!estado || this.tarefas.get(parte.id) === estado) return;
      this.tarefas.set(parte.id, estado);
      this.emit('agente', {
        id: parte.id,
        agente,
        tarefa: input.description,
        estado,
        ms: time?.end ? time.end - time.start : null,
        erro: parte.state.error,
      });
    } else if (status === 'running' && !this.vistas.has(parte.id)) {
      this.vistas.add(parte.id);
      this.emit('ferramenta', {
        agente: this.sessoes.get(parte.sessionID) ?? 'agente',
        ferramenta: parte.tool,
        alvo: input.filePath ?? input.url ?? input.query ?? input.command ?? input.pattern ?? '',
      });
    }
  }

  #registrar(info) {
    if (info?.role !== 'assistant') return;
    this.sessoes.set(info.sessionID, info.agent ?? info.mode);
    this.mensagens.set(info.id, {
      agente: info.agent ?? info.mode,
      modelo: `${info.providerID}/${info.modelID}`,
      entrada: info.tokens.input + info.tokens.cache.read + info.tokens.cache.write,
      saida: info.tokens.output + info.tokens.reasoning,
      custo: info.cost ?? 0,
    });
  }
}
