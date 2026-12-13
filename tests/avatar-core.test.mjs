// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { AvatarCore, CORE_ID, DEFAULT_COLOR } from '../apps/desktop/renderer/avatar-core.mjs';

// Canvas mock mínimo para testar lógica sem DOM real.
function createMockCanvas() {
  const ctx = {
    setTransform() {},
    clearRect() {},
    fillRect() {},
    fillStyle: '',
    beginPath() {},
    arc() {},
    fill() {},
    createRadialGradient() {
      return { addColorStop() {} };
    },
    rotate() {},
    translate() {},
    strokeStyle: '',
    lineWidth: 0,
    ellipse() {},
    stroke() {},
    save() {},
    restore() {},
    font: '',
    textAlign: '',
    fillText() {},
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    setLineDash() {},
    lineDashOffset: 0,
    globalCompositeOperation: '',
    createLinearGradient() {
      return { addColorStop() {} };
    },
    measureText() {
      return { width: 0 };
    },
  };
  return {
    hidden: true,
    setAttribute() {},
    getContext() {
      return ctx;
    },
    clientWidth: 400,
    clientHeight: 400,
    width: 0,
    height: 0,
    style: {},
    dataset: {},
  };
}

// Mock de requestAnimationFrame/cancelAnimationFrame que não executa callbacks.
const rafMap = new Map();
let rafCounter = 0;
globalThis.requestAnimationFrame = (cb) => {
  const id = ++rafCounter;
  rafMap.set(id, cb);
  return id;
};
globalThis.cancelAnimationFrame = (id) => rafMap.delete(id);
globalThis.window = { devicePixelRatio: 1 };
globalThis.performance = { now: () => Date.now() };

test('CORE_ID e DEFAULT_COLOR são exportados corretamente', () => {
  assert.equal(CORE_ID, 'sexta-feira-core');
  assert.equal(DEFAULT_COLOR, '#39d5ff');
});

test('AvatarCore inicia oculto e não rodando', () => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  assert.equal(core.hidden(), true);
  assert.equal(core.running, false);
  assert.equal(core.mode, 'idle');
  assert.equal(core.color, DEFAULT_COLOR);
  assert.equal(core.level, 0);
});

test('update altera modo, cor e nível de áudio', (t) => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);

  core.update({ mode: 'listen', color: '#ffa63d', level: 0.5 });
  assert.equal(core.mode, 'listen');
  assert.equal(core.color, '#ffa63d');
  assert.equal(core.level, 0.5);

  core.update({ mode: 'think' });
  assert.equal(core.mode, 'think');
  assert.equal(core.color, '#ffa63d'); // cor preservada
  assert.equal(core.level, 0.5); // nível preservado

  core.update({ level: 0 });
  assert.equal(core.level, 0);
});

test('start mostra o canvas e marca como rodando', (t) => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  core.start();
  assert.equal(core.running, true);
  assert.equal(canvas.hidden, false);
  core.stop();
  assert.equal(core.running, false);
  assert.equal(canvas.hidden, true);
});

test('stop oculta o canvas e para a animação', (t) => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  core.start();
  core.stop();
  assert.equal(core.running, false);
  assert.equal(canvas.hidden, true);
});

test('image retorna null quando oculto e o canvas quando visível', (t) => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  assert.equal(core.image(), null);
  core.start();
  assert.equal(core.image(), canvas);
  core.stop();
  assert.equal(core.image(), null);
});

test('modos válidos: idle, listen, talk, think', (t) => {
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  for (const mode of ['idle', 'listen', 'talk', 'think']) {
    core.update({ mode });
    assert.equal(core.mode, mode);
  }
});

test('cor padrão é ciano #39d5ff', () => {
  assert.equal(DEFAULT_COLOR, '#39d5ff');
  const canvas = createMockCanvas();
  const core = new AvatarCore(canvas);
  assert.equal(core.color, DEFAULT_COLOR);
});
