// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { SseUsageTap, packetUsage } from '../apps/desktop/token-budget/usage.mjs';

const event = (value) => 'data: ' + JSON.stringify(value) + '\n\n';
const delta = (content) => event({ choices: [{ index: 0, delta: { content } }] });

test('JSON replies report OpenAI-style and Ollama-style usage', () => {
  assert.deepEqual(packetUsage({ usage: { prompt_tokens: 12, completion_tokens: 5 } }), {
    input: 12,
    output: 5,
  });
  assert.deepEqual(packetUsage({ prompt_eval_count: 7, eval_count: 3 }), { input: 7, output: 3 });
  assert.equal(packetUsage({ choices: [] }), null);
  assert.equal(packetUsage(null), null);
});

test('the stream tap keeps the final usage event even when it is split across chunks', () => {
  const tap = new SseUsageTap();
  const final = event({ choices: [], usage: { prompt_tokens: 40, completion_tokens: 9 } });
  tap.push(delta('Olá') + delta(', Sr'));
  tap.push(delta(' Stark') + final.slice(0, 25));
  tap.push(final.slice(25) + 'data: [DONE]\n\n');
  assert.deepEqual(tap.result(), { input: 40, output: 9 });
  assert.equal(tap.outputChars, 'Olá, Sr Stark'.length);
});

test('a stream without usage reports only the streamed text length', () => {
  const tap = new SseUsageTap();
  tap.push(delta('abc') + 'data: {not json}\n\n' + ': keep-alive\n\n' + delta('de'));
  tap.push('data: [DONE]\n\n');
  assert.equal(tap.result(), null);
  assert.equal(tap.outputChars, 5);
});

test('CRLF framed events are read too', () => {
  const tap = new SseUsageTap();
  tap.push('data: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } }) + '\r\n\r\n');
  assert.deepEqual(tap.result(), { input: 1, output: 2 });
});
