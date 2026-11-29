# Medidor e orçamento de tokens — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Contar tokens reais de todo pedido que sai pelo proxy de API, mostrar uso da sessão e da semana, avisar em 50/80/95% e pedir confirmação antes de pedidos grandes, mostrando os % que cada um consumiria.

**Architecture:** Módulos puros em `apps/desktop/token-budget/` (registro, estimativa, extração de uso, fachada `TokenBudget`) sem Electron. O proxy `InferenceApi` recebe um `budget` opcional e chama `gate()` antes de enviar e `record()` ao terminar. `main.mjs` liga confirmação, notificação e IPC; uma página nova em Configurações mostra o uso.

**Tech Stack:** Node 24 ESM, `node:test`, Electron 45 (main/preload/renderer já existentes), `writeJsonAtomic` do runtime.

**Spec:** `docs/superpowers/specs/2026-11-29-token-budget-design.md`

## Global Constraints

- Cabeçalho `// SPDX-License-Identifier: GPL-3.0-only` em todo arquivo novo `.mjs`.
- Nenhum conteúdo de mensagem é gravado no registro; só contagens, origem, modelo e horários.
- Chave e respostas do provedor nunca vão para o renderer.
- Sessão: janela de 5 h (ajustável 1–24 h) iniciada no primeiro pedido após a anterior expirar.
- Semana: reinicia no dia/hora configurados (padrão segunda 00:00, horário local).
- Padrões: orçamento da sessão 300000; semanal 2000000; confirmar acima de 50000 tokens por pedido; avisos em [50, 80, 95].
- Estimativa arredonda para cima; nunca subestima de propósito.
- Pedido segurado sempre gera cartão; recusado vira erro visível ("Pedido cancelado pelo limite de tokens.").
- Identificadores internos `capri` não mudam.
- Arquivos: registro em `data/desktop/token-usage.json`; ajustes em `data/desktop/token-budget.json`.

## Review Focus

1. Provedor não manda `usage` no streaming → registra a estimativa marcada `estimated: true` (Task 5).
2. Usuário cancela no meio da resposta → conta entrada estimada + saída recebida até ali (Task 5).
3. `token-usage.json` ausente ou corrompido → começa do zero sem derrubar o app (Task 1).
4. App fechado durante o reinício da semana/sessão → ao abrir, as janelas já aparecem zeradas (Task 1).
5. Dois pedidos grandes simultâneos (agentes) ou cartão sem resposta → um cartão por vez, nenhum pedido cancelado por "já havia cartão aberto"; sem resposta em 180 s → cancela (Task 4).

---

### Task 1: Registro e janelas (`ledger.mjs`)

**Files:**
- Create: `apps/desktop/token-budget/ledger.mjs`
- Test: `tests/token-budget-ledger.test.mjs`

**Interfaces:**
- Produces:
  - `sessionStart(previous: {startedAt:number}|null, now: number, hours: number) -> number`
  - `weekStart(now: number, { day: 0..6, hour: 0..23 }) -> number` (início da semana corrente em horário local; `day` no padrão JS, 1 = segunda)
  - `class TokenLedger { constructor({ file, now = Date.now }); load(); totals(settings) -> { session: Window, week: Window }; add({ origin, model, input, output, estimated, costUsd }, settings) -> { session: Window, week: Window }; markAlerted(window: 'session'|'week', threshold: number) }`
  - `Window = { startedAt, resetsAt, input, output, total, costUsd, alerted: number[], byOrigin: Record<string, number> }`

