import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/**
 * Ao abrir, o OpenCode instala em cada pasta de configuração um pacote para quem escreve
 * extensões. Aqui não há nenhuma, e no Windows essa instalação congelou o programa antes
 * da primeira resposta. Com estes dois itens ele entende que já está instalado.
 */
function semComplementos(pasta) {
  mkdirSync(path.join(pasta, 'node_modules'), { recursive: true });
  writeFileSync(
    path.join(pasta, 'package-lock.json'),
    JSON.stringify({ packages: { '': { dependencies: { '@opencode-ai/plugin': '*' } } } }),
  );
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
  semComplementos(path.join(pastas.XDG_CONFIG_HOME, 'opencode'));
  semComplementos(path.join(RAIZ, 'config'));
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

/** Provedores com chave guardada aqui. Só os nomes: a chave não sai do arquivo. */
export function provedoresComChave(dados = path.join(RAIZ, '.dados')) {
  try {
    return Object.keys(
      JSON.parse(readFileSync(path.join(dados, 'data/opencode/auth.json'), 'utf8')),
    );
  } catch {
    return [];
  }
}
