// Guarda uma chave de API no OpenCode deste protótipo, sem passar por nenhum chat.
import { spawnSync } from 'node:child_process';
import { ambiente, executavel } from './opencode.mjs';

const { status, error } = spawnSync(executavel(), ['auth', 'login'], {
  env: ambiente(),
  stdio: 'inherit',
});
if (error) console.error(error.message);
process.exitCode = status ?? 1;
