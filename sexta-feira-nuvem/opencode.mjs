import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ = path.dirname(fileURLToPath(import.meta.url));

/** Caminho do OpenCode instalado nesta pasta (ou em SEXTA_FEIRA_OPENCODE, para testes). */
export function executavel() {
  if (process.env.SEXTA_FEIRA_OPENCODE) return process.env.SEXTA_FEIRA_OPENCODE;
  try {
    const pacote = createRequire(import.meta.url).resolve('opencode-windows-x64/package.json');
    const arquivo = path.join(path.dirname(pacote), 'bin', 'opencode.exe');
    if (existsSync(arquivo)) return arquivo;
  } catch {
    /* Ainda não instalado. */
  }
  throw new Error('O OpenCode não está instalado aqui. Rode "npm install" nesta pasta.');
}

/** Dados próprios: não toca nas sessões, chaves e configurações do seu OpenCode. */
export function ambiente(dados = path.join(RAIZ, '.dados')) {
  const pastas = Object.fromEntries(
    ['DATA', 'CONFIG', 'STATE', 'CACHE'].map((nome) => [
      `XDG_${nome}_HOME`,
      path.join(dados, nome.toLowerCase()),
    ]),
  );
  for (const pasta of Object.values(pastas)) mkdirSync(pasta, { recursive: true });
  const env = { ...process.env, ...pastas };
  for (const nome of Object.keys(env)) if (nome.startsWith('OPENCODE_CONFIG')) delete env[nome];
  return {
    ...env,
    OPENCODE_CONFIG_DIR: path.join(RAIZ, 'config'),
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_AUTOUPDATE: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    OPENCODE_ENABLE_EXA: '1',
  };
}
