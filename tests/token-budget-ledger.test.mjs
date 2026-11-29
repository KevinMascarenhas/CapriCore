// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TokenLedger, sessionStart, weekStart } from '../apps/desktop/token-budget/ledger.mjs';

const HOUR = 3600000;
const settings = { sessionHours: 5, weekResetDay: 1, weekResetHour: 0 };
const fileIn = () => path.join(mkdtempSync(path.join(os.tmpdir(), 'capri-ledger-')), 'usage.json');

test('a session window starts on the first request after the previous one expires', () => {
  const now = 1_000 * HOUR;
  assert.equal(sessionStart(null, now, 5), now);
  assert.equal(sessionStart({ startedAt: now - 4 * HOUR }, now, 5), now - 4 * HOUR);
  assert.equal(sessionStart({ startedAt: now - 5 * HOUR }, now, 5), now);
});

test('the week starts on the configured local weekday and hour', () => {
  const sunday = new Date(2026, 10, 29, 13, 0).getTime();
  assert.equal(weekStart(sunday, { day: 1, hour: 0 }), new Date(2026, 10, 23, 0, 0).getTime());
  const monday = new Date(2026, 10, 30, 0, 0).getTime();
  assert.equal(weekStart(monday, { day: 1, hour: 0 }), monday);
  const mondayEarly = new Date(2026, 10, 30, 5, 0).getTime();
  assert.equal(weekStart(mondayEarly, { day: 1, hour: 6 }), new Date(2026, 10, 23, 6, 0).getTime());
});

test('adding usage accumulates tokens, cost and origin totals in both windows', () => {
  let now = new Date(2026, 10, 29, 13, 0).getTime();
  const ledger = new TokenLedger({ file: fileIn(), now: () => now });
  ledger.load();
  ledger.add({ origin: 'chat', model: 'm', input: 100, output: 20, estimated: false, costUsd: null }, settings);
  now += 1000;
  const { session, week } = ledger.add(
    { origin: 'auxiliary', model: 'm', input: 50, output: 5, estimated: true, costUsd: 0.25 },
    settings,
  );
  for (const window of [session, week]) {
    assert.equal(window.input, 150);
    assert.equal(window.output, 25);
    assert.equal(window.total, 175);
    assert.equal(window.costUsd, 0.25);
    assert.equal(window.estimated, 1);
    assert.deepEqual(window.byOrigin, { chat: 120, auxiliary: 55 });
  }
  assert.equal(session.startedAt, now - 1000);
  assert.equal(session.resetsAt, now - 1000 + 5 * HOUR);
  assert.equal(week.resetsAt, new Date(2026, 10, 30, 0, 0).getTime());
});

test('cost stays null while every entry has an unknown price', () => {
  const ledger = new TokenLedger({ file: fileIn(), now: () => 5 * HOUR });
  ledger.load();
  const { week } = ledger.add({ origin: 'chat', model: 'm', input: 1, output: 1, estimated: false, costUsd: null }, settings);
  assert.equal(week.costUsd, null);
});

test('windows that expired while the app was closed come back empty and rearmed', () => {
  const file = fileIn();
  let now = new Date(2026, 10, 29, 13, 0).getTime();
  const first = new TokenLedger({ file, now: () => now });
  first.load();
  first.add({ origin: 'chat', model: 'm', input: 10, output: 10, estimated: false, costUsd: null }, settings);
  first.markAlerted('session', 50);
  first.markAlerted('week', 50);
  now = new Date(2026, 10, 30, 1, 0).getTime();
  const reopened = new TokenLedger({ file, now: () => now });
  reopened.load();
  const { session, week } = reopened.totals(settings);
  for (const window of [session, week]) {
    assert.equal(window.total, 0);
    assert.deepEqual(window.alerted, []);
  }
  assert.equal(session.startedAt, null);
  assert.equal(week.startedAt, new Date(2026, 10, 30, 0, 0).getTime());
});

test('a corrupted usage file starts fresh and is rewritten as valid JSON', () => {
  const file = fileIn();
  writeFileSync(file, '{{lixo');
  const ledger = new TokenLedger({ file, now: () => 10 * HOUR });
  assert.doesNotThrow(() => ledger.load());
  assert.equal(ledger.totals(settings).week.total, 0);
  ledger.add({ origin: 'chat', model: 'm', input: 3, output: 4, estimated: false, costUsd: null }, settings);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).week.total, 7);
});

test('the usage file holds only counts, windows and calibration', () => {
  const file = fileIn();
  const ledger = new TokenLedger({ file, now: () => 10 * HOUR });
  ledger.load();
  ledger.add({ origin: 'chat', model: 'secret-model', input: 3, output: 4, estimated: false, costUsd: null }, settings);
  ledger.setCalibration({ charsPerToken: 3.6, recentOutputs: { chat: [4] } });
  const saved = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(saved).sort(), ['calibration', 'schemaVersion', 'session', 'week']);
  const windowKeys = ['alerted', 'byOrigin', 'costUsd', 'estimated', 'input', 'output', 'resetsAt', 'startedAt', 'total'];
  assert.deepEqual(Object.keys(saved.session).sort(), windowKeys);
  assert.deepEqual(Object.keys(saved.week).sort(), windowKeys);
  assert.deepEqual(ledger.calibration(), { charsPerToken: 3.6, recentOutputs: { chat: [4] } });
});

test('lengthening the session mid-way keeps the active window visible and counted', () => {
  const start = new Date(2026, 10, 29, 9, 0).getTime();
  let now = start;
  const ledger = new TokenLedger({ file: fileIn(), now: () => now });
  ledger.load();
  ledger.add({ origin: 'chat', model: 'm', input: 100000, output: 0, estimated: false, costUsd: null }, settings);
  const longer = { ...settings, sessionHours: 24 };
  now = start + 6 * HOUR;
  ledger.add({ origin: 'chat', model: 'm', input: 200000, output: 0, estimated: false, costUsd: null }, longer);
  const { session } = ledger.totals(longer);
  assert.equal(session.total, 200000);
  assert.equal(session.startedAt, start + 6 * HOUR);
});

test('changing the weekly reset day keeps the current week count', () => {
  let now = new Date(2026, 10, 27, 12, 0).getTime();
  const ledger = new TokenLedger({ file: fileIn(), now: () => now });
  ledger.load();
  ledger.add({ origin: 'chat', model: 'm', input: 500000, output: 0, estimated: false, costUsd: null }, settings);
  const sunday = { ...settings, weekResetDay: 0 };
  assert.equal(ledger.totals(sunday).week.total, 500000);
  assert.equal(ledger.totals(settings).week.total, 500000);
  now = new Date(2026, 10, 30, 1, 0).getTime();
  assert.equal(ledger.totals(settings).week.total, 0);
});
