// SPDX-License-Identifier: GPL-3.0-only
/** Shared token-usage wording for the main process and the settings page (pt-BR). */
const decimal = (value) => String(Math.round(value * 10) / 10).replace('.', ',');

export function formatTokens(tokens) {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1000000) return Math.round(tokens / 1000) + ' mil';
  return decimal(tokens / 1000000) + ' mi';
}

export function formatUsd(value) {
  if (!Number.isFinite(value)) return '';
  if (value < 0.005) return '<US$ 0,01';
  return '~US$ ' + value.toFixed(2).replace('.', ',');
}

const ORIGINS = { chat: 'Conversa', auxiliary: 'Planejador' };
const WINDOWS = { session: 'Sessão', week: 'Semana' };
const share = (label, { from, to, delta }) => `${label}: ${from}% → ${to}% (+${delta}%)`;

export function tokenCardDetail({ origin, model, tokens, costUsd, session, week }) {
  const cost = formatUsd(costUsd);
  return [
    [ORIGINS[origin] ?? origin, model, `~${formatTokens(tokens)} tokens`, cost]
      .filter(Boolean)
      .join(' · '),
    share(WINDOWS.session, session),
    share(WINDOWS.week, week),
  ].join('\n');
}

export function tokenNoticeBody({ window, threshold, used, budget }) {
  return `${WINDOWS[window]} em ${threshold}% do orçamento (${formatTokens(used)} de ${formatTokens(budget)}).`;
}
