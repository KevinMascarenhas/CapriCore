// Servidor do painel. Atende só este computador e só quem tem a senha da sessão:
// qualquer site aberto no navegador poderia tentar chamá-lo.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { appendFileSync, createReadStream, mkdirSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { RAIZ } from './opencode.mjs';

export const MODELO_DA_MAO = {
  url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  sha256: 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1',
};
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};
// Nenhuma conexão para fora: a biblioteca de mãos tenta enviar dados de uso ao Google.
const POLITICA = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
const POR_VOZ =
  'Este pedido veio por voz e sua resposta será falada. Responda em até três frases curtas, sem listas, tabelas ou símbolos. Se houver detalhes longos, diga que estão na tela.';

function arquivos() {
  const lista = {
    '/': path.join(RAIZ, 'painel/index.html'),
    '/avatar-core.mjs': path.join(RAIZ, '../apps/desktop/renderer/avatar-core.mjs'),
  };
  for (const nome of ['estilo.css', 'app.mjs', 'voz.mjs', 'fala.mjs', 'maos.mjs', 'gestos.mjs'])
    lista['/' + nome] = path.join(RAIZ, 'painel', nome);
  try {
    const pacote = createRequire(import.meta.url).resolve('@mediapipe/tasks-vision');
    const pasta = path.dirname(pacote);
    lista['/visao/vision_bundle.mjs'] = path.join(pasta, 'vision_bundle.mjs');
    for (const nome of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'])
      lista['/visao/wasm/' + nome] = path.join(pasta, 'wasm', nome);
  } catch {
    /* Sem a biblioteca, o painel funciona sem o controle por mãos. */
  }
  return lista;
}

async function corpoJson(req) {
  let corpo = '';
  for await (const pedaco of req) {
    corpo += pedaco;
    if (corpo.length > 64 * 1024)
      throw Object.assign(new Error('Pedido grande demais.'), { status: 413 });
  }
  return corpo ? JSON.parse(corpo) : {};
}

export async function abrirServidor({ sexta, mouse, dados, baixar = fetch }) {
  const senha = randomBytes(24).toString('hex');
  const lista = arquivos();
  const ouvintes = new Set();
  const enviar = (tipo, valor = {}) => {
    const linha = JSON.stringify({ tipo, ...valor }) + '\n';
    for (const res of ouvintes) res.write(linha);
  };

  for (const tipo of [
    'texto',
    'agente',
    'ferramenta',
    'permissao',
    'permissao-fim',
    'aviso',
    'modelos',
  ])
    sexta.on(tipo, (valor) => {
      // Uma confirmação na tela nunca pode ser respondida por gesto.
      if (tipo === 'permissao') mouse.soltar();
      enviar(tipo, valor);
    });

  // Diagnóstico sem conteúdo: só tempos, estados e erros. Fica em .dados/diagnostico.log.
  const anotar = (tipo, valor = {}) => {
    try {
      mkdirSync(dados, { recursive: true });
      appendFileSync(
        path.join(dados, 'diagnostico.log'),
        JSON.stringify({ hora: new Date().toISOString(), tipo, ...valor }) + '\n',
      );
    } catch {
      /* O diagnóstico é opcional. */
    }
  };
  anotar('abriu', { ms: Math.round(sexta.msInicio ?? 0), modelos: sexta.modelos });
  sexta.on('aviso', ({ mensagem }) => anotar('aviso', { mensagem }));
  sexta.on('agente', ({ agente, estado, ms }) => anotar('agente', { agente, estado, ms }));
  let avisouMouse = false;
  mouse.relatar = (relato) => {
    anotar('mouse', relato);
    if (relato.andou) avisouMouse = false;
    else if (!avisouMouse) {
      avisouMouse = true;
      enviar('aviso', {
        mensagem: 'O Windows não moveu o cursor. Há um programa de administrador na frente?',
      });
    }
  };

  let modelo;
  async function modeloDaMao() {
    const destino = path.join(dados, 'hand_landmarker.task');
    const confere = (bytes) =>
      createHash('sha256').update(bytes).digest('hex') === MODELO_DA_MAO.sha256;
    const salvo = await readFile(destino).catch(() => null);
    if (salvo && confere(salvo)) return destino;
    const resposta = await baixar(MODELO_DA_MAO.url, { signal: AbortSignal.timeout(120000) });
    if (!resposta.ok)
      throw new Error(`O modelo de mãos não pôde ser baixado (${resposta.status}).`);
    const bytes = Buffer.from(await resposta.arrayBuffer());
    if (!confere(bytes))
      throw new Error('O modelo de mãos baixado não é o esperado e foi descartado.');
    await mkdir(dados, { recursive: true });
    await writeFile(destino + '.parte', bytes);
    await rename(destino + '.parte', destino);
    return destino;
  }

  const rotas = {
    async 'POST /pedir'({ texto, voz }) {
      if (typeof texto !== 'string' || !texto.trim() || texto.length > 20000)
        throw Object.assign(new Error('Pedido vazio ou longo demais.'), { status: 400 });
      if (sexta.ocupado)
        throw Object.assign(new Error('Já existe um pedido em andamento.'), { status: 409 });
      anotar('pedido', { voz: voz === true });
      const r = await sexta.pedir(texto.trim(), voz === true ? { sistema: POR_VOZ } : {});
      anotar('resposta', {
        ms: r.ms,
        msPrimeira: r.msPrimeira,
        erro: r.erro,
        modelo: sexta.modelos['sexta-feira'],
      });
      return r;
    },
    async 'POST /parar'() {
      mouse.desligar();
      if (sexta.ocupado) await sexta.interromper();
    },
    async 'POST /nova'() {
      if (sexta.ocupado)
        throw Object.assign(new Error('Espere o pedido atual terminar.'), { status: 409 });
      await sexta.novaConversa();
    },
    async 'POST /permissao'({ id, permitir }) {
      await sexta.responder(String(id), permitir === true);
    },
    async 'POST /mouse'({ ligar, acoes }) {
      if (ligar === true) {
        const inicio = performance.now();
        await mouse.ligar();
        anotar('mouse-ligado', { ms: Math.round(performance.now() - inicio) });
      }
      if (ligar === false) mouse.desligar();
      return { aceito: Array.isArray(acoes) ? mouse.executar(acoes.slice(0, 20)) : true };
    },
  };

  rotas['POST /diagnostico'] = async (valor) => {
    const texto = JSON.stringify(valor);
    if (texto.length < 4000) anotar('painel', { valor });
  };

  const servidor = http.createServer(async (req, res) => {
    const { port } = servidor.address();
    const base = `http://127.0.0.1:${port}`;
    const responder = (status, valor) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(valor ?? {}));
    };
    res.setHeader('content-security-policy', POLITICA);
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    try {
      // Recusa sites que apontem um domínio próprio para este endereço.
      if (req.headers.host !== `127.0.0.1:${port}`) return responder(403);
      const { pathname } = new URL(req.url, base);
      if (req.method === 'GET' && Object.hasOwn(lista, pathname)) {
        const arquivo = lista[pathname];
        res.setHeader('content-type', TIPOS[path.extname(arquivo)]);
        return await pipeline(createReadStream(arquivo), res);
      }
      const recebida = Buffer.from(String(req.headers['x-senha'] ?? ''));
      const esperada = Buffer.from(senha);
      if (
        (req.headers.origin && req.headers.origin !== base) ||
        recebida.length !== esperada.length ||
        !timingSafeEqual(recebida, esperada)
      )
        return responder(403);

      if (req.method === 'GET' && pathname === '/eventos') {
        res.writeHead(200, { 'content-type': 'application/x-ndjson' });
        ouvintes.add(res);
        res.on('close', () => {
          ouvintes.delete(res);
          mouse.desligar();
          servidor.emit('painel', ouvintes.size);
        });
        res.write(
          JSON.stringify({
            tipo: 'inicio',
            modelos: sexta.modelos,
            pasta: sexta.pasta,
            privado: sexta.perfil.privado === true,
            maos: '/visao/vision_bundle.mjs' in lista,
            pendentes: [...sexta.pendentes.values()],
            uso: sexta.uso(),
          }) + '\n',
        );
        return servidor.emit('painel', ouvintes.size);
      }
      if (req.method === 'GET' && pathname === '/modelo-mao') {
        modelo ??= modeloDaMao();
        const arquivo = await modelo.catch((erro) => {
          modelo = null; // Permite tentar de novo.
          throw erro;
        });
        res.setHeader('content-type', 'application/octet-stream');
        return await pipeline(createReadStream(arquivo), res);
      }
      const rota = rotas[`${req.method} ${pathname}`];
      if (!rota) return responder(404);
      responder(200, await rota(await corpoJson(req)));
    } catch (erro) {
      if (!erro.status) anotar('erro', { rota: req.url, mensagem: erro.message });
      if (res.headersSent) res.destroy();
      else responder(erro.status ?? 500, { erro: erro.message });
    }
  });
  await new Promise((ok, falha) => servidor.once('error', falha).listen(0, '127.0.0.1', ok));
  return {
    servidor,
    senha,
    endereco: `http://127.0.0.1:${servidor.address().port}/`,
    fechar: () =>
      new Promise((ok) => {
        servidor.close(ok);
        servidor.closeAllConnections();
      }),
  };
}
