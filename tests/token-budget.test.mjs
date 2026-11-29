// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TOKEN_BUDGET_DEFAULTS,
  TokenBudget,
  budgetSettings,
  costUsd,
} from '../apps/desktop/token-budget/index.mjs';

const HOUR = 3600000;
const prices = { schemaVersion: 1, source: 'x', checkedAt: '2026-11-29', models: {} };
const text = (chars) => ({ messages: [{ role: 'user', content: 'x'.repeat(chars) }] });
// With 3.5 characters per token, +10% and the default 800 output tokens:
const TOTAL_36800 = text(114545);
const TOTAL_60000 = text(188363);
const TOTAL_30000 = text(92909);

function fixture({ confirm = async () => true, now = () => new Date(2026, 10, 29, 13).getTime() } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'capri-budget-'));
  const notices = [];
  const calls = [];
  const budget = new TokenBudget({
    root,
    prices,
    now,
    notify: (notice) => notices.push(notice),
    confirm: (card, options) => {
      calls.push(card);
      return confirm(card, options);
    },
  });
  return { root, budget, notices, calls };
}
const fill = (budget, tokens) =>
  budget.record({
    origin: 'chat',
    model: 'm',
    estimate: { input: tokens, output: 0, total: tokens, chars: 0 },
    usage: null,
    outputChars: 0,
  });

test('defaults match the approved design', () => {
  assert.deepEqual(TOKEN_BUDGET_DEFAULTS, {
    sessionTokens: 300000,
    sessionHours: 5,
    weeklyTokens: 2000000,
    weekResetDay: 1,
    weekResetHour: 0,
    confirmAboveTokens: 50000,
    alerts: [50, 80, 95],
  });
});

test('a small request inside every budget is sent without a card', async () => {
  const { budget, calls } = fixture();
  const result = await budget.gate({ input: TOTAL_36800, origin: 'chat', model: 'm' });
  assert.equal(result.allowed, true);
  assert.equal(result.estimate.total, 36800);
  assert.equal(calls.length, 0);
});

test('a request above the per-request limit shows its share of the session and the week', async () => {
  const { budget, calls } = fixture();
  const result = await budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm' });
  assert.equal(result.allowed, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].tokens, 60000);
  assert.deepEqual(calls[0].session, { from: 0, to: 20, delta: 20 });
  assert.deepEqual(calls[0].week, { from: 0, to: 3, delta: 3 });
  assert.equal(calls[0].origin, 'chat');
});

test('a request that would exceed the session budget asks even below the per-request limit', async () => {
  const { budget, calls } = fixture();
  fill(budget, 290000);
  await budget.gate({ input: TOTAL_30000, origin: 'chat', model: 'm' });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].session, { from: 97, to: 107, delta: 10 });
});

test('a declined card blocks the request and records nothing', async () => {
  const { budget } = fixture({ confirm: async () => false });
  const result = await budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm' });
  assert.equal(result.allowed, false);
  assert.equal(budget.snapshot().session.total, 0);
});

