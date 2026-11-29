// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { usageRows } from '../apps/desktop/renderer/token-format.mjs';

const window = (total, costUsd, resetsAt = new Date(2026, 10, 29, 16, 40).getTime()) => ({
  startedAt: resetsAt === null ? null : resetsAt - 5 * 3600000,
  resetsAt,
  input: total,
  output: 0,
  total,
  costUsd,
  estimated: 0,
  alerted: [],
  byOrigin: { chat: total },
});
const snapshot = {
  settings: { sessionTokens: 300000, weeklyTokens: 2000000 },
  session: { ...window(186000, 0.95), percent: 62 },
  week: { ...window(360000, null), percent: 18 },
};

test('usage rows carry the percentage, amounts and localized cost of each window', () => {
  const [session, week] = usageRows(snapshot, 'pt-BR');
  assert.equal(session.label, 'Sessão');
  assert.equal(session.percent, 62);
  assert.equal(session.used, '186 mil');
  assert.equal(session.budget, '300 mil');
  assert.equal(session.costText, '~US$ 0,95');
  assert.equal(week.label, 'Semana');
  assert.equal(week.percent, 18);
  assert.equal(week.costText, '');
  const [english] = usageRows(snapshot, 'en');
  assert.equal(english.label, 'Session');
  assert.equal(english.costText, '~US$0.95');
  assert.equal(english.used, '186K');
});

test('an idle session explains when it starts', () => {
  const idle = { ...snapshot, session: { ...window(0, null, null), percent: 0 } };
  assert.equal(usageRows(idle, 'pt-BR')[0].resetText, 'começa no próximo pedido');
  assert.equal(usageRows(idle, 'en')[0].resetText, 'starts with the next request');
  assert.match(usageRows(snapshot, 'pt-BR')[0].resetText, /^reinicia .*16:40/u);
});

test('bars never overflow past 100 percent', () => {
  const over = { ...snapshot, session: { ...window(450000, null), percent: 150 } };
  assert.equal(usageRows(over, 'pt-BR')[0].bar, 100);
  assert.equal(usageRows(over, 'pt-BR')[0].percent, 150);
});
