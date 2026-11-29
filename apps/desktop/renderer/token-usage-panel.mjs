// SPDX-License-Identifier: GPL-3.0-only
import { formatTokens, usageRows } from './token-format.mjs';

const TEXT = {
  pt: {
    title: 'Uso de tokens',
    help: 'Conta os tokens enviados por uma conexão de API. Modelos locais não entram. Os orçamentos são limites seus; a API não tem cota semanal.',
    unavailable: 'O uso de tokens não está disponível neste modo.',
    budgets: 'Orçamentos e avisos',
    sessionTokens: 'Orçamento da sessão (tokens)',
    sessionHours: 'Duração da sessão (horas)',
    weeklyTokens: 'Orçamento semanal (tokens)',
    weekResetHour: 'Hora do reinício semanal',
    confirmAboveTokens: 'Confirmar pedidos acima de (tokens)',
    weekResetDay: 'Dia do reinício semanal',
    alerts: 'Avisos em (%)',
    save: 'Salvar orçamentos',
    prices: 'Preços',
    noPrices: 'Sem tabela de preços. O custo fica oculto; a contagem de tokens continua.',
    invalid: 'Confira os valores. Os avisos precisam ser até três percentuais crescentes.',
    estimated: 'estimados',
    days: ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'],
    origins: { chat: 'Conversa', auxiliary: 'Planejadores' },
  },
  en: {
    title: 'Token usage',
    help: 'Counts the tokens sent through an API connection. Local models are not counted. Budgets are your own limits; the API has no weekly quota.',
    unavailable: 'Token usage is unavailable in this mode.',
    budgets: 'Budgets and alerts',
    sessionTokens: 'Session budget (tokens)',
    sessionHours: 'Session length (hours)',
    weeklyTokens: 'Weekly budget (tokens)',
    weekResetHour: 'Weekly reset hour',
    confirmAboveTokens: 'Ask before requests above (tokens)',
    weekResetDay: 'Weekly reset day',
    alerts: 'Alerts at (%)',
    save: 'Save budgets',
    prices: 'Prices',
    noPrices: 'No price table. Costs are hidden; token counts still work.',
    invalid: 'Check the values. Alerts must be up to three increasing percentages.',
    estimated: 'estimated',
    days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    origins: { chat: 'Conversation', auxiliary: 'Planners' },
  },
};
const FIELDS = [
  ['sessionTokens', 1, null],
  ['sessionHours', 1, 24],
  ['weeklyTokens', 1, null],
  ['weekResetHour', 0, 23],
  ['confirmAboveTokens', 1, null],
];

