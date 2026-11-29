# Medidor e orçamento de tokens (Claude API e outros provedores)

Data: 2026-11-29 · Status: aprovado em 2026-11-29

## Intenção

Kevin vai usar a Capri com o Claude via API (e, mais adiante, com vários agentes
da "Jarvis" rodando sozinhos). Ele quer ver quanto está gastando na **sessão** e
na **semana**, ser avisado quando o consumo cresce e **aprovar antes** qualquer
pedido grande, sabendo quantos % da sessão e da semana aquele pedido vai comer.

## Restrição de origem

Os limites "de sessão/semanais" dos planos Claude Pro/Max não podem ser usados
pela Capri: desde 04/04/2026 a Anthropic não permite que frameworks de terceiros
(OpenClaw incluso) usem a assinatura, e não há API para consultar esses limites.
A integração usa **chave de API** (cobrança por token). Como a API não tem cota
semanal, os orçamentos são definidos pelo usuário e a contagem é feita pela Capri.

## Objetivos

1. Contar os tokens reais (entrada/saída) de todo pedido que sai pelo proxy de API.
2. Mostrar uso da sessão e da semana: tokens, % do orçamento, custo aproximado em US$
   e quando cada janela reinicia.
3. Avisos ao cruzar 50%, 80% e 95% de cada orçamento (uma vez por janela).
4. Antes de enviar um pedido grande, estimar o tamanho e pedir confirmação,
   mostrando tokens, US$ e **% da sessão e % da semana** que ele consumiria.

## Não-objetivos (v1)

- Uso dos planos Pro/Max; Admin API de organização (indisponível para conta individual).
- Contagem exata pré-envio via `/v1/messages/count_tokens`.
- Orçamento por agente (fica para a orquestração da Jarvis; o registro já guarda a origem).
- Modo "plano do ChatGPT" (Responses API) — entra se o formato de `usage` for trivial; senão, v2.

## Anti-objetivos

- Nunca bloquear em silêncio: todo pedido segurado gera cartão; recusado vira erro claro na conversa.
- Nunca guardar conteúdo de mensagens no registro de uso.
- Nunca levar a chave ou dados do provedor para o renderer.
- Nunca subestimar de propósito: na dúvida, a estimativa arredonda para cima.

## Abordagens consideradas

- **A — medidor no proxy `inference-api.mjs` (escolhida).** Ponto único por onde
  passam chat, planejadores e futuros agentes; permite travar antes de enviar;
  vale para qualquer provedor. Custo: poucos ganchos num arquivo do upstream.
- B — ler sessões do OpenClaw. Não vê planejadores/agentes e não trava antes. Descartada.
- C — proxy separado na frente da Anthropic. Duplica o cuidado com a chave e tira a
  confirmação da interface. Descartada.

## Desenho

### Peças

- `apps/desktop/token-budget.mjs` (novo): registro, janelas, estimativa, regras de
  aviso e de confirmação. Sem Electron, testável com `node --test`.
- `apps/desktop/inference-api.mjs`: ganchos mínimos — (1) depois de ler `input`,
  chamar `budget.gate(...)`; (2) em pedidos com streaming, adicionar
  `stream_options: { include_usage: true }`; (3) ao fim da resposta, `budget.record(...)`.
- `apps/desktop/main.mjs`: criar o `TokenBudget`, ligar confirmação/notificação e IPC.
- `apps/desktop/renderer/token-usage-panel.mjs` (novo): página em Configurações.
- `data/desktop/token-usage.json`: registro agregado (baldes por hora), gravação atômica
  pelo runtime. Configurações em `data/desktop/token-budget.json`.

### Janelas (decisão do Claude, ajustável)

- **Sessão:** janela de 5 horas que começa no primeiro pedido depois da anterior
  expirar (mesma ideia dos planos Claude). Duração ajustável de 1 a 24 h.
- **Semana:** reinicia num dia/hora escolhidos (padrão: segunda 00:00, horário local).
- Só conta pedidos em modo API. Modelo local não entra (não custa).

