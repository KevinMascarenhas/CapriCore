// SPDX-License-Identifier: GPL-3.0-only
// Avatar "núcleo holográfico" da Sexta-Feira.
// Desenhado por código (canvas), sem sprites. Estados: idle, listen, talk, think.

const CORE_ID = 'sexta-feira-core';
const DEFAULT_COLOR = '#39d5ff';
const POINTS = 420;

const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgba = (h, a) => {
  const [r, g, b] = hexRgb(h);
  return `rgba(${r},${g},${b},${a})`;
};

function fit(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

// Distribuição de Fibonacci sobre uma esfera.
function buildSpherePoints(n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const r = Math.sqrt(1 - y * y);
    const th = i * 2.399963; // ângulo áureo em radianos
    pts.push([Math.cos(th) * r, y, Math.sin(th) * r, Math.random() * 6.28]);
  }
  return pts;
}

const SPHERE_POINTS = buildSpherePoints(POINTS);

const TARGET_SPIN = Object.freeze({
  idle: 0.004,
  listen: 0.007,
  talk: 0.006,
  think: 0.028,
});

const STATE_LABELS = Object.freeze({
  idle: 'EM ESPERA',
  listen: 'OUVINDO',
  talk: 'FALANDO',
  think: 'PROCESSANDO',
});

const requestAnimFrame =
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (callback) => setTimeout(callback, 16);
const cancelAnimFrame =
  typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : (id) => clearTimeout(id);

/**
 * Nível de áudio simulado quando não há nível real disponível.
 * Usado como fallback para a onda de fala.
 */
class AudioLevelSim {
  constructor() {
    this.syll = 0;
    this.syllTarget = 0;
    this.nextSyll = 0;
  }
  sample(t, mode) {
    if (mode === 'talk') {
      if (t > this.nextSyll) {
        this.syllTarget = Math.random() < 0.15 ? 0.05 : 0.35 + Math.random() * 0.65;
        this.nextSyll = t + 70 + Math.random() * 140;
      }
    } else if (mode === 'listen') {
      if (t > this.nextSyll) {
        this.syllTarget = Math.random() < 0.5 ? 0.05 : 0.15 + Math.random() * 0.45;
        this.nextSyll = t + 90 + Math.random() * 200;
      }
    } else {
      this.syllTarget = 0;
    }
    this.syll += (this.syllTarget - this.syll) * 0.25;
    return this.syll;
  }
}

/**
 * Desenha o núcleo holográfico da Sexta-Feira em um canvas.
 * Não depende de sprites PNG nem de assets externos.
 */
export class AvatarCore {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.hidden = true;

    this.mode = 'idle';
    this.color = DEFAULT_COLOR;
    this.level = 0;
    this.t0 = performance.now();

    this.rotY = 0;
    this.rotX = 0.35;
    this.spin = 0;

    this.audio = new AudioLevelSim();
    this.animationFrame = null;
    this.running = false;

