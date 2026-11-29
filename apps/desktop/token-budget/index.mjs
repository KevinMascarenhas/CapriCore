// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../../../packages/runtime/src/atomic-json.mjs';
import { DEFAULT_CHARS_PER_TOKEN, calibrate, estimateRequest } from './estimate.mjs';
import { TokenLedger } from './ledger.mjs';

export const TOKEN_BUDGET_DEFAULTS = Object.freeze({
  sessionTokens: 300000,
  sessionHours: 5,
  weeklyTokens: 2000000,
  weekResetDay: 1,
  weekResetHour: 0,
  confirmAboveTokens: 50000,
  alerts: Object.freeze([50, 80, 95]),
});
const RECENT_OUTPUTS = 20;
const invalid = () => new Error('Invalid token budget settings.');
const integerIn = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

export function budgetSettings(value) {
  const next = {};
  for (const key of ['sessionTokens', 'weeklyTokens', 'confirmAboveTokens'])
    if (integerIn(value?.[key], 1, Number.MAX_SAFE_INTEGER)) next[key] = value[key];
    else throw invalid();
  if (!integerIn(value.sessionHours, 1, 24)) throw invalid();
  if (!integerIn(value.weekResetDay, 0, 6)) throw invalid();
  if (!integerIn(value.weekResetHour, 0, 23)) throw invalid();
  const alerts = value.alerts;
  if (
    !Array.isArray(alerts) ||
    alerts.length < 1 ||
    alerts.length > 3 ||
    alerts.some((alert, index) => !integerIn(alert, 1, 100) || (index && alert <= alerts[index - 1]))
  )
    throw invalid();
  return {
    ...next,
    sessionHours: value.sessionHours,
    weekResetDay: value.weekResetDay,
    weekResetHour: value.weekResetHour,
    alerts: [...alerts],
  };
}

export function readTokenPrices(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    if (value?.schemaVersion === 1 && value.models && typeof value.models === 'object') return value;
  } catch {
    // A missing or damaged price table only hides costs; token counts still work.
  }
  return { schemaVersion: 1, source: '', checkedAt: '', models: {} };
}

export function costUsd(prices, model, input, output) {
  const price = Object.hasOwn(prices?.models ?? {}, model) ? prices.models[model] : null;
  if (!price) return null;
  const rate = price.longContext && input > price.longContext.aboveInputTokens ? price.longContext : price;
  return (input * rate.input + output * rate.output) / 1e6;
}

const percent = (tokens, budget) => Math.round((tokens / budget) * 100);

export class TokenBudget {
  constructor({
    root,
    prices,
    confirm,
    notify,
    onChange = () => {},
    onError = (error) => console.error('Token budget confirmation failed:', error.message),
    now = Date.now,
  }) {
    Object.assign(this, { prices, confirm, notify, onChange, onError });
    this.settingsFile = path.join(root, 'data/desktop/token-budget.json');
    this.ledger = new TokenLedger({ file: path.join(root, 'data/desktop/token-usage.json'), now });
    this.ledger.load();
    this.queue = Promise.resolve();
    try {
      this.current = budgetSettings(JSON.parse(readFileSync(this.settingsFile, 'utf8')));
    } catch {
      this.current = budgetSettings(TOKEN_BUDGET_DEFAULTS);
    }
  }
  settings() {
    return structuredClone(this.current);
  }
  save(value) {
    const next = budgetSettings(value);
    writeJsonAtomic(this.settingsFile, next);
    this.current = next;
    const snapshot = this.snapshot();
    this.onChange(snapshot);
    return snapshot;
  }
  snapshot() {
    const { session, week } = this.ledger.totals(this.current);
    return {
      settings: this.settings(),
      session: { ...session, percent: percent(session.total, this.current.sessionTokens) },
      week: { ...week, percent: percent(week.total, this.current.weeklyTokens) },
      prices: structuredClone(this.prices),
      pricesKnown: Object.keys(this.prices?.models ?? {}).length > 0,
    };
  }
  estimate(input, origin) {
    const calibration = this.ledger.calibration();
    return estimateRequest(input, {
      charsPerToken: calibration.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN,
      recentOutputs: calibration.recentOutputs[origin] ?? [],
    });
  }
  async gate({ input, origin, model, signal }) {
    const estimate = this.estimate(input, origin);
    const { session, week } = this.ledger.totals(this.current);
    const settings = this.current;
    const large =
      estimate.total > settings.confirmAboveTokens ||
      session.total + estimate.total > settings.sessionTokens ||
      week.total + estimate.total > settings.weeklyTokens;
    if (!large) return { estimate, allowed: true };
    const share = (used, budget) => ({
      from: percent(used, budget),
      to: percent(used + estimate.total, budget),
      delta: percent(estimate.total, budget),
    });
    // Confirmations show one card at a time; queue here so concurrent agents are asked in turn.
    const turn = this.queue.then(async () => {
      if (signal?.aborted) return false;
      const now = this.ledger.totals(this.current);
      return (
        (await this.confirm(
          {
            origin,
            model,
            tokens: estimate.total,
            costUsd: costUsd(this.prices, model, estimate.input, estimate.output),
            session: share(now.session.total, settings.sessionTokens),
            week: share(now.week.total, settings.weeklyTokens),
          },
          { signal },
        )) === true && !signal?.aborted
      );
    });
    this.queue = turn.catch(() => false);
    const allowed = await turn.catch((error) => {
      this.onError(error);
      return false;
    });
    return { estimate, allowed };
  }
  record({ origin, model, estimate, usage, outputChars = 0 }) {
    const calibration = this.ledger.calibration();
    const charsPerToken = calibration.charsPerToken ?? DEFAULT_CHARS_PER_TOKEN;
    let input = estimate.input,
      output = Math.ceil(outputChars / charsPerToken),
      estimated = true;
    if (usage) {
      ({ input, output } = usage);
      estimated = false;
      const outputs = [...(calibration.recentOutputs[origin] ?? []), output].slice(-RECENT_OUTPUTS);
      this.ledger.setCalibration({
        charsPerToken: calibrate(charsPerToken, estimate.chars, input),
        recentOutputs: { ...calibration.recentOutputs, [origin]: outputs },
      });
    }
    const totals = this.ledger.add(
      { origin, model, input, output, estimated, costUsd: costUsd(this.prices, model, input, output) },
      this.current,
    );
    for (const [window, budget] of [
      ['session', this.current.sessionTokens],
      ['week', this.current.weeklyTokens],
    ]) {
      const used = totals[window].total;
      const crossed = this.current.alerts.filter(
        (threshold) => (used / budget) * 100 >= threshold && !totals[window].alerted.includes(threshold),
      );
      if (!crossed.length) continue;
      for (const threshold of crossed) this.ledger.markAlerted(window, threshold);
      this.notify({ window, threshold: Math.max(...crossed), used, budget });
    }
    this.onChange(this.snapshot());
  }
}
