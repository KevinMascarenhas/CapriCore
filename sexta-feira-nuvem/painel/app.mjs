import { AvatarCore } from '/avatar-core.mjs';
import { Maos } from './maos.mjs';
import { Ouvido, Voz } from './voz.mjs';

const $ = (id) => document.getElementById(id);
const senha = location.hash.slice(1) || sessionStorage.getItem('senha') || '';
sessionStorage.setItem('senha', senha);
history.replaceState(null, '', '/');

const segundos = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
const dolares = (valor) => 'US$ ' + valor.toFixed(4).replace('.', ',');

async function chamar(rota, corpo) {
  const resposta = await fetch(rota, {
    method: corpo ? 'POST' : 'GET',
    headers: { 'x-senha': senha, ...(corpo && { 'content-type': 'application/json' }) },
    body: corpo && JSON.stringify(corpo),
  });
  if (!resposta.ok) {
    const { erro } = await resposta.json().catch(() => ({}));
    throw new Error(erro ?? `Erro ${resposta.status}`);
  }
  return resposta;
}

const diagnosticar = (valor) => void chamar('/diagnostico', valor).catch(() => {});

// ---------- Conversa ----------

let conectada = false;
let ocupada = false;
let resposta = null;

function escrever(classe, texto) {
  const lista = $('mensagens');
  const noFim = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
  const item = document.createElement('li');
  item.className = classe;
  item.textContent = texto;
  lista.append(item);
  if (noFim) lista.scrollTop = lista.scrollHeight;
  return item;
}

function atualizar() {
  const estado = !conectada
    ? 'Conectando…'
    : fila.length
      ? 'Esperando sua confirmação'
      : ouvido.modo === 'pedido'
        ? 'Ouvindo…'
        : voz.falando
          ? 'Falando'
          : ocupada
            ? 'Trabalhando…'
            : ouvido.modo === 'nome'
              ? 'Diga "Sexta-Feira"'
              : 'Pronta';
  if ($('estado').textContent !== estado) $('estado').textContent = estado;
  $('enviar').disabled = $('nova').disabled = !conectada || ocupada;
  $('falar').disabled = !conectada || (ocupada && !voz.falando);
  $('falar').setAttribute('aria-pressed', String(ouvido.modo === 'pedido'));
  // Ela não se escuta: só espera pelo nome quando está quieta.
  if (conectada && !ocupada && !voz.falando && !fila.length) ouvido.esperarNome();
  else if (ouvido.modo === 'nome') ouvido.parar();
}

async function pedir(texto, porVoz = false) {
  texto = texto.trim();
  if (!texto || ocupada || !conectada) return;
  ouvido.parar();
  voz.calar();
  ocupada = true;
  resposta = null;
  let avisou = false;
  aoDelegar = (agente) => {
    if (avisou || !porVoz) return;
    avisou = true;
    voz.dizer(`Vou acionar o ${agente}.`);
  };
  escrever('voce', texto);
  // Modelos gratuitos demoram: ela avisa que ouviu, em vez de ficar muda.
  const espera = setTimeout(() => voz.dizer('Um momento, Sr Stark.'), 3000);
  cessarEspera = () => clearTimeout(espera);
  $('legenda').textContent = '';
  atualizar();
  try {
    const r = await (await chamar('/pedir', { texto, voz: porVoz })).json();
    if (r.erro) {
      escrever('erro', r.erro);
      voz.dizer('Não consegui concluir. O erro está na tela.');
    } else if (!resposta && r.texto) {
      resposta = escrever('ela', r.texto);
      voz.receber(r.texto);
    }
    const custo = Object.values(r.uso).reduce((total, u) => total + u.custo, 0);
    const primeira =
      r.msPrimeira === null ? '' : ` · primeira palavra em ${segundos(r.msPrimeira)}`;
    escrever('uso', `${segundos(r.ms)}${primeira} · ${dolares(custo)}`);
  } catch (erro) {
    escrever('erro', erro.message);
  } finally {
    cessarEspera();
    voz.terminar();
    ocupada = false;
    atualizar();
  }
}

function pararTudo() {
  voz.calar();
  ouvido.parar();
  $('legenda').textContent = '';
  void chamar('/parar', {}).catch((erro) => escrever('erro', erro.message));
  atualizar();
}

// ---------- Voz ----------

