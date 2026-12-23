// Webcam -> pontos da mão. A imagem é analisada nesta janela e não é gravada nem enviada.
import { ControleDeMao } from './gestos.mjs';

const INTERVALO = 66; // Cerca de 15 quadros por segundo.
const LIGACOES = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

export class Maos {
  /** `acoes(lista)` recebe o que os gestos pedem; `quadro(info)` atualiza a tela. */
  constructor({ video, pontos, acoes, quadro, baixarModelo }) {
    Object.assign(this, { video, tela: pontos, acoes, quadro, baixarModelo });
    this.controle = new ControleDeMao();
  }

  get ligada() {
    return Boolean(this.camera);
  }

  async ligar() {
    const pedido = (this.pedido = {});
    const cancelado = () => pedido !== this.pedido;
    if (!this.detector) {
      const [{ HandLandmarker }, modelo] = await Promise.all([
        import('/visao/vision_bundle.mjs'),
        this.baixarModelo(),
      ]);
      const arquivos = {
        wasmLoaderPath: '/visao/wasm/vision_wasm_internal.js',
        wasmBinaryPath: '/visao/wasm/vision_wasm_internal.wasm',
      };
      const criar = (delegate) =>
        HandLandmarker.createFromOptions(arquivos, {
          baseOptions: { modelAssetBuffer: modelo.slice(), delegate },
          runningMode: 'VIDEO',
          numHands: 1,
        });
      this.lado = 'GPU';
      this.detector = await criar('GPU').catch(() => ((this.lado = 'CPU'), criar('CPU')));
    }
    if (cancelado()) return false;
    const camera = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, frameRate: { ideal: 30 } },
    });
    if (cancelado()) {
      camera.getTracks().forEach((faixa) => faixa.stop());
      return false;
    }
    this.camera = camera;
    camera.getVideoTracks()[0].onended = () => {
      this.desligar();
      this.quadro({ encerrou: true });
    };
    this.video.srcObject = camera;
    await this.video.play();
    this.#rodar();
    return true;
  }

  desligar() {
    this.pedido = null;
    clearTimeout(this.proximo);
    this.camera?.getTracks().forEach((faixa) => faixa.stop());
    this.camera = null;
    this.video.srcObject = null;
    const acoes = this.controle.desligar();
    this.controle = new ControleDeMao();
    if (acoes.length) this.acoes(acoes);
  }

  #rodar() {
    if (!this.camera) return;
    const inicio = performance.now();
    const { videoWidth: largura, videoHeight: altura, currentTime } = this.video;
    if (largura && currentTime !== this.ultimo) {
      this.ultimo = currentTime;
      const mao = this.detector.detectForVideo(this.video, inicio).landmarks[0] ?? null;
      const acoes = this.controle.quadro(mao, inicio, largura / altura);
      this.#desenhar(mao, largura, altura);
      if (acoes.length) this.acoes(acoes);
      this.quadro({
        gesto: mao ? this.controle.gesto : 'sem-mao',
        controlando: this.controle.ligado,
        progresso: this.controle.progresso(inicio),
        ms: performance.now() - inicio,
        lado: this.lado,
      });
    }
    this.proximo = setTimeout(
      () => this.#rodar(),
      Math.max(10, INTERVALO - (performance.now() - inicio)),
    );
  }

  #desenhar(mao, largura, altura) {
    const { tela } = this;
    if (tela.width !== largura) Object.assign(tela, { width: largura, height: altura });
    const c = tela.getContext('2d');
    c.clearRect(0, 0, largura, altura);
    if (!mao) return;
    c.strokeStyle = c.fillStyle = this.controle.ligado ? '#39d5ff' : '#8fa9b8';
    c.lineWidth = 5;
    c.beginPath();
    for (const [a, b] of LIGACOES) {
      c.moveTo(mao[a].x * largura, mao[a].y * altura);
      c.lineTo(mao[b].x * largura, mao[b].y * altura);
    }
    c.stroke();
    for (const { x, y } of mao) c.fillRect(x * largura - 5, y * altura - 5, 10, 10);
  }
}
