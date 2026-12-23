// Abre a Sexta-Feira em uma janela, com voz e controle por mãos.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ControleDoMouse } from './mouse.mjs';
import { lerPerfis, Orquestrador } from './nucleo.mjs';
import { RAIZ } from './opencode.mjs';
import { abrirServidor } from './servidor.mjs';

const { values: opcoes } = parseArgs({
  options: {
    perfil: { type: 'string', default: 'gratis' },
    projeto: { type: 'string' },
    navegador: { type: 'string' },
  },
});

const NAVEGADORES = {
  edge: ['Microsoft\\Edge\\Application\\msedge.exe'],
  chrome: ['Google\\Chrome\\Application\\chrome.exe'],
};
function acharNavegador(preferido) {
  const pastas = ['ProgramFiles(x86)', 'ProgramFiles', 'LOCALAPPDATA']
    .map((nome) => process.env[nome])
    .filter(Boolean);
  for (const nome of preferido ? [preferido] : Object.keys(NAVEGADORES))
    for (const relativo of NAVEGADORES[nome] ?? [])
      for (const pasta of pastas) {
        const arquivo = path.join(pasta, relativo);
        if (existsSync(arquivo)) return arquivo;
      }
  return null;
}

function sairCom(mensagem) {
  console.error(mensagem);
  process.exit(1);
}

const perfil = lerPerfis()[opcoes.perfil];
if (!perfil) sairCom(`Perfil desconhecido. Use: ${Object.keys(lerPerfis()).join(', ')}.`);
const pasta = path.resolve(opcoes.projeto ?? path.join(RAIZ, 'trabalho'));
if (!opcoes.projeto) mkdirSync(pasta, { recursive: true });
if (!existsSync(pasta) || !statSync(pasta).isDirectory()) sairCom(`A pasta não existe: ${pasta}`);
const navegador = acharNavegador(opcoes.navegador);
if (!navegador) sairCom('Não achei o Edge nem o Chrome neste computador.');

const dados = path.join(RAIZ, '.dados');
const sexta = new Orquestrador({ perfil, pasta });
const mouse = new ControleDoMouse({ bloqueado: () => sexta.pendentes.size > 0 });
let painel;
let encerrando = false;
async function encerrar(codigo = 0) {
  if (encerrando) return;
  encerrando = true;
  mouse.fechar();
  await painel?.fechar();
  await sexta.encerrar();
  process.exit(codigo);
}
for (const sinal of ['SIGINT', 'SIGHUP', 'SIGTERM', 'SIGBREAK'])
  process.on(sinal, () => void encerrar());

console.log('Iniciando a Sexta-Feira…');
try {
  await sexta.iniciar();
  painel = await abrirServidor({ sexta, mouse, dados });
} catch (erro) {
  console.error(erro.message);
  await encerrar(1);
}

// Fechar a janela encerra tudo; recarregar a página, não.
let espera = setTimeout(() => void encerrar(), 60000);
painel.servidor.on('painel', (abertos) => {
  clearTimeout(espera);
  if (!abertos) espera = setTimeout(() => void encerrar(), 5000);
});

spawn(
  navegador,
  [
    `--app=${painel.endereco}#${painel.senha}`,
    `--user-data-dir=${path.join(dados, 'navegador')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1100,760',
    // A câmera precisa continuar atenta com a janela atrás de outra.
    '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ],
  { detached: true, stdio: 'ignore' },
)
  .once('error', (erro) => {
    console.error('O navegador não abriu: ' + erro.message);
    void encerrar(1);
  })
  .unref();
console.log(
  `Pronta em ${(sexta.msInicio / 1000).toFixed(1).replace('.', ',')} s. Feche a janela dela para encerrar.`,
);