### Contagem real

- Sem streaming: `usage.prompt_tokens` / `usage.completion_tokens` da resposta.
- Com streaming: pedir `include_usage` e ler o último bloco do SSE sem alterar o que
  vai para o OpenClaw. Se o provedor não mandar `usage`, registrar a estimativa
  marcada como "estimado". **Verificar com chave real** se o endpoint compatível da
  Anthropic manda o bloco de uso em streaming (a doc marca `stream_options` como
  suportado, mas não descreve o bloco).
- Pedido cancelado no meio: conta a entrada estimada + a saída recebida até ali.

### Estimativa antes de enviar

- Entrada: caracteres de todas as mensagens, ferramentas e schema ÷ fator de
  calibração (começa em 3,5 caracteres/token) + valor fixo por imagem.
- Calibração: após cada resposta, comparar estimativa x `prompt_tokens` real e
  atualizar o fator (média móvel). Arredondar para cima.
- Saída: mediana das últimas 20 saídas da mesma origem (chat, planejador...),
  limitada ao `max_tokens` do pedido.
- Percentuais: `estimativa ÷ orçamento` e também "fica em X% → Y%" para cada janela.

### Quando pede confirmação

Segura o pedido e mostra o cartão se **qualquer** condição valer:

1. estimativa do pedido > **limite por pedido** (padrão 50 mil tokens);
2. o pedido faria a sessão ou a semana passar de 100% do orçamento.

Cartão (usa `Confirmations`, com fila própria para não cancelar pedidos que chegam
enquanto outro cartão está aberto):

    ┌─ Pedido grande ───────────────────────────────┐
    │ Chat com Claude · ~85 mil tokens · ~US$ 0,31  │
    │ Sessão: 41% → 69%  (+28%)                     │
    │ Semana: 12% → 16%  (+4%)                      │
    │                     [Cancelar]  [Enviar]      │
    └───────────────────────────────────────────────┘

Sem resposta em 180 s → cancela (comportamento atual de `Confirmations`). Pedido
cancelado volta ao OpenClaw como erro claro ("pedido cancelado pelo limite de
tokens"), e a Capri diz isso na conversa.

### Avisos

Ao cruzar 50/80/95% de cada janela: notificação do Windows + selo no indicador.
Uma vez por janela por limiar. Percentuais editáveis.

### Tela (Configurações → Uso de tokens)

    Sessão (reinicia 16:40)   ████████░░░░  62%  186k / 300k  ~US$ 0,95
    Semana (reinicia seg)     ██░░░░░░░░░░  18%  360k / 2M    ~US$ 1,80
    Por origem (semana): chat 71% · planejadores 22% · código 7%

    Orçamento da sessão [300000]   Duração da sessão [5 h]
    Orçamento semanal  [2000000]   Reinício [seg 00:00]
    Confirmar pedidos acima de [50000] tokens
    Avisos em [50] [80] [95] %
    Preços (US$ por milhão de tokens): tabela por modelo, editável

Os valores padrão de orçamento são pontos de partida; o usuário ajusta.
Preços: tabela em `config/` com os modelos Claude atuais, conferida na
documentação oficial no momento da implementação; modelo sem preço mostra só tokens.

## Deixado para quem implementa

- Fator por imagem e formato exato do erro devolvido ao OpenClaw.
- Como as strings novas entram nos 50 idiomas (pt-BR e en obrigatórios; checar
  o fallback usado por `verify:locales`).
- Onde exibir o indicador compacto na janela principal (perto do medidor de contexto atual).

## Testes

- Unitários (`node --test`): janelas e reinícios, calibração, regras de confirmação,
  limiares de aviso, persistência e recuperação de arquivo corrompido.
- Integração: proxy com provedor falso (streaming com e sem `usage`, cancelamento).
- Manual: uma chamada real ao Claude conferindo o número com o painel do Console.