    // Estados dos anéis/cometas (animados por t)
    this.ringRot = [0, 0];
    this.cometOffset = [0, 0, 0];
  }

  start() {
    if (this.running) return;
    this.canvas.hidden = false;
    this.running = true;
    this.t0 = performance.now();
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.animationFrame) {
      cancelAnimFrame(this.animationFrame);
      this.animationFrame = null;
    }
    this.canvas.hidden = true;
  }

  /** Atualiza o estado externo (chamado pelo loop do app). */
  update({ mode, color, level }) {
    if (mode && mode !== this.mode) this.mode = mode;
    if (color && color !== this.color) this.color = color;
    if (level !== undefined) this.level = level;
  }

  loop(now) {
    if (!this.running) return;
    this.animationFrame = requestAnimFrame((n) => this.loop(n));
    this.draw(now);
  }

  draw(now) {
    const { ctx, w, h } = fit(this.canvas);
    ctx.clearRect(0, 0, w, h);

    const t = now - this.t0;
    const col = this.color;
    const mode = this.mode;
    const cx = w / 2;
    const cy = h / 2 - 8;

    // Nível de áudio (fallback simulado quando não há nível real)
    const lvl = this.level > 0 ? this.level : this.audio.sample(t, mode);

    // Rotação da esfera
    const targetSpin = TARGET_SPIN[mode] ?? TARGET_SPIN.idle;
    this.spin += (targetSpin - this.spin) * 0.05;
    this.rotY += this.spin;
    this.rotX = 0.35 + Math.sin(t / 2400) * 0.12;
    const R = 108 + Math.sin(t / 1100) * 3 + lvl * 14;

    // Halo de fundo
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.9);
    halo.addColorStop(0, rgba(col, 0.2 + lvl * 0.18));
    halo.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);

    // Núcleo central
    const coreR = 20 + lvl * 16 + (mode === 'think' ? Math.sin(t / 120) * 3 : 0);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.4);
    g.addColorStop(0, 'rgba(255,255,255,0.95)');
    g.addColorStop(0.25, rgba(col, 0.9));
    g.addColorStop(1, rgba(col, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Treliça de pontos em esfera (distribuição de Fibonacci)
    const cyR = Math.cos(this.rotY);
    const syR = Math.sin(this.rotY);
    const cxR = Math.cos(this.rotX);
    const sxR = Math.sin(this.rotX);
    for (const p of SPHERE_POINTS) {
      let [x, y, z, ph] = p;
      let disp = 1;
      if (mode === 'talk') disp += lvl * 0.16 * Math.sin(ph + t / 110 + y * 4);
      if (mode === 'listen') disp += lvl * 0.1 * Math.sin(ph * 3 + t / 160);
      x *= disp;
      y *= disp;
      z *= disp;
      const x1 = x * cyR + z * syR;
      const z1 = -x * syR + z * cyR;
      const y2 = y * cxR - z1 * sxR;
      const z2 = y * sxR + z1 * cxR;
      const depth = (z2 + 1) / 2;
      ctx.fillStyle = rgba(col, 0.15 + depth * 0.75);
      const s = 0.8 + depth * 1.6;
      ctx.fillRect(cx + x1 * R - s / 2, cy + y2 * R - s / 2, s, s);
    }

    // Anéis orbitais com marcas
    ctx.lineWidth = 1.4;
    for (let k = 0; k < 2; k++) {
      const tilt = k === 0 ? 0.32 : -0.5;
      const rr = R * (1.28 + k * 0.16);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(tilt);
      ctx.strokeStyle = rgba(col, 0.45);
      ctx.beginPath();
      ctx.ellipse(0, 0, rr, rr * 0.28, 0, 0, Math.PI * 2);
      ctx.stroke();
      const ticks = 28;
      const rot = (t / (k ? -2600 : 1900)) * (mode === 'think' ? 3 : 1);
      for (let i = 0; i < ticks; i++) {
        const a = rot + (i / ticks) * Math.PI * 2;
        const front = Math.sin(a) > 0;
        ctx.fillStyle = rgba(col, front ? 0.9 : 0.3);
        ctx.fillRect(Math.cos(a) * rr - 1, Math.sin(a) * rr * 0.28 - 1, i % 7 === 0 ? 4 : 2, 2);
      }
      ctx.restore();
    }

    // Arcos de escuta (listen)
    if (mode === 'listen') {
      ctx.strokeStyle = rgba(col, 0.8);
      ctx.lineWidth = 2.5;
      for (let i = 0; i < 4; i++) {
        const a0 = i * (Math.PI / 2) + t / 900;
        const r = R * 1.72 + lvl * 18;
        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a0 + 0.7);
        ctx.stroke();
      }
    }

    // Cometas de processamento (think)
    if (mode === 'think') {
      for (let i = 0; i < 3; i++) {
        const a = t / 260 + i * 2.094;
        const r = R * 1.15;
        for (let j = 0; j < 10; j++) {
          const aj = a - j * 0.06;
          ctx.fillStyle = rgba(col, 0.9 - j * 0.085);
          ctx.beginPath();
          ctx.arc(
            cx + Math.cos(aj) * r,
            cy + Math.sin(aj) * r * 0.45,
            3 - j * 0.22,
            0,
            Math.PI * 2,
          );
          ctx.fill();
        }
      }
    }

    // Onda da fala (talk)
    if (mode === 'talk') {
      ctx.strokeStyle = rgba(col, 0.85);
      ctx.lineWidth = 2;
      ctx.beginPath();
      let first = true;
      for (let x = -150; x <= 150; x += 3) {
        const env = Math.cos((x / 150) * (Math.PI / 2));
        const y = Math.sin(x / 9 + t / 70) * Math.sin(x / 23 - t / 140) * lvl * 22 * env;
        if (first) {
          ctx.moveTo(cx + x, h - 30 + y);
          first = false;
        } else {
          ctx.lineTo(cx + x, h - 30 + y);
        }
      }
      ctx.stroke();
    }

    // Rótulo
    ctx.font = '600 11px "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = rgba(col, 0.9);
    ctx.fillText('SEXTA-FEIRA', 14, 22);
    ctx.fillStyle = rgba(col, 0.55);
    ctx.fillText(STATE_LABELS[mode] ?? STATE_LABELS.idle, 14, 38);
  }

  image() {
    return this.canvas.hidden ? null : this.canvas;
  }

  hidden() {
    return this.canvas.hidden;
  }
}

export { CORE_ID, DEFAULT_COLOR };
