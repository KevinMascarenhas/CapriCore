import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { escolherModelos, lerPerfis, Orquestrador } from '../nucleo.mjs';
import { provedorFalso } from './provedor-falso.mjs';

const tarefa = (subagent_type, prompt) => ['task', { subagent_type, description: prompt, prompt }];
const resultados = (pedido) => pedido.messages.filter((m) => m.role === 'tool');
const ferramentas = (pedido) => (pedido.tools ?? []).map((f) => f.function.name).sort();

async function montar(t, responder, opcoes) {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'sexta-'));
  const pasta = path.join(temp, 'projeto');
  const { mkdirSync } = await import('node:fs');
  mkdirSync(pasta);
  const falso = await provedorFalso(responder, opcoes);
  if (opcoes?.gerentes) falso.perfil.agentes['sexta-feira'] = opcoes.gerentes;
  if (opcoes?.outros)
    for (const lista of Object.values(falso.perfil.agentes).slice(1))
      lista.push(lista[0].replace('falso/', 'outro/'));
  const sexta = new Orquestrador({
    limites: opcoes?.limites,
    perfil: falso.perfil,
    pasta,
    extra: falso.extra,
    dados: path.join(temp, 'dados'),
  });
  t.after(async () => {
    await sexta.encerrar();
    await falso.fechar();
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  await sexta.iniciar();
  return { sexta, falso, pasta };
}

test('delega em paralelo, junta as respostas e soma o custo de todos os agentes', async (t) => {
  const { sexta, falso } = await montar(
    t,
    (pedido) => {
      if (pedido.model === 'pesquisa') return { texto: 'JWT expira em 15 minutos.' };
      if (pedido.model === 'revisao') return { texto: 'Nenhum problema.' };
      if (resultados(pedido).length) return { texto: 'Pronto, Sr Stark.' };
      return {
        chamadas: [tarefa('pesquisador', 'Pesquisar JWT'), tarefa('revisor', 'Revisar projeto')],
      };
    },
    { atraso: 1500 },
  );
  assert.equal(
    sexta.modelos['sexta-feira'],
    'falso/gerente',
    'usa o reserva quando o preferido some',
  );

  const eventos = [];
  let falado = '';
  sexta.on('agente', (e) => eventos.push(`${e.agente} ${e.estado}`));
  sexta.on('texto', (e) => (falado += e.delta));
  const r = await sexta.pedir('Pesquise JWT e revise o projeto');

  assert.equal(r.erro, null);
  assert.equal(r.texto, 'Pronto, Sr Stark.');
  assert.equal(falado, 'Pronto, Sr Stark.', 'só a fala da Sexta-Feira aparece');
  assert.deepEqual([...eventos].sort(), [
    'pesquisador concluiu',
    'pesquisador iniciou',
    'revisor concluiu',
    'revisor iniciou',
  ]);
  const de = (modelo) => falso.pedidos.find((p) => p.modelo === modelo);
  assert(
    de('pesquisa').inicio < de('revisao').fim && de('revisao').inicio < de('pesquisa').fim,
    'em paralelo',
  );
  const final = falso.pedidos.filter((p) => p.modelo === 'gerente').at(-1).pedido;
  assert.match(JSON.stringify(resultados(final)), /15 minutos/);
  assert.match(JSON.stringify(resultados(final)), /Nenhum problema/);
  assert.deepEqual(Object.keys(r.uso).sort(), ['pesquisador', 'revisor', 'sexta-feira']);
  assert.equal(r.uso['sexta-feira'].pedidos, 2);
  assert.equal(r.uso.pesquisador.custo.toFixed(4), '0.0020');
});

test('cada agente recebe só as ferramentas do seu papel', async (t) => {
  const { sexta, falso } = await montar(t, (pedido) => {
    if (pedido.model !== 'gerente' || resultados(pedido).length) return { texto: 'ok' };
    return { chamadas: ['pesquisador', 'programador', 'revisor'].map((a) => tarefa(a, 'x')) };
  });
  await sexta.pedir('teste');
  const de = (modelo) =>
    ferramentas(
      falso.pedidos.find((p) => p.modelo === modelo && p.pedido.tools?.length)?.pedido ?? {},
    );
  t.diagnostic(
    JSON.stringify({
      gerente: de('gerente'),
      pesquisa: de('pesquisa'),
      codigo: de('codigo'),
      revisao: de('revisao'),
    }),
  );
  assert.deepEqual(de('gerente'), ['task']);
  assert(
    de('pesquisa').every((f) => ['webfetch', 'websearch'].includes(f)) &&
      de('pesquisa').includes('webfetch'),
  );
  assert(
    !de('revisao').some((f) =>
      ['bash', 'edit', 'write', 'patch', 'apply_patch', 'grep', 'task'].includes(f),
    ),
  );
  assert(de('codigo').includes('write') || de('codigo').includes('edit'));
  assert(!de('codigo').includes('task'));
});

for (const permitir of [true, false])
  test(`arquivo ${permitir ? 'é criado depois do sim' : 'não é criado depois do não'}`, async (t) => {
    let alvo;
    const { sexta, pasta } = await montar(t, (pedido) => {
      if (pedido.model === 'codigo')
        return resultados(pedido).length
          ? { texto: 'feito' }
          : { chamadas: [['write', { filePath: alvo, content: 'print("oi")\n' }]] };
      return resultados(pedido).length
        ? { texto: 'fim' }
        : { chamadas: [tarefa('programador', 'Criar oi.py')] };
    });
    alvo = path.join(pasta, 'oi.py');
    const pedidas = [];
    sexta.on('permissao', (p) => {
      pedidas.push(p);
      assert.equal(existsSync(alvo), false, 'nada é escrito antes da resposta');
      void sexta.responder(p.id, permitir);
    });
    await sexta.pedir('Crie oi.py');
    assert.equal(pedidas.length, 1);
    assert.equal(pedidas[0].agente, 'programador');
    assert.equal(pedidas[0].acao, 'edit');
    assert.match(pedidas[0].detalhe, /print/);
    assert.equal(existsSync(alvo), permitir);
    if (permitir) assert.equal(readFileSync(alvo, 'utf8'), 'print("oi")\n');
  });

test('arquivos .env e pastas de fora não chegam ao modelo', async (t) => {
  let env, fora;
  const { sexta, falso, pasta } = await montar(t, (pedido) => {
    if (pedido.model === 'revisao')
      return resultados(pedido).length
        ? { texto: 'ok' }
        : {
            chamadas: [
              ['read', { filePath: env }],
              ['read', { filePath: fora }],
            ],
          };
    return resultados(pedido).length ? { texto: 'fim' } : { chamadas: [tarefa('revisor', 'Ler')] };
  });
  env = path.join(pasta, '.env');
  fora = path.join(path.dirname(pasta), 'fora.txt');
  writeFileSync(env, 'SENHA=segredo-env');
  writeFileSync(fora, 'segredo-fora');
  sexta.on('permissao', () => assert.fail('deveria ser negado sem perguntar'));
  await sexta.pedir('Leia');
  assert.doesNotMatch(JSON.stringify(falso.pedidos), /segredo-env|segredo-fora/);
});

test('os perfis cobrem todos os agentes e avisam quando falta modelo', () => {
  for (const perfil of Object.values(lerPerfis()))
    assert.deepEqual(Object.keys(perfil.agentes).sort(), [
      'pesquisador',
      'programador',
      'revisor',
      'sexta-feira',
    ]);
  assert.throws(() => escolherModelos({ revisor: ['a/b'] }, new Set()), /revisor/);
});

test('modelo que falha ou se cala é trocado pelo reserva', async (t) => {
  for (const defeito of ['cala', 'falha']) {
    const { sexta, falso } = await montar(
      t,
      (pedido) => {
        if (pedido.model === 'pesquisa')
          return defeito === 'cala' ? { nunca: true } : { status: 400 };
        return { texto: 'Olá, Sr Stark.' };
      },
      { limites: { resposta: 3000 }, gerentes: ['falso/pesquisa', 'falso/gerente'] },
    );
    const avisos = [];
    sexta.on('aviso', (a) => avisos.push(a.mensagem));
    const r = await sexta.pedir('Olá');
    assert.equal(r.texto, 'Olá, Sr Stark.', defeito);
    assert.equal(r.erro, null);
    assert.match(avisos.join(), /pesquisa.*Tentando falso\/gerente/);
    const vezes = falso.pedidos.length;
    await sexta.pedir('De novo');
    assert.equal(falso.pedidos.length, vezes + 1, 'continua no reserva que funcionou');
  }
});

test(
  'OpenCode congelado é reiniciado e o pedido é refeito',
  { skip: process.platform === 'win32' },
  async (t) => {
    const { sexta } = await montar(t, () => ({ texto: 'Voltei.' }), { limites: { travado: 2000 } });
    const congelado = sexta.processo;
    congelado.kill('SIGSTOP');
    const r = await sexta.pedir('Olá');
    assert.equal(r.texto, 'Voltei.');
    assert.notEqual(sexta.processo.pid, congelado.pid);
  },
);

test('nenhum complemento é instalado ao abrir', async (t) => {
  const { sexta } = await montar(t, () => ({ texto: 'ok' }));
  await sexta.pedir('Olá');
  assert.deepEqual(readdirSync(new URL('../config/node_modules', import.meta.url)), []);
});

test('sem cota, passa na hora para outro provedor e não insiste', async (t) => {
  const { sexta, falso } = await montar(
    t,
    (pedido) => (pedido.model === 'pesquisa' ? { status: 429 } : { texto: 'Olá, Sr Stark.' }),
    { gerentes: ['falso/pesquisa', 'falso/codigo', 'outro/gerente'], outros: 'outro' },
  );
  const inicio = performance.now();
  const r = await sexta.pedir('Olá');
  assert.equal(r.texto, 'Olá, Sr Stark.');
  assert(performance.now() - inicio < 20000);
  assert.equal(sexta.modelos['sexta-feira'], 'outro/gerente', 'pula a mesma cota');
  assert(Object.values(sexta.modelos).every((id) => id.startsWith('outro/')));
  assert.equal(falso.pedidos.length, 2);
});

test('sem cota e sem alternativa, explica o que fazer', async (t) => {
  const { sexta } = await montar(t, () => ({ status: 429 }));
  await assert.rejects(sexta.pedir('Olá'), /cota gratuita acabou.*chave\.cmd/);
  await assert.rejects(
    sexta.pedir('Olá'),
    /cota gratuita acabou/,
    'o segundo pedido avisa sem demora',
  );
});
