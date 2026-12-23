# Sexta-Feira na nuvem (protótipo)

A Sexta-Feira conversa, divide o pedido e delega a agentes que usam modelos diferentes. Nenhum modelo roda neste computador. A Capri não foi alterada.

| Agente        | Papel             | Pode                                       |
| ------------- | ----------------- | ------------------------------------------ |
| `sexta-feira` | Conversa e delega | Só chamar os outros agentes                |
| `pesquisador` | Pesquisa na web   | Web. Não vê seus arquivos                  |
| `programador` | Escreve código    | Ler. Alterar e executar só com o seu "sim" |
| `revisor`     | Aponta problemas  | Só ler                                     |

## Usar

Dê dois cliques em `iniciar.cmd`. Na primeira vez, ele pede para baixar o OpenCode (uns 350 MB em disco no total, contando os complementos que ele instala sozinho em `config` e `.dados`).

Os agentes trabalham na pasta `trabalho`. Para usar outra:

```powershell
.\iniciar.cmd --projeto C:\caminho\do\projeto
```

Comandos no chat: `/uso`, `/novo`, `/sair`. `Ctrl+C` interrompe um pedido.

## Trocar de modelo

Edite o `modelos.json`. Cada agente tem uma lista: vale o primeiro disponível, e os outros são reservas. A escolha acontece na abertura; se um modelo falhar durante a conversa, o erro aparece no chat.

Os gratuitos mudam com frequência. O perfil `claude` usa chave paga:

```powershell
npm run entrar    # escolha Anthropic e cole a chave ali
.\iniciar.cmd --perfil claude
```

Crie a chave no Claude Console com um limite de gasto baixo. Ela fica em `.dados`, fora do Git, em texto simples: não copie essa pasta.

## Privacidade

- Modelos gratuitos podem registrar o que recebem. Não use com senhas, dados pessoais ou código do estágio.
- No perfil `claude`, seu código vai só para a Anthropic. O pesquisador ainda usa um modelo gratuito, e a Sexta-Feira é instruída a não mandar código para ele. Isso é uma instrução, não um bloqueio. Para eliminar o risco, deixe só o Claude na lista do pesquisador.
- Arquivos `.env`, `.pem`, `.key` e pastas de fora do projeto são bloqueados na leitura. Um comando do programador ainda poderia alcançá-los: leia cada comando antes de dizer "sim".

## Arquivos

- `config/agent/*.md`: instruções e permissões de cada agente
- `nucleo.mjs`: a orquestração, sem interface. É a parte que a Capri vai reutilizar
- `chat.mjs`: o chat de terminal
- `testes/`: `npm test`, com modelos simulados, sem internet nem custo
