// Ouvir e falar com o que o próprio navegador oferece. Nenhum modelo roda aqui:
// o áudio do pedido vai para o serviço de voz do navegador (Microsoft ou Google).
import { CortadorDeFrases, extrairChamado } from './fala.mjs';

const ERROS = {
  'not-allowed': 'O microfone está bloqueado. Libere o acesso no cadeado da janela.',
  'audio-capture': 'Não encontrei um microfone.',
  network:
    'O serviço de voz do navegador não respondeu. Verifique a internet ou abra com "--navegador chrome".',
  'service-not-allowed': 'O reconhecimento de voz está desativado neste navegador.',
  'language-not-supported': 'Este navegador não reconhece português do Brasil.',
};

/** Eventos: parcial(texto), pedido(texto), mudou(estado), erro(mensagem). */
export class Ouvido {
  constructor(eventos) {
    this.eventos = eventos;
    this.modo = 'parado'; // parado | pedido | nome
    this.vigiar = false; // Esperar pelo nome quando estiver livre.
    this.falhas = 0;
  }

  get disponivel() {
    return Boolean(window.SpeechRecognition ?? window.webkitSpeechRecognition);
  }

  /** Ouve um único pedido. */
  ouvir() {
    if (!this.disponivel) return this.eventos.erro('Este navegador não tem reconhecimento de voz.');
    this.falhas = 0;
    this.#comecar('pedido');
  }

  /** Volta a esperar pelo nome, se essa opção estiver ligada. */
  esperarNome() {
    if (this.vigiar && this.modo === 'parado') this.#comecar('nome');
  }

  parar() {
    clearTimeout(this.repetir);
    const atual = this.atual;
    this.atual = null;
    atual?.abort();
    this.#mudar('parado');
  }

  #mudar(modo) {
    if (this.modo === modo) return;
    this.modo = modo;
    this.eventos.mudou(modo);
  }

  #comecar(modo) {
    this.parar();
    const r = new (window.SpeechRecognition ?? window.webkitSpeechRecognition)();
    r.lang = 'pt-BR';
    r.interimResults = true;
    r.continuous = false;
    this.atual = r;
    let final = '';
    let erro = null;
    r.onresult = ({ results }) => {
      if (this.atual !== r) return;
      const texto = Array.from(results, (item) => item[0].transcript)
        .join(' ')
        .trim();
      if (results[results.length - 1].isFinal) final = texto;
      const visivel = modo === 'nome' ? extrairChamado(texto) : texto;
      if (visivel !== null) this.eventos.parcial(visivel || 'Sim?');
    };
    r.onerror = (evento) => (erro = evento.error);
    r.onend = () => {
      if (this.atual !== r) return; // Cancelado por nós.
      this.atual = null;
      this.#mudar('parado');
      if (erro && erro !== 'no-speech' && erro !== 'aborted') {
        this.falhas++;
        if (ERROS[erro] && (erro !== 'network' || modo === 'pedido' || this.falhas >= 3)) {
          this.vigiar = false;
          return this.eventos.erro(ERROS[erro]);
        }
      } else this.falhas = 0;
      const pedido = modo === 'nome' ? extrairChamado(final) : final;
      if (pedido) return this.eventos.pedido(pedido);
      if (pedido === '' && modo === 'nome') return this.#comecar('pedido'); // Disse só o nome.
      if (modo === 'pedido') this.eventos.parcial('');
      this.repetir = setTimeout(() => this.esperarNome(), 300 + this.falhas * 2000);
    };
    try {
      r.start();
      this.#mudar(modo);
    } catch (falha) {
      this.atual = null;
      this.eventos.erro(falha.message);
    }
  }
}

const PREFERIDAS = [/francisca/i, /thalita/i, /google.*portugu/i, /maria/i];

export function escolherVoz(vozes) {
  const brasileiras = vozes.filter((voz) => /^pt[-_]BR/i.test(voz.lang));
  for (const nome of PREFERIDAS) {
    const voz = brasileiras.find((v) => nome.test(v.name));
    if (voz) return voz;
  }
  return brasileiras[0] ?? null;
}

/** Fala frase por frase, enquanto a resposta ainda está chegando. */
export class Voz {
  constructor({ mudou, frase, muda }) {
    Object.assign(this, { mudou, frase, muda, ativa: true, fila: 0 });
    this.cortador = new CortadorDeFrases();
  }

  get falando() {
    return this.fila > 0;
  }

  receber(pedaco) {
    if (this.ativa) for (const frase of this.cortador.receber(pedaco)) this.dizer(frase);
  }

  terminar() {
    if (this.ativa) for (const frase of this.cortador.terminar()) this.dizer(frase);
  }

  dizer(texto) {
    if (!this.ativa || !window.speechSynthesis) return;
    const fala = new SpeechSynthesisUtterance(texto);
    fala.lang = 'pt-BR';
    fala.voice = escolherVoz(speechSynthesis.getVoices());
    fala.rate = 1.08;
    const lote = this.lote;
    let terminou = false;
    fala.onstart = () => {
      if (lote !== this.lote) return;
      clearTimeout(this.vigia);
      this.funcionou = true;
      this.frase(texto);
    };
    fala.onend = fala.onerror = (evento) => {
      if (terminou || lote !== this.lote) return;
      terminou = true;
      clearTimeout(this.vigia);
      if (evento?.type === 'error') this.muda(evento.error);
      this.fila--;
      if (!this.fila) this.mudou();
    };
    this.fila++;
    if (this.fila === 1) this.mudou();
    // Sem som em 8 segundos, o navegador não está falando.
    if (this.fila === 1) this.vigia = setTimeout(() => (this.calar(), this.muda('sem-som')), 8000);
    speechSynthesis.speak(fala);
  }

  calar() {
    clearTimeout(this.vigia);
    this.lote = {}; // As falas antigas deixam de contar.
    this.cortador = new CortadorDeFrases();
    const falava = this.falando;
    this.fila = 0;
    window.speechSynthesis?.cancel();
    if (falava) this.mudou();
  }
}
