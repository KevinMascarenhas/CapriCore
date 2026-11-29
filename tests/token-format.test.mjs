// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTokens,
  formatUsd,
  tokenCardDetail,
  tokenNoticeBody,
} from '../apps/desktop/renderer/token-format.mjs';

test('token counts read naturally in Portuguese', () => {
  assert.equal(formatTokens(850), '850');
  assert.equal(formatTokens(85000), '85 mil');
  assert.equal(formatTokens(240400), '240 mil');
  assert.equal(formatTokens(2000000), '2 mi');
  assert.equal(formatTokens(1500000), '1,5 mi');
});

test('costs show two decimals, a floor for tiny values and nothing when unknown', () => {
  assert.equal(formatUsd(0.3125), '~US$ 0,31');
  assert.equal(formatUsd(12.5), '~US$ 12,50');
  assert.equal(formatUsd(0.001), '<US$ 0,01');
  assert.equal(formatUsd(null), '');
});

test('the large-request card shows tokens, cost and the share of both windows', () => {
  const card = {
    origin: 'chat',
    model: 'claude-sonnet-5-5',
    tokens: 85000,
    costUsd: 0.3125,
    session: { from: 41, to: 69, delta: 28 },
    week: { from: 12, to: 16, delta: 4 },
  };
  assert.equal(
    tokenCardDetail(card),
    'Conversa · claude-sonnet-5-5 · ~85 mil tokens · ~US$ 0,31\n' +
      'Sessão: 41% → 69% (+28%)\n' +
      'Semana: 12% → 16% (+4%)',
  );
  assert.equal(
    tokenCardDetail({ ...card, origin: 'auxiliary', costUsd: null }).split('\n')[0],
    'Planejador · claude-sonnet-5-5 · ~85 mil tokens',
  );
});

test('threshold notices name the window and the amounts', () => {
  assert.equal(
    tokenNoticeBody({ window: 'session', threshold: 80, used: 240000, budget: 300000 }),
    'Sessão em 80% do orçamento (240 mil de 300 mil).',
  );
  assert.equal(
    tokenNoticeBody({ window: 'week', threshold: 95, used: 1900000, budget: 2000000 }),
    'Semana em 95% do orçamento (1,9 mi de 2 mi).',
  );
});
