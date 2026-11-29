// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InferenceApi, providerRejectionMessage } from '../apps/desktop/inference-api.mjs';

const key = 'sk-test-secret-1234567890';
const storage = {
  available: async () => true,
  encrypt: async (s) => Buffer.from(s).reverse(),
  decrypt: async (b) => Buffer.from(b).reverse().toString(),
};
const provider = {
  enabled: true,
  baseUrl: 'https://provider.example/v1',
  model: 'vendor/model',
  vision: true,
  contextTokens: 32768,
};
const estimate = { input: 10, output: 5, total: 15, chars: 35 };
const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n';
const reply = (usage) =>
  event({ id: '1', object: 'chat.completion.chunk', model: 'vendor/model', choices: [{ index: 0, delta: { role: 'assistant', content: 'Olá' } }] }) +
  event({ id: '1', object: 'chat.completion.chunk', model: 'vendor/model', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
  (usage ? event({ id: '1', object: 'chat.completion.chunk', model: 'vendor/model', choices: [], usage }) : '') +
  'data: [DONE]\n\n';
const sse = (text) => new Response(text, { headers: { 'content-type': 'text/event-stream' } });

function fakeBudget({ allowed = true } = {}) {
  const gates = [],
    records = [];
  return {
    gates,
    records,
    gate: async (value) => {
      gates.push(value);
      return { estimate, allowed };
    },
    record: (value) => records.push(value),
  };
}

async function fixture(t, fetchImpl, budget, settings = provider) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'capri-budget-api-'));
  const profiles = new InferenceApi({ root, storage, fetchImpl });
  await profiles.selectProfile(await profiles.saveProfile({ settings, key }));
  const api = new InferenceApi({ root, storage, fetchImpl, budget });
  await api.start(0);
  t.after(() => api.close());
  return api;
}
const send = (api, endpoint, body, options = {}) =>
  api.localFetch(api.url + endpoint, { method: 'POST', body: JSON.stringify(body), ...options });
const chat = { messages: [{ role: 'user', content: 'Oi' }], stream: true };
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

test('streaming chat asks the provider for usage and records the reported numbers', async (t) => {
  const bodies = [];
  const budget = fakeBudget();
  const api = await fixture(
    t,
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return sse(reply({ prompt_tokens: 40, completion_tokens: 9 }));
    },
    budget,
  );
  const response = await send(api, '/v1/chat/completions', chat);
  const text = await response.text();
  await settle();
  assert.equal(bodies[0].stream_options, undefined);
  assert.equal(budget.gates[0].origin, 'chat');
  assert.equal(budget.gates[0].model, 'vendor/model');
  assert.equal(budget.records.length, 1);
  assert.deepEqual(budget.records[0].usage, { input: 40, output: 9 });
  assert.equal(budget.records[0].estimate, estimate);

  const plain = await fixture(t, async () => sse(reply({ prompt_tokens: 40, completion_tokens: 9 })));
  const expected = await (await send(plain, '/v1/chat/completions', chat)).text();
  assert.equal(text, expected);
});

test('a stream without usage is recorded with the streamed text length', async (t) => {
  const budget = fakeBudget();
  const api = await fixture(t, async () => sse(reply(null)), budget);
  await (await send(api, '/v1/chat/completions', chat)).text();
  await settle();
  assert.equal(budget.records.length, 1);
  assert.equal(budget.records[0].usage, null);
  assert.equal(budget.records[0].outputChars, 3);
});

test('a reply cancelled by the client is recorded exactly once', async (t) => {
  const budget = fakeBudget();
  const api = await fixture(
    t,
    async (_url, { signal }) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(reply(null).split('\n\n')[0] + '\n\n'));
            signal?.addEventListener('abort', () => controller.error(signal.reason));
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      ),
    budget,
  );
  const client = new AbortController();
  const response = await send(api, '/v1/chat/completions', chat, { signal: client.signal });
  const reader = response.body.getReader();
  await reader.read();
  client.abort();
  await reader.read().catch(() => {});
  await settle();
  assert.equal(budget.records.length, 1);
  assert.equal(budget.records[0].usage, null);
});

test('non-streaming replies record usage from the JSON body and planners are not given stream options', async (t) => {
  const bodies = [];
  const budget = fakeBudget();
  const api = await fixture(
    t,
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return Response.json({
        id: '1',
        object: 'chat.completion',
        model: 'vendor/model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 21, completion_tokens: 2, total_tokens: 23 },
      });
    },
    budget,
  );
  const response = await send(api, '/api/chat', { messages: [{ role: 'user', content: 'Oi' }], stream: false });
  assert.equal(response.status, 200);
  await response.text();
  await settle();
  assert.equal(bodies[0].stream_options, undefined);
  assert.equal(budget.gates[0].origin, 'auxiliary');
  assert.deepEqual(budget.records[0].usage, { input: 21, output: 2 });
});

test('a declined request never reaches the provider and is reported to chat', async (t) => {
  let called = 0;
  const budget = fakeBudget({ allowed: false });
  const api = await fixture(
    t,
    async () => {
      called++;
      return sse(reply(null));
    },
    budget,
  );
  const started = performance.now();
  const response = await send(api, '/v1/chat/completions', chat);
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('x-should-retry'), 'false');
  assert.deepEqual(await response.json(), {
    error: { code: 'CAPRI_API_BUDGET_DECLINED', message: 'Pedido cancelado pelo limite de tokens.' },
  });
  assert.equal(called, 0);
  assert.equal(budget.records.length, 0);
  assert.equal(api.chatProviderRejectionSince(started), 'budget');
  assert.equal(providerRejectionMessage('budget'), 'Pedido cancelado pelo limite de tokens.');
});

test('usage is requested in streams only from providers known to accept stream options', async (t) => {
  const bodies = [];
  const budget = fakeBudget();
  const api = await fixture(
    t,
    async (_url, options) => {
      bodies.push(JSON.parse(options.body));
      return sse(reply({ prompt_tokens: 4, completion_tokens: 1 }));
    },
    budget,
    { ...provider, baseUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-5-5' },
  );
  await (await send(api, '/v1/chat/completions', chat)).text();
  await settle();
  assert.deepEqual(bodies[0].stream_options, { include_usage: true });
  assert.deepEqual(budget.records[0].usage, { input: 4, output: 1 });
});

test('free local API servers are neither gated nor metered', async (t) => {
  const budget = fakeBudget({ allowed: false });
  const api = await fixture(
    t,
    async () => sse(reply({ prompt_tokens: 4, completion_tokens: 1 })),
    budget,
    { ...provider, baseUrl: 'http://127.0.0.1:1234/v1' },
  );
  const response = await send(api, '/v1/chat/completions', chat);
  // The loopback route has its own connection rules; here we only care that no budget refusal happens.
  assert.notEqual(response.status, 400);
  await response.text();
  await settle();
  assert.equal(budget.gates.length, 0);
  assert.equal(budget.records.length, 0);
});