let cessarEspera = () => {};
const voz = new Voz({
  muda: (motivo) => {
    const vozes = window.speechSynthesis?.getVoices() ?? [];
    diagnosticar({
      vozFalhou: motivo,
      vozes: vozes.length,
      portugues: vozes.filter((v) => /^pt/i.test(v.lang)).length,
    });
    escrever(
      'erro',
      `O navegador não conseguiu falar (${motivo}). Confira o volume dele no Windows ou abra com "--navegador chrome".`,
    );
  },
  mudou: () => atualizar(),
  frase: (texto) => ($('legenda').textContent = texto),
});
const ouvido = new Ouvido({
  parcial: (texto) => ($('legenda').textContent = texto),
  pedido: (texto) => void pedir(texto, true),
  mudou: () => atualizar(),
  erro: (mensagem) => {
    $('chamar').checked = ouvido.vigiar = false;
    escrever('erro', mensagem);
    atualizar();
  },
});

function falar() {
  if (ouvido.modo === 'pedido') return ouvido.parar();
  if (!conectada || fila.length) return;
  voz.calar(); // Começar a falar interrompe a fala dela.
  if (!ocupada) ouvido.ouvir();
}

// ---------- Confirmações ----------

const fila = [];
function mostrarConfirmacao() {
  const dialogo = $('confirmar');
  const pedido = fila[0];
  if (!pedido) {
    dialogo.close();
    return atualizar();
  }
  const acoes = {
    edit: 'alterar um arquivo',
    bash: 'executar um comando',
    grep: 'buscar nos arquivos',
  };
  $('confirmar-titulo').textContent =
    `O ${pedido.agente} quer ${acoes[pedido.acao] ?? `usar "${pedido.acao}"`}`;
  $('confirmar-alvo').textContent = pedido.alvo;
  $('confirmar-detalhe').textContent = pedido.detalhe;
  $('confirmar-detalhe').hidden = !pedido.detalhe;
  if ($('explicar').open) $('explicar').close();
  if (!dialogo.open) dialogo.showModal();
  $('recusar').focus();
  atualizar();
}
async function responder(permitir) {
  const pedido = fila[0];
  if (!pedido) return;
  $('permitir').disabled = $('recusar').disabled = true;
  try {
    await chamar('/permissao', { id: pedido.id, permitir });
  } catch (erro) {
    escrever('erro', erro.message);
    tirar(pedido.id);
  } finally {
    $('permitir').disabled = $('recusar').disabled = false;
    if (fila.length) $('recusar').focus();
  }
}
function tirar(id) {
  const i = fila.findIndex((pedido) => pedido.id === id);
  if (i >= 0) fila.splice(i, 1);
  if (i === 0) mostrarConfirmacao();
}
$('permitir').onclick = () => void responder(true);
$('recusar').onclick = () => void responder(false);
$('confirmar').addEventListener('cancel', (evento) => {
  evento.preventDefault();
  void responder(false);
});

function explicar(titulo, texto, itens) {
  const dialogo = $('explicar');
  $('explicar-titulo').textContent = titulo;
  $('explicar-texto').textContent = texto;
  $('explicar-lista').replaceChildren(
    ...itens.map((item) => Object.assign(document.createElement('li'), { textContent: item })),
  );
  dialogo.showModal();
  return new Promise((ok) => {
    let sim = false;
    $('explicar-sim').onclick = () => ((sim = true), dialogo.close());
    $('explicar-nao').onclick = () => dialogo.close();
    dialogo.onclose = () => ok(sim);
  });
}

// ---------- Mãos ----------

