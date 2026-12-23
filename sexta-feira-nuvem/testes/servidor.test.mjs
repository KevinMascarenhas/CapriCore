import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ControleDoMouse } from '../mouse.mjs';
import { abrirServidor } from '../servidor.mjs';

async function montar(t, extra = {}) {
  const dados = mkdtempSync(path.join(os.tmpdir(), 'painel-'));
  const linhas = [];
  const sexta = Object.assign(new EventEmitter(), {
    modelos: {},
    pasta: 'x',
    perfil: { privado: false },
    pendentes: new Map(),
    pedidos: [],
    respostas: [],
    uso: () => ({}),
    async pedir(texto, opcoes) {
      this.pedidos.push([texto, opcoes]);
      return { texto: 'ok', uso: {} };
    },
    async responder(...resposta) {
      this.respostas.push(resposta);
    },
  });
  const mouse = new ControleDoMouse({
    abrir: async () => ({ vivo: true, enviar: (linha) => linhas.push(linha), fechar() {} }),
    bloqueado: () => sexta.pendentes.size > 0,
    espera: 60,
  });
  const painel = await abrirServidor({ sexta, mouse, dados, ...extra });
  t.after(async () => {
    mouse.fechar();
    await painel.fechar();
    rmSync(dados, { recursive: true, force: true });
  });
  const pedir = (rota, { corpo, senha = painel.senha, ...headers } = {}) =>
    fetch(painel.endereco + rota, {
      method: corpo ? 'POST' : 'GET',
      headers: { 'x-senha': senha, ...headers },
      body: corpo && JSON.stringify(corpo),
    });
  return { sexta, mouse, painel, linhas, pedir };
}

test('outros sites e programas sem a senha não conseguem dar ordens', async (t) => {
  const { sexta, painel, pedir } = await montar(t);
  assert.equal((await pedir('pedir', { corpo: { texto: 'oi' }, senha: '' })).status, 403);
  assert.equal(
    (await pedir('pedir', { corpo: { texto: 'oi' }, senha: 'x'.repeat(48) })).status,
    403,
  );
  assert.equal(
    (await pedir('pedir', { corpo: { texto: 'oi' }, origin: 'https://site.com' })).status,
    403,
  );
  assert.equal((await pedir('eventos', { senha: '' })).status, 403);
  const { port } = new URL(painel.endereco);
  const status = await new Promise((ok) =>
    http.get(
      { host: '127.0.0.1', port, path: '/', headers: { host: 'site.com' } },
      (r) => (r.resume(), ok(r.statusCode)),
    ),
  );
  assert.equal(status, 403, 'domínio de fora apontado para este computador');
  assert.deepEqual(sexta.pedidos, []);
  assert.equal((await pedir('pedir', { corpo: { texto: ' oi ', voz: true } })).status, 200);
  assert.equal(sexta.pedidos[0][0], 'oi');
  assert.match(sexta.pedidos[0][1].sistema, /falada/);
});

test('só os arquivos do painel são servidos e nada sai para a internet', async (t) => {
  const { pedir } = await montar(t);
  const pagina = await pedir('', { senha: '' });
  assert.equal(pagina.status, 200);
  assert.match(
    pagina.headers.get('content-security-policy'),
    /default-src 'none'.*connect-src 'self'/,
  );
  for (const rota of [
    'nucleo.mjs',
    'painel/app.mjs',
    '..%2fmodelos.json',
    '.dados/data',
    'constructor',
  ])
    assert.equal((await pedir(rota)).status, 404, rota);
});

test('o mouse não anda desligado nem durante uma confirmação, e o botão nunca fica preso', async (t) => {
  const { sexta, linhas, pedir } = await montar(t);
  const mouse = async (corpo) => (await (await pedir('mouse', { corpo })).json()).aceito;
  assert.equal(await mouse({ acoes: [{ tipo: 'clicar' }] }), false);
  assert.deepEqual(linhas, []);
  await mouse({ ligar: true });
  assert.equal(await mouse({ acoes: [{ tipo: 'mover', x: 0.5, y: 2 }, { tipo: 'baixar' }] }), true);
  assert.deepEqual(linhas.splice(0), ['m 32768 65535', 'd']);

  sexta.pendentes.set('per_1', { id: 'per_1' });
  sexta.emit('permissao', { id: 'per_1' });
  assert.deepEqual(linhas.splice(0), ['u'], 'solta assim que a confirmação aparece');
  assert.equal(await mouse({ acoes: [{ tipo: 'mover', x: 0, y: 0 }, { tipo: 'clicar' }] }), false);
  assert.deepEqual(linhas, []);

  sexta.pendentes.clear();
  await mouse({ acoes: [{ tipo: 'baixar' }] });
  await new Promise((ok) => setTimeout(ok, 120));
  assert.deepEqual(linhas.splice(0), ['d', 'u'], 'solta sozinho se o painel travar');
  await mouse({ acoes: [{ tipo: 'mover', x: 'a; calc', y: 0 }, { tipo: 'formatar' }] });
  assert.deepEqual(linhas, []);
});

test('um modelo de mãos adulterado é descartado', async (t) => {
  const { pedir } = await montar(t, { baixar: async () => new Response('outra coisa') });
  const resposta = await pedir('modelo-mao');
  assert.equal(resposta.status, 500);
  assert.match((await resposta.json()).erro, /descartado/);
});
