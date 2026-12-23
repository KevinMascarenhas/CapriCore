# Sexta-Feira na nuvem (protótipo)

A Sexta-Feira conversa, divide o pedido e delega a agentes que usam modelos diferentes. Nenhum modelo roda neste computador. A Capri não foi alterada.

| Agente        | Papel             | Pode                                       |
| ------------- | ----------------- | ------------------------------------------ |
| `sexta-feira` | Conversa e delega | Só chamar os outros agentes                |
| `pesquisador` | Pesquisa na web   | Web. Não vê seus arquivos                  |
| `programador` | Escreve código    | Ler. Alterar e executar só com o seu "sim" |
| `revisor`     | Aponta problemas  | Só ler                                     |

## Usar

Dê dois cliques em `iniciar.cmd`. Na primeira vez, ele pede para baixar o que falta (uns 420 MB em disco no total). Fechar a janela da Sexta-Feira encerra tudo.

Os agentes trabalham na pasta `trabalho`. Para usar outra:

```powershell
.\iniciar.cmd --projeto C:\caminho\do\projeto
```

Para conversar só por texto no terminal: `npm run chat`.

## Voz

`Ctrl+Espaço` ou o botão **Falar** ouve um pedido. Falar de novo interrompe a resposta dela, e `Esc` para tudo.

Nenhum modelo de voz roda aqui. O áudio do pedido, e o texto falado por vozes on-line, vão para o serviço do navegador (Microsoft no Edge, Google no Chrome). **Chamar pelo nome** deixa o microfone aberto o tempo todo e vem desligado.

O Edge é a primeira opção por ter vozes melhores em português. Se o reconhecimento dele falhar: `.\iniciar.cmd --navegador chrome`.

## Mãos

| Gesto                | Ação                            |
| -------------------- | ------------------------------- |
| Palma aberta por 1 s | Liga ou desliga o controle      |
| Indicador            | Move o cursor na tela principal |
| Sinal de OK rápido   | Clica                           |
| Sinal de OK segurado | Arrasta                         |
| Dois dedos por 0,7 s | Fala com a Sexta-Feira          |
| Punho por 0,8 s      | Para tudo                       |

A imagem é analisada na própria janela, sem gravar nem enviar. O modelo de mãos (8 MB) vem do Google na primeira vez e é conferido por assinatura.

No sinal de OK, polegar e indicador se tocam e os outros três dedos ficam abertos.

Os cliques valem no Windows inteiro. Confirmações da Sexta-Feira não aceitam gestos nem voz, mas as de outros programas não têm essa trava.

## Trocar de modelo

Edite o `modelos.json`. Cada agente tem uma lista: vale o primeiro disponível, e os outros são reservas. A escolha acontece na abertura; se um modelo falhar durante a conversa, o erro aparece no chat.

Os gratuitos mudam com frequência. O perfil `claude` usa chave paga:

```powershell
.\chave.cmd      # escolha Claude e cole a chave ali
.\iniciar.cmd    # com a chave do Claude, ele já abre no perfil claude
```

Crie a chave no Claude Console com um limite de gasto baixo. Ela fica em `.dados`, fora do Git, em texto simples: não copie essa pasta.

## Privacidade

- Modelos gratuitos podem registrar o que recebem. Não use com senhas, dados pessoais ou código do estágio.
- No perfil `claude`, seu código vai só para a Anthropic. O pesquisador ainda usa um modelo gratuito, e a Sexta-Feira é instruída a não mandar código para ele. Isso é uma instrução, não um bloqueio. Para eliminar o risco, deixe só o Claude na lista do pesquisador.
- Arquivos `.env`, `.pem`, `.key` e pastas de fora do projeto são bloqueados na leitura. Um comando do programador ainda poderia alcançá-los: leia cada comando antes de dizer "sim".

## Arquivos

- `config/agent/*.md`: instruções e permissões de cada agente
- `nucleo.mjs`: a orquestração, sem interface. É a parte que a Capri vai reutilizar
- `painel.mjs`, `servidor.mjs`, `painel/`: a janela com voz e mãos
- `mouse.mjs`, `mouse.ps1`: move o mouse do Windows, com as travas
- `chat.mjs`: o chat de terminal
- `testes/`: `npm test`, com modelos simulados, sem internet nem custo