- [ ] **Step 1: Escrever os testes que falham**
  - `sessionStart`: sem anterior → `now`; anterior há 4 h com 5 h → mantém; anterior há 5 h → `now`.
  - `weekStart`: domingo 2026-11-29 13:00 local com `{day:1,hour:0}` → segunda 2026-11-23 00:00 local; segunda 00:00 exata → ela mesma.
  - `add` duas vezes soma `input`, `output`, `total`, `costUsd` (com `null` + número = número; `null` + `null` = `null`) e `byOrigin`.
  - Com `now` avançado além de `resetsAt`, `totals()` devolve janela nova zerada e `alerted: []` (cobre app fechado durante o reinício).
  - Arquivo com `"{{lixo"` → `load()` não lança e `totals()` vem zerado; após `add`, o arquivo volta a ser JSON válido.
  - O arquivo gravado não contém nenhuma chave além das do `Window`, `schemaVersion` e `calibration`.
- [ ] **Step 2: Rodar e ver falhar** — `node --test tests/token-budget-ledger.test.mjs` → FAIL (módulo inexistente).
- [ ] **Step 3: Implementar** — persistência via `writeJsonAtomic` de `packages/runtime/src/atomic-json.mjs`, `schemaVersion: 1`; a troca de janela acontece dentro de `totals()`/`add()` comparando `now()` com `resetsAt`.
- [ ] **Step 4: Rodar e ver passar** — mesmo comando → PASS.
- [ ] **Step 5: Commit** — `git add apps/desktop/token-budget/ledger.mjs tests/token-budget-ledger.test.mjs && git commit -m "feat(tokens): ledger de sessão e semana"`

### Task 2: Estimativa e calibração (`estimate.mjs`)

**Files:**
- Create: `apps/desktop/token-budget/estimate.mjs`
- Test: `tests/token-budget-estimate.test.mjs`

**Interfaces:**
- Produces:
  - `requestChars(input) -> { chars: number, images: number }` — soma texto de `messages[].content` (string ou partes `text`), `tools`, `format`/`response_format` serializados; conta partes `image_url` e `messages[].images`.
  - `estimateRequest(input, { charsPerToken, recentOutputs: number[] }) -> { input: number, output: number, total: number, chars: number }`
  - `calibrate(charsPerToken: number, chars: number, promptTokens: number) -> number`
  - Constantes exportadas: `DEFAULT_CHARS_PER_TOKEN = 3.5`, `IMAGE_TOKENS = 1600`, `DEFAULT_OUTPUT = 800`.

- [ ] **Step 1: Testes que falham**
  - 3500 caracteres de texto, sem imagens, `charsPerToken 3.5` → `input === Math.ceil(1000 * 1.1)` = 1100.
  - Duas imagens somam `2 * 1600` ao `input`.
  - `output` = mediana de `recentOutputs` (`[100, 300, 900]` → 300); vazio → 800; limitado a `input.max_tokens ?? input.max_completion_tokens ?? input.options?.num_predict` quando presente.
  - `calibrate(3.5, 4000, 1000)` → `3.5*0.8 + 4*0.2` = 3.6; resultado sempre dentro de [2, 6]; `promptTokens` 0 ou não-inteiro → devolve o valor anterior.
- [ ] **Step 2: Rodar e ver falhar** — `node --test tests/token-budget-estimate.test.mjs` → FAIL.
- [ ] **Step 3: Implementar** as quatro exportações acima.
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `feat(tokens): estimativa com calibração`

### Task 3: Extração de uso real (`usage.mjs`)

**Files:**
- Create: `apps/desktop/token-budget/usage.mjs`
- Test: `tests/token-budget-usage.test.mjs`

**Interfaces:**
- Produces:
  - `packetUsage(packet) -> { input: number, output: number } | null` — lê `usage.prompt_tokens`/`completion_tokens`, ou `prompt_eval_count`/`eval_count` (formato ollama).
  - `class SseUsageTap { push(text: string); result() -> { input, output } | null; outputChars: number }` — recebe os pedaços de SSE já seguros, guarda o último `usage` visto e soma o tamanho de `choices[].delta.content` para o caso de cancelamento.