export class TokenUsagePanel {
  constructor({ api, ui, onError = () => {} }) {
    Object.assign(this, { api, ui, onError });
    this.snapshot = null;
    this.panel = document.createElement('section');
    this.panel.id = 'token-usage-panel';
    this.panel.className = 'preferences-panel';
    this.panel.hidden = true;
    this.panel.dataset.panelCut = '12';
    this.panel.dataset.untranslated = '';
  }
  get locale() {
    return this.ui.language === 'en' ? 'en' : 'pt-BR';
  }
  get text() {
    return TEXT[this.locale === 'en' ? 'en' : 'pt'];
  }
  $(id) {
    return this.panel.querySelector('#' + id);
  }
  render() {
    const t = this.text;
    this.panel.innerHTML = `<h2></h2><div class="preferences-content">
      <p class="settings-help" id="token-usage-help"></p>
      <p class="settings-help" id="token-usage-unavailable" hidden></p>
      <div class="settings-card" id="token-usage-rows"></div>
      <form class="settings-card" id="token-budget-form">
        <h3 id="token-budget-title"></h3>
        <div id="token-budget-fields"></div>
        <label for="token-week-reset-day" id="token-week-reset-day-label"></label>
        <select id="token-week-reset-day"></select>
        <label for="token-alerts" id="token-alerts-label"></label>
        <input id="token-alerts" type="text" inputmode="numeric" placeholder="50, 80, 95">
        <button type="submit" id="token-budget-save"></button>
      </form>
      <details class="settings-card"><summary id="token-prices-title"></summary><div id="token-prices"></div></details>
    </div>`;
    this.panel.querySelector('h2').textContent = t.title;
    this.$('token-usage-help').textContent = t.help;
    this.$('token-usage-unavailable').textContent = t.unavailable;
    this.$('token-budget-title').textContent = t.budgets;
    this.$('token-week-reset-day-label').textContent = t.weekResetDay;
    this.$('token-alerts-label').textContent = t.alerts;
    this.$('token-budget-save').textContent = t.save;
    this.$('token-prices-title').textContent = t.prices;
    this.$('token-week-reset-day').replaceChildren(
      ...t.days.map((day, index) => new Option(day, String(index))),
    );
    const fields = this.$('token-budget-fields');
    for (const [key, min, max] of FIELDS) {
      const label = document.createElement('label');
      label.htmlFor = 'token-budget-' + key;
      label.textContent = t[key];
      const input = Object.assign(document.createElement('input'), {
        id: 'token-budget-' + key,
        type: 'number',
        step: '1',
        min: String(min),
        required: true,
      });
      if (max !== null) input.max = String(max);
      fields.append(label, input);
    }
    this.$('token-budget-form').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.save();
    });
  }
  async open() {
    this.render();
    try {
      this.show(await this.api.tokenUsageStatus(), { fillForm: true });
    } catch (error) {
      this.onError(error.message);
    }
  }
  show(snapshot, { fillForm = false } = {}) {
    if (!this.$('token-usage-rows')) this.render();
    const t = this.text;
    this.snapshot = snapshot;
    this.$('token-usage-unavailable').hidden = Boolean(snapshot);
    this.$('token-budget-form').hidden = !snapshot;
    if (!snapshot) return;
    this.$('token-usage-rows').replaceChildren(
      ...usageRows(snapshot, this.locale).map((row) => {
        const element = document.createElement('div');
        element.className = 'token-usage-row';
        const head = document.createElement('div');
        const label = document.createElement('strong');
        label.textContent = row.label;
        head.append(label, ' (' + row.resetText + ')');
        const bar = Object.assign(document.createElement('progress'), { max: 100, value: row.bar });
        const numbers = document.createElement('div');
        numbers.textContent = [
          row.percent + '%',
          row.used + ' / ' + row.budget,
          row.costText,
          row.estimated ? row.estimated + ' ' + t.estimated : '',
        ]
          .filter(Boolean)
          .join(' · ');
        const origins = document.createElement('div');
        origins.className = 'settings-help';
        origins.textContent = Object.entries(row.byOrigin)
          .map(([origin, tokens]) => (t.origins[origin] ?? origin) + ' ' + formatTokens(tokens, this.locale))
          .join(' · ');
        element.append(head, bar, numbers, origins);
        return element;
      }),
    );
    if (fillForm) {
      for (const [key] of FIELDS) this.$('token-budget-' + key).value = snapshot.settings[key];
      this.$('token-week-reset-day').value = String(snapshot.settings.weekResetDay);
      this.$('token-alerts').value = snapshot.settings.alerts.join(', ');
    }
    const prices = this.$('token-prices');
    const models = Object.entries(snapshot.prices?.models ?? {});
    prices.style.whiteSpace = 'pre-line';
    prices.textContent = models.length
      ? models.map(([model, price]) => `${model}: US$ ${price.input} / US$ ${price.output}`).join('\n') +
        `\n(US$ / 1M tokens · ${snapshot.prices.checkedAt})`
      : t.noPrices;
  }
  async save() {
    const value = Object.fromEntries(
      FIELDS.map(([key]) => [key, Number(this.$('token-budget-' + key).value)]),
    );
    value.weekResetDay = Number(this.$('token-week-reset-day').value);
    value.alerts = this.$('token-alerts')
      .value.split(/[,\s]+/u)
      .filter(Boolean)
      .map(Number);
    try {
      this.show(await this.api.saveTokenBudget(value), { fillForm: true });
    } catch {
      this.onError(this.text.invalid);
    }
  }
}
