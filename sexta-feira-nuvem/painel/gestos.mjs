// Interpreta os 21 pontos da mão. Sem câmera nem mouse: só recebe pontos e
// devolve ações, para poder ser testado sozinho.
//
// Gestos:
//   palma aberta por 1 s   liga ou desliga o controle
//   indicador              move o cursor
//   pinça rápida           clica
//   pinça segurada         arrasta
//   dois dedos (V) 0,7 s   ouvir
//   punho por 0,5 s        para tudo

const PULSO = 0,
  POLEGAR = 4,
  BASE_INDICADOR = 5,
  INDICADOR = 8,
  BASE_MEDIO = 9;
const DEDOS = [
  [6, 8],
  [10, 12],
  [14, 16],
  [18, 20],
]; // [articulação, ponta]

const TEMPO = { palma: 1000, punho: 500, dois: 700 };
const SEGURAR_PINCA = 300;
const MAO_PERDIDA = 300;
const QUADROS_ESTAVEIS = 3;
const QUADROS_PINCA = 2; // Um toque rápido dura poucos quadros.
// Só a parte central da imagem é usada: alcançar as bordas da tela não exige esticar o braço.
const AREA = { x0: 0.2, x1: 0.8, y0: 0.15, y1: 0.7 };

const limitar = (v) => Math.min(1, Math.max(0, v));

/** `proporcao` é largura / altura da imagem. */
export function classificar(pontos, proporcao = 4 / 3, pincaAntes = false) {
  const distancia = (a, b) =>
    Math.hypot((pontos[a].x - pontos[b].x) * proporcao, pontos[a].y - pontos[b].y);
  const palma = distancia(PULSO, BASE_MEDIO);
  if (!(palma > 0.04)) return 'nenhum'; // Mão longe demais para confiar.
  const [indicador, medio, anelar, minimo] = DEDOS.map(
    ([articulacao, ponta]) => distancia(PULSO, ponta) > distancia(PULSO, articulacao) * 1.12,
  );
  // No punho, polegar e indicador também se tocam; na pinça, a ponta fica longe do pulso.
  const juntos = distancia(POLEGAR, INDICADOR) / palma < (pincaAntes ? 0.42 : 0.28);
  if (juntos && distancia(PULSO, INDICADOR) / palma > 1.15) return 'pinca';
  if (indicador && medio && anelar && minimo) return 'palma';
  if (indicador && medio && !anelar && !minimo) return 'dois';
  if (indicador && !medio && !anelar && !minimo) return 'apontar';
  if (!indicador && !medio && !anelar && !minimo) return 'punho';
  return 'nenhum';
}

/** Filtro One Euro: firme com a mão parada, rápido em movimento. */
export class Suavizador {
  constructor({ corte = 1.1, beta = 7, corteVelocidade = 1 } = {}) {
    Object.assign(this, { corte, beta, corteVelocidade });
  }
  filtrar(valor, t) {
    if (this.t === undefined || t - this.t > 500) {
      Object.assign(this, { t, valor, velocidade: 0 });
      return valor;
    }
    const dt = Math.max(0.001, (t - this.t) / 1000);
    const peso = (corte) => 1 / (1 + 1 / (2 * Math.PI * corte * dt));
    const bruta = (valor - this.valor) / dt;
    this.velocidade += peso(this.corteVelocidade) * (bruta - this.velocidade);
    this.valor += peso(this.corte + this.beta * Math.abs(this.velocidade)) * (valor - this.valor);
    this.t = t;
    return this.valor;
  }
}

export class ControleDeMao {
  constructor() {
    this.ligado = false;
    this.arrastando = false;
    this.gesto = 'nenhum';
    this.#reiniciar();
  }

  #reiniciar() {
    this.candidato = 'nenhum';
    this.quadros = 0;
    this.desde = 0;
    this.usado = false;
    this.pinca = null;
    this.x = new Suavizador();
    this.y = new Suavizador();
  }

  /** Desliga e solta o botão, se estiver preso. */
  desligar() {
    const acoes = this.#desligar();
    this.#reiniciar();
    // Exige soltar o gesto atual antes de aceitar outro.
    this.usado = true;
    this.candidato = this.gesto;
    return acoes;
  }

  /** Um quadro da câmera. `pontos` é null quando não há mão. Devolve as ações. */
  quadro(pontos, t, proporcao) {
    if (!pontos) {
      this.ultima ??= t;
      if (t - this.ultima < MAO_PERDIDA) return [];
      const acoes = this.arrastando ? [{ tipo: 'soltar' }] : [];
      this.arrastando = false;
      this.gesto = 'nenhum';
      this.#reiniciar();
      return acoes;
    }
    this.ultima = t;

    const visto = classificar(pontos, proporcao, this.gesto === 'pinca');
    if (visto !== this.candidato) {
      this.candidato = visto;
      this.quadros = 1;
      this.desde = t;
      this.usado = false;
    } else this.quadros++;

    const acoes = [];
    const antes = this.gesto;
    if (this.quadros >= (visto === 'pinca' ? QUADROS_PINCA : QUADROS_ESTAVEIS)) this.gesto = visto;

    // Gestos segurados. Cada um vale uma vez até a mão mudar.
    const espera = TEMPO[this.gesto];
    if (espera && visto === this.gesto && !this.usado && t - this.desde >= espera) {
      this.usado = true;
      if (this.gesto === 'dois') acoes.push({ tipo: 'ouvir' });
      else if (this.gesto === 'punho') acoes.push(...this.#desligar(), { tipo: 'parar' });
      else if (this.ligado) acoes.push(...this.#desligar(), { tipo: 'desligou' });
      else {
        this.ligado = true;
        acoes.push({ tipo: 'ligou' });
      }
    }
    if (!this.ligado) return acoes;

    if (antes !== 'pinca' && this.gesto === 'pinca') this.pinca = t;
    if (antes === 'pinca' && this.gesto !== 'pinca') {
      if (this.arrastando) acoes.push({ tipo: 'soltar' });
      // Fechar a mão no meio da pinça é desistência, não clique.
      else if (this.gesto !== 'punho') acoes.push({ tipo: 'clicar' });
      this.arrastando = false;
      this.pinca = null;
    }
    const segurando = this.gesto === 'pinca' && t - this.pinca >= SEGURAR_PINCA;
    // Durante a pinça rápida o cursor fica parado, para o clique não escorregar.
    // E para assim que o gesto começa a mudar, antes mesmo de ser confirmado.
    if (visto === this.gesto && (visto === 'apontar' || segurando)) {
      // A base do indicador treme menos que a ponta e não se mexe na pinça.
      const { x, y } = pontos[BASE_INDICADOR];
      const posicao = {
        x: this.x.filtrar(limitar((1 - x - AREA.x0) / (AREA.x1 - AREA.x0)), t),
        y: this.y.filtrar(limitar((y - AREA.y0) / (AREA.y1 - AREA.y0)), t),
      };
      if (segurando && !this.arrastando) {
        this.arrastando = true;
        acoes.push({ tipo: 'baixar' });
      }
      acoes.push({ tipo: 'mover', ...posicao });
    }
    return acoes;
  }

  #desligar() {
    const acoes = this.arrastando ? [{ tipo: 'soltar' }] : [];
    this.ligado = this.arrastando = false;
    this.pinca = null;
    return acoes;
  }

  /** Quanto falta para um gesto segurado valer, de 0 a 1. */
  progresso(t) {
    const espera = TEMPO[this.gesto];
    return espera && !this.usado && this.candidato === this.gesto
      ? limitar((t - this.desde) / espera)
      : 0;
  }
}