- [ ] **Step 1: Testes que falham**
  - JSON com `usage {prompt_tokens: 12, completion_tokens: 5}` → `{input:12, output:5}`; sem `usage` → `null`.
  - SSE com três eventos de conteúdo e um evento final `{"choices":[],"usage":{...}}` dividido entre dois `push` no meio da linha → `result()` com os números do evento final.
  - SSE sem `usage` → `result()` `null` e `outputChars` igual ao total de caracteres de `delta.content`.
  - Linha `data: [DONE]` e linhas inválidas são ignoradas sem lançar.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar.**
- [ ] **Step 4: Rodar e ver passar.**
- [ ] **Step 5: Commit** — `feat(tokens): leitura de usage em JSON e SSE`

### Task 4: Fachada `TokenBudget` (ajustes, preços, confirmação, avisos)

**Files:**
- Create: `apps/desktop/token-budget/index.mjs`
- Create: `config/token-prices.json`
- Test: `tests/token-budget.test.mjs`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `TOKEN_BUDGET_DEFAULTS = { sessionTokens: 300000, sessionHours: 5, weeklyTokens: 2000000, weekResetDay: 1, weekResetHour: 0, confirmAboveTokens: 50000, alerts: [50, 80, 95] }`
  - `budgetSettings(value) -> settings` — valida: inteiros positivos; `sessionHours` 1–24; `weekResetDay` 0–6; `weekResetHour` 0–23; `alerts` 1–3 inteiros crescentes em 1–100. Valor inválido lança `Error('Invalid token budget settings.')`.
  - `class TokenBudget { constructor({ root, prices, confirm, notify, now = Date.now }); settings(); save(value); snapshot() -> Snapshot; async gate({ input, origin, model, signal }) -> { estimate, allowed: boolean }; record({ origin, model, estimate, usage: {input,output}|null, outputChars }) }`
  - `confirm(card) -> Promise<boolean>` onde `card = { origin, model, tokens, costUsd, session: { from, to, delta }, week: { from, to, delta } }` (percentuais inteiros).
  - `notify({ window: 'session'|'week', threshold, used, budget })`
  - `Snapshot = { settings, session: Window & { percent }, week: Window & { percent }, pricesKnown: boolean }`
  - `costUsd(prices, model, input, output) -> number | null`
  - `config/token-prices.json`: `{ "schemaVersion": 1, "source": "<URL da página de preços>", "checkedAt": "YYYY-MM-DD", "models": { "<model-id>": { "input": <US$/MTok>, "output": <US$/MTok> } } }`

- [ ] **Step 1: Testes que falham**
  - Pedido estimado em 40000 com tudo vazio → `confirm` não é chamado, `allowed: true`.
  - Estimado em 60000 → `confirm` chamado uma vez com `session.from 0`, `session.to 20`, `session.delta 20`, `week.delta 3` (60000/300000, 60000/2000000 arredondado).
  - Estimado em 30000 com sessão já em 290000 → confirma (estouraria 100%).
  - `confirm` devolvendo `false` → `allowed: false` e nada registrado.
  - Dois `gate` simultâneos acima do limite → `confirm` chamado duas vezes em sequência (o segundo só depois do primeiro resolver).
  - `signal` abortado enquanto espera na fila → `allowed: false` sem chamar `confirm`.
  - `record` levando a sessão de 45% para 82% → `notify` chamado uma vez com `threshold 80`; novo `record` em 83% → nenhum aviso; nova janela → avisos rearmados.
  - `record` com `usage: null` → registra `estimate.input` + `ceil(outputChars / charsPerToken)` com `estimated: true`; com `usage` real → atualiza a calibração.
  - `costUsd` com modelo ausente da tabela → `null`; com preço `{input:3, output:15}` e 1e6/1e6 tokens → 18.
  - `budgetSettings({ ...TOKEN_BUDGET_DEFAULTS, sessionHours: 0 })` lança.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Preencher `config/token-prices.json`** — consultar `https://platform.claude.com/docs/en/about-claude/pricing` (WebFetch) e copiar entrada e saída padrão (sem cache/lote) dos modelos Claude atuais, com `source` e `checkedAt`.
