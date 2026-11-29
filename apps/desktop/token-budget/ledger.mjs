// SPDX-License-Identifier: GPL-3.0-only
import { readFileSync } from 'node:fs';
import { writeJsonAtomic } from '../../../packages/runtime/src/atomic-json.mjs';

/** Usage counters only. Never store message content, prompts or provider replies. */
const HOUR = 3600000;
const DEFAULT_CALIBRATION = Object.freeze({ charsPerToken: 3.5, recentOutputs: {} });

/** One expiry rule for display and accounting: a stored window ends at its own resetsAt. */
export function sessionStart(previous, now, hours) {
  const startedAt = previous?.startedAt;
  const resetsAt = Number.isFinite(previous?.resetsAt) ? previous.resetsAt : startedAt + hours * HOUR;
  return Number.isFinite(startedAt) && now >= startedAt && now < resetsAt ? startedAt : now;
}

/** Start of the current week in local time; date arithmetic keeps DST days correct. */
export function weekStart(now, { day, hour }) {
  const date = new Date(now);
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour);
  start.setDate(start.getDate() - ((date.getDay() - day + 7) % 7));
  if (start.getTime() > now) start.setDate(start.getDate() - 7);
  return start.getTime();
}

function weekEnd(startedAt) {
  const end = new Date(startedAt);
  end.setDate(end.getDate() + 7);
  return end.getTime();
}

const emptyWindow = (startedAt, resetsAt) => ({
  startedAt,
  resetsAt,
  input: 0,
  output: 0,
  total: 0,
  costUsd: null,
  estimated: 0,
  alerted: [],
  byOrigin: {},
});

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);

function validWindow(value) {
  return (
    value &&
    typeof value === 'object' &&
    Number.isFinite(value.startedAt) &&
    Number.isFinite(value.resetsAt) &&
    ['input', 'output', 'total', 'estimated'].every((key) => Number.isSafeInteger(value[key])) &&
    (value.costUsd === null || Number.isFinite(value.costUsd)) &&
    Array.isArray(value.alerted) &&
    value.byOrigin &&
    typeof value.byOrigin === 'object'
  );
}

export class TokenLedger {
  constructor({ file, now = Date.now }) {
    Object.assign(this, { file, now });
    this.state = { schemaVersion: 1, calibration: structuredClone(DEFAULT_CALIBRATION), session: null, week: null };
  }
  load() {
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8'));
      if (saved?.schemaVersion !== 1) return;
      this.state = {
        schemaVersion: 1,
        calibration:
          Number.isFinite(saved.calibration?.charsPerToken) && saved.calibration.recentOutputs
            ? saved.calibration
            : structuredClone(DEFAULT_CALIBRATION),
        session: validWindow(saved.session) ? saved.session : null,
        week: validWindow(saved.week) ? saved.week : null,
      };
    } catch {
      // Missing or damaged usage counters start fresh; they never block chat.
    }
  }
  /** Active windows for display; an expired session is shown as empty until the next request. */
  totals(settings) {
    const now = this.now();
    const session =
      this.state.session && now < this.state.session.resetsAt
        ? this.state.session
        : emptyWindow(null, null);
    return { session: structuredClone(session), week: structuredClone(this.currentWeek(settings, now)) };
  }
  currentWeek(settings, now) {
    const startedAt = weekStart(now, { day: settings.weekResetDay, hour: settings.weekResetHour });
    const stored = this.state.week;
    if (stored?.startedAt === startedAt) return stored;
    if (stored && now >= stored.startedAt && now < stored.resetsAt) {
      // The owner changed the reset day or hour mid-week: keep the count under the new boundaries.
      Object.assign(stored, { startedAt, resetsAt: weekEnd(startedAt) });
      return stored;
    }
    this.state.week = emptyWindow(startedAt, weekEnd(startedAt));
    return this.state.week;
  }
  add({ origin, input, output, estimated, costUsd }, settings) {
    const now = this.now();
    const startedAt = sessionStart(this.state.session, now, settings.sessionHours);
    if (this.state.session?.startedAt !== startedAt)
      this.state.session = emptyWindow(startedAt, startedAt + settings.sessionHours * HOUR);
    const tokens = count(input) + count(output);
    for (const window of [this.state.session, this.currentWeek(settings, now)]) {
      window.input += count(input);
      window.output += count(output);
      window.total += tokens;
      if (Number.isFinite(costUsd)) window.costUsd = (window.costUsd ?? 0) + costUsd;
      if (estimated) window.estimated++;
      window.byOrigin[origin] = (window.byOrigin[origin] ?? 0) + tokens;
    }
    this.save();
    return this.totals(settings);
  }
  markAlerted(window, threshold) {
    const target = this.state[window];
    if (!target || target.alerted.includes(threshold)) return;
    target.alerted.push(threshold);
    this.save();
  }
  calibration() {
    return structuredClone(this.state.calibration);
  }
  setCalibration(value) {
    this.state.calibration = structuredClone(value);
    this.save();
  }
  save() {
    writeJsonAtomic(this.file, this.state);
  }
}
