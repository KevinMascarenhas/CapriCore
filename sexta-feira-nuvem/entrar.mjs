// Guarda uma chave de API neste protótipo, sem passar por nenhum chat.
import { spawnSync } from 'node:child_process';
import readline from 'node:readline/promises';
import { ambiente, executavel } from './opencode.mjs';

const OPCOES = {
  1: [
    'anthropic',
    'Claude: pago por uso, o mais rápido para delegar e o mais privado',
    'https://platform.claude.com',
  ],
  2: [
    'google',
    'Gemini: tem cota gratuita, e o Google pode usar o que você envia',
    'https://aistudio.google.com/apikey',
  ],
  3: [
    'openrouter',
    'OpenRouter: modelos abertos gratuitos, com cota diária pequena',
    'https://openrouter.ai/keys',
  ],
};
console.log('Qual chave você quer guardar?\n');
for (const [numero, [, descricao, pagina]] of Object.entries(OPCOES))
  console.log(`  ${numero}. ${descricao}\n     Crie em ${pagina}\n`);
const terminal = readline.createInterface({ input: process.stdin, output: process.stdout });
const escolha = OPCOES[(await terminal.question('Número (ou Enter para sair): ')).trim()];
terminal.close();
if (escolha) {
  console.log('\nCole a chave quando for pedida. Ela fica só neste computador, em .dados.\n');
  const { status, error } = spawnSync(executavel(), ['auth', 'login', '--provider', escolha[0]], {
    env: ambiente(),
    stdio: 'inherit',
  });
  if (error) console.error(error.message);
  else if (status === 0) console.log('\nPronto. Agora abra o iniciar.cmd.');
  process.exitCode = status ?? 1;
}
