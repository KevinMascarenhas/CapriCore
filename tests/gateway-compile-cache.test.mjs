// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Runs the real host against a stand-in OpenClaw. No gateway, port or owner file is used.
test('gateway host lets OpenClaw reuse its compile cache between launches', (t) => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'capri-gateway-cache-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const bin = path.join(folder, 'packages/runtime/bin');
  const host = path.join(folder, 'packages/runtime/src/host');
  const openclaw = path.join(folder, 'node_modules/openclaw');
  for (const directory of [bin, host, openclaw]) mkdirSync(directory, { recursive: true });
  const script = path.join(bin, 'gateway-host.mjs');
  copyFileSync(new URL('../packages/runtime/bin/gateway-host.mjs', import.meta.url), script);
  writeFileSync(path.join(bin, 'response-timing-preload.mjs'), '');
  writeFileSync(path.join(host, 'paths.mjs'), `export const root = ${JSON.stringify(folder)};`);
  const report = path.join(folder, 'env.json');
  writeFileSync(
    path.join(openclaw, 'openclaw.mjs'),
    `import { writeFileSync } from 'node:fs';
    writeFileSync(${JSON.stringify(report)}, JSON.stringify(process.env));`,
  );
  execFileSync(process.execPath, [script, 'fixture'], {
    env: {
      ...process.env,
      CAPRI_GATEWAY_PORT: '1',
      NODE_DISABLE_COMPILE_CACHE: '1',
      NODE_COMPILE_CACHE: path.join(folder, 'inherited'),
    },
    timeout: 30000,
  });
  const env = JSON.parse(readFileSync(report, 'utf8'));
  assert.equal(env.NODE_DISABLE_COMPILE_CACHE, undefined);
  // An inherited cache folder would make OpenClaw respawn itself outside the stdin lifeline.
  assert.equal(env.NODE_COMPILE_CACHE, undefined);
  assert.equal(env.OPENCLAW_GATEWAY_HOST_LIFELINE, 'stdin');
  assert.equal(env.OPENCLAW_NO_RESPAWN, '1');
});