const NOMES = {
  'sem-mao': 'Mostre a mão',
  nenhum: 'Mão vista',
  palma: 'Palma: segure para ligar ou desligar',
  apontar: 'Movendo',
  pinca: 'Sinal de OK: clicando',
  dois: 'Dois dedos: segure para falar',
  punho: 'Punho: segure para parar',
};
// Um envio por vez. Só o último movimento importa, mas nenhum clique se perde.
let aEnviar = [];
let enviando = false;
async function enviarMouse(acoes) {
  aEnviar.push(...acoes);
  aEnviar = aEnviar.filter((a, i) => a.tipo !== 'mover' || aEnviar[i + 1]?.tipo !== 'mover');
  if (enviando) return;
  enviando = true;
  try {
    while (aEnviar.length) await chamar('/mouse', { acoes: aEnviar.splice(0) });
  } catch (erro) {
    aEnviar = [];
    escrever('erro', erro.message);
    desligarMaos();
  } finally {
    enviando = false;
  }
}
async function mudarMouse(ligar) {
  $('mouse').textContent = ligar ? 'Ligando o mouse…' : 'Mouse desligado';
  try {
    await chamar('/mouse', { ligar });
    if (ligar && maos.controle.ligado)
      $('mouse').textContent = 'Mouse ligado: aponte com o indicador';
  } catch (erro) {
    escrever('erro', erro.message);
    desligarMaos();
  }
}
let resumo = { quadros: 0, ms: 0, gestos: {} };
setInterval(() => {
  if (!resumo.quadros) return;
  diagnosticar({ camera: { ...resumo, ms: Math.round(resumo.ms / resumo.quadros) } });
  resumo = { quadros: 0, ms: 0, gestos: {} };
}, 10000);
const maos = new Maos({
  video: $('video'),
  pontos: $('pontos'),
  baixarModelo: async () => new Uint8Array(await (await chamar('/modelo-mao')).arrayBuffer()),
  acoes(lista) {
    const doMouse = [];
    for (const acao of lista) {
      if (acao.tipo === 'ouvir') falar();
      else if (acao.tipo === 'parar') pararTudo();
      else if (acao.tipo === 'ligou' || acao.tipo === 'desligou')
        void mudarMouse(acao.tipo === 'ligou');
      else doMouse.push(acao);
    }
    if (doMouse.length) void enviarMouse(doMouse);
  },
  quadro({ gesto, controlando, progresso, encerrou, ms, lado }) {
    if (encerrou) return desligarMaos();
    resumo.quadros++;
    resumo.ms += ms;
    resumo.lado = lado;
    resumo.gestos[gesto] = (resumo.gestos[gesto] ?? 0) + 1;
    if (!controlando && $('mouse').textContent !== 'Mouse desligado')
      $('mouse').textContent = 'Mouse desligado';
    $('camera').classList.toggle('ligada', controlando);
    const parado = gesto === 'apontar' && !controlando;
    const texto = parado ? 'Abra a palma por 1 s para ligar' : NOMES[gesto];
    if ($('gesto').textContent !== texto) $('gesto').textContent = texto;
    $('progresso').value = progresso;
  },
});
function desligarMaos() {
  maos.desligar();
  $('maos').checked = false;
  $('camera').hidden = true;
  void chamar('/mouse', { ligar: false }).catch(() => {});
}
$('maos').onchange = async () => {
  if (!$('maos').checked) return desligarMaos();
  const sim = await explicar(
    'Controlar o mouse com a mão?',
    'A webcam é analisada nesta janela. Nada é gravado nem enviado. Na primeira vez, baixa 8 MB do Google.',
    [
      'Palma aberta por 1 segundo: liga ou desliga o controle',
      'Indicador: move o cursor na tela principal',
      'Sinal de OK (polegar e indicador juntos, outros três dedos abertos): clica. Segurado: arrasta',
      'Dois dedos: fala com a Sexta-Feira',
      'Punho fechado: para tudo',
      'Os cliques valem no Windows inteiro: cuidado com botões de apagar, enviar ou comprar',
    ],
  );
  if (!sim) return ($('maos').checked = false);
  $('camera').hidden = false;
  $('gesto').textContent = 'Preparando a câmera…';
  try {
    await maos.ligar();
  } catch (erro) {
    const nomes = {
      NotAllowedError: 'A câmera está bloqueada. Libere o acesso no cadeado da janela.',
      NotFoundError: 'Não encontrei uma webcam.',
      NotReadableError: 'A webcam está sendo usada por outro programa.',
    };
    escrever('erro', nomes[erro.name] ?? erro.message);
    desligarMaos();
  }
};

// ---------- Controles ----------

$('pedido').onsubmit = (evento) => {
  evento.preventDefault();
  const texto = $('texto').value;
  if (!texto.trim() || ocupada || !conectada) return;
  $('texto').value = '';
  void pedir(texto);
};
$('texto').onkeydown = (evento) => {
  if (evento.key === 'Enter' && !evento.shiftKey && !evento.isComposing) {
    evento.preventDefault();
    $('pedido').requestSubmit();
  }
};
$('falar').onclick = falar;
$('parar').onclick = pararTudo;
$('nova').onclick = async () => {
  try {
    await chamar('/nova', {});
    $('mensagens').replaceChildren();
    $('legenda').textContent = '';
  } catch (erro) {
    escrever('erro', erro.message);
  }
};
$('responder-voz').onchange = () => {
  voz.calar();
  voz.ativa = $('responder-voz').checked;
  voz.dizer('Voz ligada, Sr Stark.');
};
$('chamar').onchange = async () => {
  if ($('chamar').checked)
    $('chamar').checked = await explicar(
      'Chamar a Sexta-Feira pelo nome?',
      'Para reconhecer o nome, o microfone fica aberto e o que ele capta vai para o serviço de voz do navegador.',
      [
        'Só o que vier depois de "Sexta-Feira" vira pedido',
        'Desligue em conversas particulares ou no estágio',
      ],
    );
  ouvido.vigiar = $('chamar').checked;
  if (!ouvido.vigiar) ouvido.parar();
  atualizar();
};
document.addEventListener('keydown', (evento) => {
  if (evento.code === 'Space' && evento.ctrlKey) {
    evento.preventDefault();
    if (!evento.repeat) falar();
  } else if (evento.key === 'Escape' && !document.querySelector('dialog[open]')) pararTudo();
});

