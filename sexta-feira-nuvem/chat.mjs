import { existsSync, mkdirSync, statSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { lerPerfis, Orquestrador } from './nucleo.mjs';
import { RAIZ } from './opencode.mjs';

const cor = (codigo) => (texto) =>
  process.stdout.isTTY ? `\x1b[${codigo}m${texto}\x1b[0m` : texto;
const fraco = cor(90),
  ciano = cor(36),
  amarelo = cor(33),
  vermelho = cor(31);
const segundos = (ms) => (ms / 1000).toFixed(1).replace('.', ',') + ' s';
const dolares = (valor) => 'US$ ' + valor.toFixed(4).replace('.', ',');
// Texto vindo de modelos e da web não pode controlar o terminal.
const limpo = (texto) => String(texto).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');

const { values: opcoes } = parseArgs({
  options: {
    perfil: { type: 'string', default: 'gratis' },
    projeto: { type: 'string' },
  },
});
const perfis = lerPerfis();
const perfil = perfis[opcoes.perfil];
if (!perfil) {
  console.error(`Perfil desconhecido. Use: ${Object.keys(perfis).join(', ')}.`);
  process.exit(1);
}
const pasta = path.resolve(opcoes.projeto ?? path.join(RAIZ, 'trabalho'));
if (!opcoes.projeto) mkdirSync(pasta, { recursive: true });
if (!existsSync(pasta) || !statSync(pasta).isDirectory()) {
  console.error(`A pasta não existe: ${pasta}`);
  process.exit(1);
}

const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
let encerrar = async () => process.exit(0);
let fechado = false;
terminal.once('close', () => {
  fechado = true;
  void encerrar();
});
const sim = async (pergunta) => /^s(im)?$/i.test((await terminal.question(pergunta)).trim());

console.log(ciano('Sexta-Feira') + fraco(` · perfil ${opcoes.perfil} · ${pasta}`));
if (!perfil.privado) {
  console.log(
    amarelo('Os modelos gratuitos podem registrar o que recebem.') +
      ' Não use com senhas, dados pessoais ou código do estágio.',
  );
  if (opcoes.projeto && !(await sim('Os agentes vão ler essa pasta. Continuar? (s/n) '))) {
    terminal.close();
    process.exit(0);
  }
}

const sexta = new Orquestrador({ perfil, pasta });
encerrar = async () => {
  await sexta.encerrar();
  process.exit(0);
};
// Fechar a janela também precisa derrubar o servidor.
for (const sinal of ['SIGHUP', 'SIGTERM', 'SIGBREAK']) process.on(sinal, () => process.exit(0));

let noTexto = false;
const linha = (texto) => {
  if (noTexto) process.stdout.write('\n');
  noTexto = false;
  console.log(texto);
};
sexta.on('texto', ({ delta }) => {
  noTexto = true;
  process.stdout.write(limpo(delta));
});
sexta.on('agente', ({ agente, tarefa, estado, ms, erro }) => {
  const nome = ciano(agente);
  if (estado === 'iniciou') linha(`  → ${nome}: ${limpo(tarefa)}`);
  else if (estado === 'concluiu') linha(`  ✓ ${nome} terminou em ${segundos(ms)}`);
  else linha(vermelho(`  ✗ ${agente} falhou: ${limpo(erro)}`));
});
sexta.on('ferramenta', ({ agente, ferramenta, alvo }) =>
  linha(fraco(`    ${agente} · ${ferramenta} ${limpo(alvo).slice(0, 100)}`)),
);
sexta.on('aviso', ({ mensagem }) => linha(amarelo('  ! ' + limpo(mensagem))));

// Uma confirmação por vez, mesmo com agentes em paralelo.
let fila = Promise.resolve();
sexta.on('permissao', ({ id, agente, acao, alvo, detalhe }) => {
  fila = fila
    .then(async () => {
      linha(amarelo(`\n  ${agente} quer usar "${acao}" em: ${limpo(alvo)}`));
      if (detalhe) console.log(limpo(detalhe).replace(/^/gm, '    '));
      let permitir = false;
      try {
        permitir = await sim('  Permitir só desta vez? (s/n) ');
      } catch {
        /* Terminal fechado: recusa. */
      }
      await sexta.responder(id, permitir);
    })
    .catch((erro) => linha(vermelho('  ' + erro.message)));
});

terminal.on('SIGINT', () => {
  if (sexta.ocupado) {
    linha(amarelo('  Interrompendo…'));
    void sexta.interromper().catch(() => {});
  } else terminal.close();
});

function mostrarUso(uso) {
  let custo = 0;
  for (const [agente, u] of Object.entries(uso)) {
    custo += u.custo;
    console.log(
      fraco(
        `  ${agente.padEnd(12)} ${u.pedidos} pedido(s), ${u.entrada} + ${u.saida} tokens, ${dolares(u.custo)}  ${u.modelo}`,
      ),
    );
  }
  return custo;
}

try {
  await sexta.iniciar();
} catch (erro) {
  console.error(vermelho(erro.message));
  await sexta.encerrar();
  process.exit(1);
}
for (const [agente, modelo] of Object.entries(sexta.modelos))
  console.log(fraco(`  ${agente.padEnd(12)} ${modelo}`));
console.log(
  `Pronta em ${ciano(segundos(sexta.msInicio))}. Comandos: /uso, /novo, /sair. Ctrl+C interrompe.\n`,
);

while (!fechado) {
  let pedido;
  try {
    pedido = (await terminal.question(ciano('Sr Stark › '))).trim();
  } catch {
    break;
  }
  if (!pedido) continue;
  if (pedido === '/sair') break;
  if (pedido === '/uso') {
    console.log(fraco(`  Total desde a abertura: ${dolares(mostrarUso(sexta.uso()))}`));
    continue;
  }
  if (pedido === '/novo') {
    await sexta.novaConversa();
    console.log(fraco('  Conversa nova.'));
    continue;
  }
  try {
    const r = await sexta.pedir(pedido);
    if (r.erro) linha(vermelho('  ' + limpo(r.erro)));
    else linha('');
    const primeira = r.msPrimeira === null ? '' : `, primeira palavra em ${segundos(r.msPrimeira)}`;
    const custo = mostrarUso(r.uso);
    console.log(fraco(`  ${segundos(r.ms)}${primeira}, ${dolares(custo)}\n`));
  } catch (erro) {
    linha(vermelho('  ' + erro.message));
  }
}
if (!fechado) terminal.close();
