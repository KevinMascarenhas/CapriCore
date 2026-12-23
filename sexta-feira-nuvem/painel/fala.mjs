// Transforma o texto que chega aos pedaços em frases prontas para falar.

const FIM_DE_FRASE = /[.!?…]+["')\]]*(?=\s)|\n+/g;
const ABREVIACOES = /(?:^|\s)(?:Sr|Sra|Dr|Dra|Prof|Profa|etc|ex|pág|nº|vs)\.$/i;

/** Tira do texto o que não faz sentido em voz alta. */
export function limparParaFala(texto) {
  return texto
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link na tela')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s+/gm, '')
    .replace(/^\s*\|.*\|\s*$/gm, '')
    .replace(/[*_~#|]+/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export class CortadorDeFrases {
  constructor() {
    this.resto = '';
    this.noCodigo = false;
  }

  /** Recebe um pedaço e devolve as frases que já ficaram completas. */
  receber(pedaco) {
    this.resto += pedaco;
    const frases = [];
    for (;;) {
      const cerca = this.resto.indexOf('```');
      if (this.noCodigo) {
        if (cerca < 0) {
          this.resto = this.resto.slice(-2); // A cerca pode chegar dividida.
          return frases;
        }
        this.resto = this.resto.slice(cerca + 3);
        this.noCodigo = false;
        continue;
      }
      if (cerca < 0) break;
      frases.push(...this.#cortar(this.resto.slice(0, cerca), true), 'O código está na tela.');
      this.resto = this.resto.slice(cerca + 3);
      this.noCodigo = true;
    }
    const prontas = this.#cortar(this.resto, false);
    return [...frases, ...prontas];
  }

  /** Devolve o que sobrou, no fim da resposta. */
  terminar() {
    const frases = this.noCodigo ? [] : this.#cortar(this.resto, true);
    this.resto = '';
    this.noCodigo = false;
    return frases;
  }

  #cortar(texto, tudo) {
    const frases = [];
    let inicio = 0;
    for (const { index, 0: marca } of texto.matchAll(FIM_DE_FRASE)) {
      const fim = index + marca.length;
      const trecho = texto.slice(inicio, fim);
      if (ABREVIACOES.test(trecho) || /(?:^|\n)\s*\d+\.$/.test(trecho)) continue;
      frases.push(trecho);
      inicio = fim;
    }
    if (tudo) frases.push(texto.slice(inicio));
    else this.resto = texto.slice(inicio);
    return frases.map(limparParaFala).filter((frase) => /[\p{L}\p{N}]/u.test(frase));
  }
}

/**
 * Procura o nome da assistente. Devolve null se ela não foi chamada,
 * ou o pedido que veio depois do nome (vazio se veio só o nome).
 */
export function extrairChamado(texto) {
  const achado = texto.match(/(?:^|[^\p{L}])sexta[\s-]*feira(?![\p{L}])[\s,.:;!?-]*/iu);
  return achado ? texto.slice(achado.index + achado[0].length).trim() : null;
}