// ---------- Avatar ----------

const nucleo = new AvatarCore($('nucleo'));
nucleo.canvas.hidden = false;
const parado = matchMedia('(prefers-reduced-motion: reduce)');
let ultimoDesenho = -Infinity;
(function desenhar(agora) {
  requestAnimationFrame(desenhar);
  // 30 quadros por segundo bastam, e sobra processador para a câmera.
  if (agora === undefined || agora - ultimoDesenho < (parado.matches ? 1000 : 32)) return;
  ultimoDesenho = agora;
  nucleo.update({
    mode: ouvido.modo === 'pedido' ? 'listen' : voz.falando ? 'talk' : ocupada ? 'think' : 'idle',
  });
  if (nucleo.canvas.clientWidth) nucleo.draw(agora);
})();

// ---------- Eventos do orquestrador ----------

let aoDelegar = () => {};
const receber = {
  modelos({ modelos }) {
    $('equipe').replaceChildren(
      ...Object.entries(modelos).flatMap(([agente, modelo]) => [
        Object.assign(document.createElement('dt'), { textContent: agente }),
        Object.assign(document.createElement('dd'), { textContent: modelo }),
      ]),
    );
  },
  inicio({ modelos, pasta, privado, maos: temMaos, pendentes }) {
    conectada = true;
    $('aviso-privado').hidden = privado;
    $('pasta').textContent = pasta;
    receber.modelos({ modelos });
    $('maos').disabled = !temMaos;
    fila.splice(0, fila.length, ...pendentes);
    if (fila.length) mostrarConfirmacao();
    atualizar();
  },
  texto({ delta }) {
    cessarEspera();
    resposta ??= escrever('ela', '');
    const lista = $('mensagens');
    const noFim = lista.scrollHeight - lista.scrollTop - lista.clientHeight < 60;
    resposta.textContent += delta;
    if (noFim) lista.scrollTop = lista.scrollHeight;
    voz.receber(delta);
  },
  agente({ agente, tarefa, estado, ms, erro }) {
    cessarEspera();
    resposta = null; // O que ela disser depois vira outro parágrafo.
    if (estado === 'iniciou') {
      escrever('equipe', `→ ${agente}: ${tarefa}`);
      aoDelegar(agente);
    } else if (estado === 'concluiu') escrever('equipe', `✓ ${agente} terminou em ${segundos(ms)}`);
    else escrever('equipe erro', `✗ ${agente} falhou: ${erro}`);
  },
  ferramenta({ agente, ferramenta, alvo }) {
    escrever('equipe', `${agente} · ${ferramenta} ${String(alvo).slice(0, 100)}`);
  },
  permissao(pedido) {
    cessarEspera();
    fila.push(pedido);
    if (fila.length === 1) {
      ouvido.parar();
      voz.dizer('Preciso da sua confirmação.');
      mostrarConfirmacao();
    }
  },
  'permissao-fim': ({ id }) => tirar(id),
  aviso: ({ mensagem }) => escrever('equipe', mensagem),
};

async function acompanhar() {
  const { body } = await chamar('/eventos');
  let resto = '';
  for await (const pedaco of body.pipeThrough(new TextDecoderStream())) {
    const linhas = (resto + pedaco).split('\n');
    resto = linhas.pop();
    for (const linha of linhas) {
      const { tipo, ...valor } = JSON.parse(linha);
      receber[tipo]?.(valor);
    }
  }
}
window.speechSynthesis?.getVoices(); // O navegador carrega as vozes aos poucos.
// O navegador só deixa falar depois do primeiro clique. Assim se sabe logo se a voz funciona.
document.addEventListener(
  'click',
  () => {
    if (conectada && !voz.falando && !ocupada && ouvido.modo === 'parado')
      voz.dizer('Às suas ordens, Sr Stark.');
  },
  { once: true },
);
acompanhar()
  .catch(() => {})
  .finally(() => {
    conectada = false;
    ouvido.vigiar = false;
    pararLocal();
  });
function pararLocal() {
  voz.calar();
  ouvido.parar();
  if (maos.ligada) maos.desligar();
  atualizar();
  $('estado').textContent = 'A Sexta-Feira foi encerrada. Feche esta janela e abra de novo.';
}
