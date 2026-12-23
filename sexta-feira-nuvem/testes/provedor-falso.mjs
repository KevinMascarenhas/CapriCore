// Imita uma API de modelos para testar a orquestração sem internet, chave ou custo.
import http from 'node:http';
import { setTimeout as pausa } from 'node:timers/promises';

export async function provedorFalso(responder, { atraso = 0 } = {}) {
  const pedidos = [];
  const servidor = http.createServer(async (req, res) => {
    let corpo = '';
    for await (const pedaco of req) corpo += pedaco;
    const pedido = JSON.parse(corpo);
    const registro = { modelo: pedido.model, pedido, inicio: performance.now() };
    pedidos.push(registro);
    const { texto, chamadas, nunca, status } = responder(pedido, pedidos);
    if (nunca) return; // Conexão aberta, sem resposta.
    if (status)
      return res
        .writeHead(status, {
          'content-type': 'application/json',
          ...(status === 429 && { 'retry-after': '40000' }),
        })
        .end(
          JSON.stringify({
            error: { message: status === 429 ? 'Usage limit reached' : 'defeito' },
          }),
        );
    await pausa(atraso);
    registro.fim = performance.now();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const enviar = (delta, fim = null) =>
      res.write(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: pedido.model, choices: [{ index: 0, delta, finish_reason: fim }] })}\n\n`,
      );
    if (texto)
      for (const palavra of texto.split(/(?<= )/)) enviar({ role: 'assistant', content: palavra });
    chamadas?.forEach(([name, args], index) =>
      enviar({
        role: 'assistant',
        tool_calls: [
          {
            index,
            id: `call_${pedidos.length}_${index}`,
            type: 'function',
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      }),
    );
    enviar({}, chamadas ? 'tool_calls' : 'stop');
    res.write(
      `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: pedido.model, choices: [], usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } })}\n\n`,
    );
    res.end('data: [DONE]\n\n');
  });
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  const modelos = ['gerente', 'pesquisa', 'codigo', 'revisao'];
  return {
    pedidos,
    fechar: () => new Promise((ok) => (servidor.closeAllConnections(), servidor.close(ok))),
    extra: {
      provider: {
        ...Object.fromEntries(
          ['falso', 'outro'].map((nome) => [
            nome,
            {
              npm: '@ai-sdk/openai-compatible',
              name: 'Falso',
              options: {
                baseURL: `http://127.0.0.1:${servidor.address().port}/v1`,
                apiKey: 'teste',
              },
              models: Object.fromEntries(
                modelos.map((id) => [
                  id,
                  {
                    name: id,
                    tool_call: true,
                    limit: { context: 100000, output: 4000 },
                    cost: { input: 1, output: 10 },
                  },
                ]),
              ),
            },
          ]),
        ),
      },
    },
    perfil: {
      agentes: {
        'sexta-feira': ['falso/nao-existe', 'falso/gerente'],
        pesquisador: ['falso/pesquisa'],
        programador: ['falso/codigo'],
        revisor: ['falso/revisao'],
      },
    },
  };
}