- [ ] **Step 4: Implementar** — fila de confirmação como cadeia de promessas dentro da instância; percentuais com `Math.round`; ajustes em `data/desktop/token-budget.json` via `writeJsonAtomic`.
- [ ] **Step 5: Rodar e ver passar** — `node --test tests/token-budget*.test.mjs` → PASS.
- [ ] **Step 6: Commit** — `feat(tokens): TokenBudget com confirmação e avisos`

### Task 5: Ganchos no proxy (`inference-api.mjs`)

**Files:**
- Modify: `apps/desktop/inference-api.mjs` (construtor `InferenceApi`; handler em `start()` logo após `JSON.parse` do `input`; ramo sem streaming; ramo `completionStream`; bloco `catch`; `API_FAILURE_CODES`; `publicApiError`; `PROVIDER_ERRORS`)
- Test: `tests/token-budget-proxy.test.mjs` (usa o mesmo padrão `fixture()` de `tests/inference-api.test.mjs`, com `budget` falso)

**Interfaces:**
- Consumes: `TokenBudget.gate` / `TokenBudget.record` (Task 4), `SseUsageTap`, `packetUsage` (Task 3).
- Produces:
  - `new InferenceApi({ ..., budget })` — `budget` opcional; ausente = comportamento atual inalterado.
  - Origem: `'/v1/chat/completions'` → `'chat'`; `'/api/chat'` → `'auxiliary'`.
  - Recusa: HTTP 429, `{ error: { code: 'CAPRI_API_BUDGET_DECLINED', message: 'Pedido cancelado pelo limite de tokens.' } }`; para chat com streaming, `chatProviderRejectionSince(startedAt)` devolve `'budget'` e `providerRejectionMessage('budget')` devolve a mesma mensagem.

- [ ] **Step 1: Testes que falham**
  - Pedido de chat com streaming: o corpo enviado ao provedor falso contém `stream_options: { include_usage: true }`; o `/api/chat` (ollama) não recebe esse campo.
  - Provedor devolve SSE com evento final de `usage` → `budget.record` recebe `usage {input, output}` iguais aos do evento, e o texto entregue ao cliente é idêntico ao do teste equivalente sem `budget`.
  - Provedor sem `usage` → `record` com `usage: null` e `outputChars` > 0.
  - Cliente aborta no meio do streaming → `record` chamado uma vez com `usage: null`.
  - Resposta sem streaming (`stream: false`) → `record` com `packetUsage` do JSON.
  - `budget.gate` devolve `allowed: false` → o provedor falso nunca é chamado; resposta 429 com o código e a mensagem acima; `chatProviderRejectionSince` → `'budget'`.
  - Sem `budget`: rodar `node --test tests/inference-api.test.mjs` e todos continuam passando.
- [ ] **Step 2: Rodar e ver falhar** — `node --test tests/token-budget-proxy.test.mjs`.
- [ ] **Step 3: Implementar** — `record` num `finally` controlado por flag, para contar exatamente uma vez inclusive em cancelamento; o `SseUsageTap` recebe cada `safe` antes do `res.write`, sem alterá-lo.
- [ ] **Step 4: Rodar e ver passar** — `node --test tests/token-budget-proxy.test.mjs tests/inference-api.test.mjs` → PASS.
- [ ] **Step 5: Commit** — `feat(tokens): medir e travar pedidos no proxy de API`

### Task 6: Ligação no processo principal

**Files:**
- Modify: `apps/desktop/main.mjs` (criação do `InferenceApi` ~linha 555; registro de handlers perto de `capri:voice-api-status` ~linha 7351)
- Modify: `apps/desktop/main/settings-channels.mjs`, `apps/desktop/preload.cjs`