test('simultaneous large requests get one card at a time', async () => {
  const pending = [];
  const { budget, calls } = fixture({ confirm: () => new Promise((resolve) => pending.push(resolve)) });
  const first = budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm' });
  const second = budget.gate({ input: TOTAL_60000, origin: 'auxiliary', model: 'm' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 1);
  pending[0](true);
  assert.equal((await first).allowed, true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 2);
  pending[1](false);
  assert.equal((await second).allowed, false);
});

test('a request cancelled while waiting for its card is dropped without asking', async () => {
  const pending = [];
  const { budget, calls } = fixture({ confirm: () => new Promise((resolve) => pending.push(resolve)) });
  const first = budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm' });
  const controller = new AbortController();
  const second = budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm', signal: controller.signal });
  await new Promise((resolve) => setImmediate(resolve));
  controller.abort();
  pending[0](true);
  await first;
  assert.equal((await second).allowed, false);
  assert.equal(calls.length, 1);
});

test('crossing several thresholds notifies once with the highest and rearms in a new window', () => {
  let now = new Date(2026, 10, 29, 13).getTime();
  const { budget, notices } = fixture({ now: () => now });
  fill(budget, 135000);
  assert.equal(notices.length, 0);
  fill(budget, 111000);
  assert.deepEqual(notices, [{ window: 'session', threshold: 80, used: 246000, budget: 300000 }]);
  fill(budget, 3000);
  assert.equal(notices.length, 1);
  now += 5 * HOUR;
  fill(budget, 246000);
  assert.equal(notices.length, 2);
  assert.equal(notices[1].threshold, 80);
});

test('missing provider usage records the estimate and streamed text as estimated', () => {
  const { budget } = fixture();
  budget.record({
    origin: 'chat',
    model: 'm',
    estimate: { input: 1000, output: 800, total: 1800, chars: 3182 },
    usage: null,
    outputChars: 35,
  });
  const { session } = budget.snapshot();
  assert.equal(session.input, 1000);
  assert.equal(session.output, 10);
  assert.equal(session.estimated, 1);
});

test('real usage is recorded as reported and calibrates later estimates', async () => {
  const { budget, root } = fixture();
  budget.record({
    origin: 'chat',
    model: 'm',
    estimate: { input: 1100, output: 800, total: 1900, chars: 3500 },
    usage: { input: 875, output: 120 },
    outputChars: 0,
  });
  assert.equal(budget.snapshot().session.total, 995);
  const saved = JSON.parse(readFileSync(path.join(root, 'data/desktop/token-usage.json'), 'utf8'));
  assert.ok(Math.abs(saved.calibration.charsPerToken - 3.6) < 1e-9);
  assert.deepEqual(saved.calibration.recentOutputs, { chat: [120] });
  const { estimate } = await budget.gate({ input: text(3600), origin: 'chat', model: 'm' });
  assert.equal(estimate.output, 120);
});

test('costs use the price table, including the long-prompt tier, and unknown models cost null', () => {
  const table = {
    models: {
      a: { input: 3, output: 15 },
      b: { input: 0.1, output: 0.5, longContext: { aboveInputTokens: 100000, input: 0.5, output: 2.5 } },
    },
  };
  assert.equal(costUsd(table, 'a', 1e6, 1e6), 18);
  assert.equal(costUsd(table, 'b', 100000, 0), 0.01);
  assert.equal(costUsd(table, 'b', 200000, 0), 0.1);
  assert.equal(costUsd(table, 'missing', 1, 1), null);
});

test('invalid settings are rejected and valid ones persist', () => {
  for (const change of [
    { sessionHours: 0 },
    { sessionHours: 25 },
    { weekResetDay: 7 },
    { weekResetHour: 24 },
    { sessionTokens: 0 },
    { weeklyTokens: 1.5 },
    { confirmAboveTokens: -1 },
    { alerts: [] },
    { alerts: [80, 50] },
    { alerts: [50, 80, 95, 99] },
    { alerts: [0] },
  ])
    assert.throws(() => budgetSettings({ ...TOKEN_BUDGET_DEFAULTS, ...change }), /Invalid token budget settings/);
  const { budget, root } = fixture();
  const snapshot = budget.save({ ...TOKEN_BUDGET_DEFAULTS, sessionTokens: 500000 });
  assert.equal(snapshot.settings.sessionTokens, 500000);
  const reopened = new TokenBudget({ root, prices, notify() {}, confirm: async () => true });
  assert.equal(reopened.settings().sessionTokens, 500000);
});

test('a failing confirmation is reported and the request is refused', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'capri-budget-'));
  const errors = [];
  const budget = new TokenBudget({
    root,
    prices,
    notify() {},
    onError: (error) => errors.push(error.message),
    confirm: async () => {
      throw new Error('card unavailable');
    },
  });
  const result = await budget.gate({ input: TOTAL_60000, origin: 'chat', model: 'm' });
  assert.equal(result.allowed, false);
  assert.deepEqual(errors, ['card unavailable']);
});
