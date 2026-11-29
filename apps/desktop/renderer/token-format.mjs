// SPDX-License-Identifier: GPL-3.0-only
/** Shared token-usage wording for the main process and the settings page (pt-BR). */
const portuguese = (locale) => locale !== 'en';
const decimal = (value, locale) => {
  const text = String(Math.round(value * 10) / 10);
  return portuguese(locale) ? text.replace('.', ',') : text;
};

export function formatTokens(tokens, locale = 'pt-BR') {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1000000)
    return Math.round(tokens / 1000) + (portuguese(locale) ? ' mil' : 'K');
  return decimal(tokens / 1000000, locale) + (portuguese(locale) ? ' mi' : 'M');
}

export function formatUsd(value, locale = 'pt-BR') {
  if (!Number.isFinite(value)) return '';
  const pt = portuguese(locale);
  if (value < 0.005) return pt ? '<US$ 0,01' : '<US$0.01';
  return pt ? '~US$ ' + value.toFixed(2).replace('.', ',') : '~US$' + value.toFixed(2);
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

const ROW_TEXT = {
  pt: { session: 'Sessão', week: 'Semana', resets: 'reinicia ', idle: 'começa no próximo pedido' },
  en: { session: 'Session', week: 'Week', resets: 'resets ', idle: 'starts with the next request' },
};

/** Display rows for the Token usage page; percentages may exceed 100, bars may not. */
export function usageRows(snapshot, locale = 'pt-BR') {
  const text = ROW_TEXT[portuguese(locale) ? 'pt' : 'en'];
  const when = (time, weekday) =>
    new Intl.DateTimeFormat(portuguese(locale) ? 'pt-BR' : 'en', {
      ...(weekday ? { weekday: 'short' } : {}),
      hour: '2-digit',
      minute: '2-digit',
    }).format(time);
  return [
    ['session', snapshot.settings.sessionTokens],
    ['week', snapshot.settings.weeklyTokens],
  ].map(([id, budget]) => {
    const window = snapshot[id];
    return {
      id,
      label: text[id],
      percent: window.percent,
      bar: Math.min(100, Math.max(0, window.percent)),
      used: formatTokens(window.total, locale),
      budget: formatTokens(budget, locale),
      costText: formatUsd(window.costUsd, locale),
      estimated: window.estimated,
      byOrigin: window.byOrigin,
      resetText:
        window.resetsAt === null ? text.idle : text.resets + when(window.resetsAt, id === 'week'),
    };
  });
}