**Interfaces:**
- Consumes: `TokenBudget` (Task 4), `Confirmations.request` existente, `Notification` do Electron.
- Produces:
  - IPC `capri:token-usage-status` → `Snapshot`; `capri:token-budget-save(value)` → `Snapshot`; evento `emit({ type: 'token-usage.changed', snapshot })` após cada `record` e `save`.
  - Canais `'token-usage-status'`, `'token-budget-save'` em `SETTINGS_CHANNELS`; `api.tokenUsageStatus()` e `api.saveTokenBudget(value)` no preload.

- [ ] **Step 1: Implementar a ligação** — `confirm` usa `confirmations.request({ title: 'Pedido grande', message: <linha de tokens/US$ + linhas "Sessão: 41% → 69% (+28%)" e "Semana: …">, confirmLabel: 'Enviar' })`; `notify` usa `Notification` com título `'Sexta-Feira · Uso de tokens'` (nome visível; o resto da renomeação fica para o projeto de identidade) e corpo `'Sessão em 80% do orçamento (240 mil de 300 mil).'`; clique abre `settingsHost.open('tokens')`.
- [ ] **Step 2: Verificar** — `npm run check` e `node tools/checks/test.mjs` → sem falhas novas.
- [ ] **Step 3: Commit** — `feat(tokens): confirmação, notificação e IPC`

### Task 7: Página "Uso de tokens" em Configurações

**Files:**
- Create: `apps/desktop/renderer/token-usage-panel.mjs`
- Modify: `apps/desktop/renderer/settings-registry.mjs` (seção `['tokens', 'Token usage', 'token-usage-panel']` no grupo de `api`), `apps/desktop/renderer/settings-app.mjs` (instanciar como `ExternalTtsPanel`), `apps/desktop/main/resources.mjs` (allowlist), `apps/desktop/locales/en.json` e `apps/desktop/locales/pt-BR.json`
- Test: `tests/token-usage-panel.test.mjs`

**Interfaces:**
- Consumes: `api.tokenUsageStatus`, `api.saveTokenBudget`, evento `token-usage.changed` (Task 6).
- Produces: `usageRows(snapshot, locale) -> Array<{ label, percent, used, budget, costText, resetText }>` (função pura exportada, testada sem DOM).

- [ ] **Step 1: Teste que falha** — `usageRows` com sessão 186000/300000 e semana 360000/2000000 → percentuais 62 e 18; `costText` `'~US$ 0,95'` em `pt-BR` e `'~US$0.95'` em `en`; custo `null` → `costText` `''`.
- [ ] **Step 2: Rodar e ver falhar.**
- [ ] **Step 3: Implementar** a página conforme o esboço da spec (duas barras, uso por origem, campos de orçamento, duração da sessão, reinício, limite por pedido, avisos, tabela de preços somente leitura com `checkedAt`).
- [ ] **Step 4: Verificar** — `node --test tests/token-usage-panel.test.mjs` PASS; `npm run verify:locales` sem novas falhas (strings novas só em `en`/`pt-BR`; confirmar que os demais idiomas caem no inglês).
- [ ] **Step 5: Commit** — `feat(tokens): página Uso de tokens`

### Task 8: Verificação real com o Claude

**Files:** nenhum código; registrar o resultado em `docs/superpowers/specs/2026-11-29-token-budget-design.md` (seção "Contagem real").

- [ ] **Step 1:** Com uma chave de API do Claude em Configurações → API connections, iniciar `npm run desktop`, mandar uma mensagem curta e conferir na página Uso de tokens se o registro veio com números reais (`estimated` falso) — isso confirma o `usage` no streaming do endpoint compatível.
- [ ] **Step 2:** Colar um texto de ~250 mil caracteres e confirmar que o cartão aparece com os percentuais; cancelar e ver a mensagem na conversa.
- [ ] **Step 3:** Comparar o total do dia com a página Usage do Console da Anthropic (diferença esperada ≤ 5%).
- [ ] **Step 4: Commit** — `docs(tokens): resultado da verificação real`
