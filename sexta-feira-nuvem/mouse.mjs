import { spawn } from 'node:child_process';
import path from 'node:path';
import { RAIZ } from './opencode.mjs';

/** Processo que move o mouse do Windows. Devolve { enviar(linha), fechar() }. */
export async function abrirMouse() {
  if (process.platform !== 'win32') throw new Error('O controle do mouse só funciona no Windows.');
  const powershell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );
  const processo = spawn(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.join(RAIZ, 'mouse.ps1'),
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  processo.stdin.on('error', () => {}); // Fechou no meio de um envio.
  await new Promise((resolve, reject) => {
    let erros = '';
    const limite = setTimeout(() => {
      processo.kill();
      reject(new Error('O controle do mouse não respondeu.'));
    }, 20000);
    processo.stderr.on('data', (d) => (erros = (erros + d).slice(-500)));
    processo.stdout.once('data', () => (clearTimeout(limite), resolve()));
    processo.once('error', (erro) => (clearTimeout(limite), reject(erro)));
    processo.once('exit', () => {
      clearTimeout(limite);
      reject(new Error('O controle do mouse não abriu. ' + erros.trim()));
    });
  });
  let aoConferir = () => {};
  let resto = '';
  processo.stdout.on('data', (dados) => {
    const linhas = (resto + dados).split('\n');
    resto = linhas.pop();
    for (const linha of linhas) if (linha.startsWith('pos ')) aoConferir(linha.trim());
  });
  return {
    get vivo() {
      return processo.exitCode === null && processo.signalCode === null;
    },
    enviar: (linha) => processo.stdin.write(linha + '\n'),
    conferido: (funcao) => (aoConferir = funcao),
    fechar: () => processo.stdin.end(), // O script solta o botão e termina.
  };
}

/**
 * Traduz as ações dos gestos em comandos do mouse, com as travas:
 * nada passa desligado ou bloqueado, e o botão nunca fica preso.
 */
export class ControleDoMouse {
  constructor({
    abrir = abrirMouse,
    bloqueado = () => false,
    espera = 1000,
    relatar = () => {},
  } = {}) {
    Object.assign(this, { abrir, bloqueado, espera, relatar });
    this.ligado = false;
    this.preso = false;
  }

  async ligar() {
    if (!this.mouse?.vivo) {
      this.abrindo ??= this.abrir().finally(() => (this.abrindo = null));
      this.mouse = await this.abrindo;
      this.mouse.conferido?.((linha) => this.#conferir(linha));
    }
    this.ligado = true;
  }

  desligar() {
    this.soltar();
    this.ligado = false;
  }

  soltar() {
    clearTimeout(this.vigia);
    if (this.preso && this.mouse?.vivo) this.mouse.enviar('u');
    this.preso = false;
  }

  /** Devolve false quando as ações foram recusadas. */
  executar(acoes) {
    if (this.bloqueado()) {
      this.soltar();
      return false;
    }
    if (!this.ligado || !this.mouse?.vivo) return false;
    for (const { tipo, x, y } of acoes) {
      if (tipo === 'mover' && Number.isFinite(x) && Number.isFinite(y)) {
        const ponto = (v) => Math.round(Math.min(1, Math.max(0, v)) * 65535);
        this.mouse.enviar(`m ${ponto(x)} ${ponto(y)}`);
        this.alvo = [ponto(x), ponto(y)];
        if (this.mouse.conferido && Date.now() - (this.conferencia ?? 0) > 2000) {
          this.conferencia = Date.now();
          this.mouse.enviar('?');
        }
      } else if (tipo === 'clicar') {
        this.mouse.enviar('d');
        this.mouse.enviar('u');
      } else if (tipo === 'baixar') {
        this.mouse.enviar('d');
        this.preso = true;
      } else if (tipo === 'soltar') this.soltar();
    }
    // Se o painel travar no meio de um arrasto, o botão é solto sozinho.
    clearTimeout(this.vigia);
    if (this.preso) this.vigia = setTimeout(() => this.soltar(), this.espera);
    return true;
  }

  /** O Windows pode ignorar o movimento, por exemplo sobre um programa de administrador. */
  #conferir(linha) {
    const [x, y] = linha.split(' ').slice(1).map(Number);
    const andou = Math.abs(x - this.alvo[0]) < 2000 && Math.abs(y - this.alvo[1]) < 2000;
    this.relatar({ andou, pedido: this.alvo, real: linha });
  }

  fechar() {
    this.desligar();
    this.mouse?.fechar();
  }
}
