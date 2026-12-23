import assert from 'node:assert/strict';
import test from 'node:test';
import { classificar, ControleDeMao, Suavizador } from '../painel/gestos.mjs';

// Mão sintética, de pé, com o pulso embaixo. Dedos: indicador, médio, anelar, mínimo.
function mao({ dedos = [1, 1, 1, 1], pinca = false, x = 0.5, y = 0.5 } = {}) {
  const p = Array.from({ length: 21 }, () => ({ x, y }));
  p[0] = { x, y: y + 0.2 };
  dedos.forEach((aberto, i) => {
    const base = 5 + i * 4;
    const dx = x - 0.045 + i * 0.03;
    p[base] = { x: dx, y };
    p[base + 1] = { x: dx, y: y - 0.08 };
    p[base + 2] = { x: dx, y: aberto ? y - 0.12 : y - 0.04 };
    p[base + 3] = { x: dx, y: aberto ? y - 0.16 : y + 0.04 };
  });
  p[4] = pinca ? { x: p[8].x + 0.01, y: p[8].y + 0.01 } : { x: x - 0.12, y: y + 0.02 };
  return p;
}
const PALMA = {},
  PUNHO = { dedos: [0, 0, 0, 0] },
  APONTAR = { dedos: [1, 0, 0, 0] };
const DOIS = { dedos: [1, 1, 0, 0] },
  PINCA = { pinca: true };

function sessao() {
  const controle = new ControleDeMao();
  let t = 0;
  return {
    controle,
    fazer(forma, ms) {
      const acoes = [];
      for (const fim = t + ms; t < fim; t += 50)
        acoes.push(...controle.quadro(forma && mao(forma), t, 4 / 3));
      return acoes;
    },
  };
}
const tipos = (acoes) =>
  acoes.map((a) => a.tipo).filter((tipo, i, l) => tipo !== 'mover' || l[i - 1] !== 'mover');

test('reconhece cada gesto, também com a mão inclinada', () => {
  const girar = (pontos, graus) => {
    const a = (graus * Math.PI) / 180;
    return pontos.map(({ x, y }) => {
      const dx = ((x - 0.5) * 4) / 3,
        dy = y - 0.5;
      return {
        x: 0.5 + ((dx * Math.cos(a) - dy * Math.sin(a)) * 3) / 4,
        y: 0.5 + dx * Math.sin(a) + dy * Math.cos(a),
      };
    });
  };
  for (const [nome, forma] of Object.entries({
    palma: PALMA,
    punho: PUNHO,
    apontar: APONTAR,
    dois: DOIS,
    pinca: PINCA,
  }))
    for (const graus of [0, 35, -35, 90])
      assert.equal(classificar(girar(mao(forma), graus)), nome, `${nome} a ${graus}°`);
});

test('nada mexe no mouse antes de ligar com a palma por 1 segundo', () => {
  const s = sessao();
  assert.deepEqual(s.fazer(APONTAR, 1000), []);
  assert.deepEqual(s.fazer(PINCA, 1000), []);
  assert.deepEqual(s.fazer(PALMA, 800), []);
  assert.deepEqual(tipos(s.fazer(PALMA, 400)), ['ligou']);
  assert.deepEqual(s.fazer(PALMA, 3000), [], 'segurar a palma não fica alternando');
});

test('pinça rápida clica sem mover; pinça segurada arrasta e solta', () => {
  const s = sessao();
  s.fazer(PALMA, 1200);
  assert.deepEqual(tipos(s.fazer(APONTAR, 500)), ['mover']);
  assert.deepEqual(tipos([...s.fazer(PINCA, 250), ...s.fazer(APONTAR, 150)]), ['clicar', 'mover']);
  s.fazer(APONTAR, 500);
  assert.deepEqual(
    tipos([...s.fazer(PINCA, 800), ...s.fazer(APONTAR, 150)]),
    ['baixar', 'mover', 'soltar', 'mover'],
    'solta antes de voltar a mover',
  );
});

test('punho para tudo e solta o botão preso', () => {
  const s = sessao();
  s.fazer(PALMA, 1200);
  s.fazer(APONTAR, 300);
  s.fazer(PINCA, 700);
  assert(s.controle.arrastando);
  assert.deepEqual(tipos(s.fazer(PUNHO, 1000)), ['soltar', 'parar']);
  assert.equal(s.controle.ligado, false);
  assert.deepEqual(s.fazer(APONTAR, 500), []);
});

test('mão que some da câmera solta o botão', () => {
  const s = sessao();
  s.fazer(PALMA, 1200);
  s.fazer(APONTAR, 300);
  s.fazer(PINCA, 700);
  assert.deepEqual(tipos(s.fazer(null, 200)), [], 'uma falha curta não solta');
  assert.deepEqual(tipos(s.fazer(null, 400)), ['soltar']);
});

test('dois dedos pedem para ouvir, mesmo com o controle desligado', () => {
  assert.deepEqual(tipos(sessao().fazer(DOIS, 900)), ['ouvir']);
});

test('o cursor é espelhado, alcança as bordas e não treme', () => {
  const s = sessao();
  s.fazer(PALMA, 1200);
  assert(
    s.fazer({ ...APONTAR, x: 0.1 }, 1500).at(-1).x > 0.99,
    'mão à esquerda da imagem, cursor à direita',
  );
  assert(s.fazer({ ...APONTAR, x: 0.95 }, 1500).at(-1).x < 0.01);
  const f = new Suavizador();
  const saida = Array.from({ length: 60 }, (_, i) =>
    f.filtrar(0.5 + (i % 2 ? 0.006 : -0.006), i * 60),
  ).slice(20);
  assert(Math.max(...saida) - Math.min(...saida) < 0.006, 'reduz a tremida pela metade ou mais');
});

test('indicador apontado para a tela, curto na imagem, não vira punho nem desliga', () => {
  const pontos = mao(APONTAR);
  const base = pontos[5];
  for (const i of [6, 7, 8])
    pontos[i] = {
      x: base.x + (pontos[i].x - base.x) * 0.25,
      y: base.y + (pontos[i].y - base.y) * 0.25,
    };
  assert.equal(classificar(pontos), 'apontar');
});

test('punho com o polegar encostado no indicador não vira clique', () => {
  const pontos = mao(PUNHO);
  pontos[4] = { ...pontos[8] };
  assert.equal(classificar(pontos), 'punho');
});
