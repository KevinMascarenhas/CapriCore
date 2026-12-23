// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { parse } = createRequire(import.meta.url)('acorn');
const source = readFileSync(new URL('../apps/desktop/main.mjs', import.meta.url), 'utf8');

function functionSource(name) {
  const visit = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (node.type === 'FunctionDeclaration' && node.id?.name === name) return node;
    for (const value of Object.values(node)) {
      const found = Array.isArray(value)
        ? value.reduce((result, item) => result ?? visit(item), null)
        : visit(value);
      if (found) return found;
    }
    return null;
  };
  const node = visit(parse(source, { ecmaVersion: 'latest', sourceType: 'module' }));
  assert(node, name + ' must exist');
  return source.slice(node.start, node.end);
}

// Evaluate the real connectBackend with its collaborators replaced.
function connect(startCore, state = {}) {
  const phases = [];
  const stages = [];
  const build = new Function(
    'startCore',
    'phases',
    'stages',
    'state',
    `let backendPromise = null, backendController = null, remoteGatewayStarted = false;
    let backendState = { phase: 'offline' };
    const voiceTraining = { busy: () => false }, activeHfPackage = null, settings = {};
    const rt = { remote: { enabled: false }, gatewayPort: 1, logPrefix: 'fixture' };
    const inferenceApi = { config: {}, start: async () => {} };
    const inferenceStartup = { value: {}, snapshot: () => ({}) };
    const requestRouter = { start: async () => {} };
    const mutedVoiceResidency = { release: async () => {} };
    const voice = { enabled: false, language: 'off', ready: false };
    const sleepService = { get phase() { return state.sleep ?? 'awake'; } };
    const skillEnabled = () => true, verification = false;
    const startup = {
      begin: (key) => stages.push([key, 'running']),
      end: (key, failed) => stages.push([key, failed ? 'failed' : 'ready']),
    };
    const coreStartupFailure = (error) => ({ message: error.message });
    const console = { error() {} };
    const setBackend = (phase) => { backendState = { phase }; phases.push(phase); };
    const shuttingDown = false;
    ${functionSource('backendIdle')}
    ${functionSource('connectBackend')}
    return { connectBackend, backendIdle, abort: (error) => backendController.abort(error) };`,
  );
  return { ...build(startCore, phases, stages, state), phases, stages };
}

test('the interface is released when the gateway answers, before the model is warm', async () => {
  let warm;
  const warmup = new Promise((resolve) => (warm = resolve));
  const app = connect(async (_rt, { onStage }) => {
    onStage('core', 'running');
    onStage('core', 'ready');
    onStage('models', 'running');
    await warmup;
    onStage('models', 'ready');
  });
  const connection = app.connectBackend();
  await new Promise(setImmediate);
  assert.deepEqual(app.phases, ['starting', 'ready']);
  assert.equal(app.backendIdle(), false, 'Automatic work must wait for the warmup');
  warm();
  await connection;
  assert.deepEqual(app.phases, ['starting', 'ready'], 'Ready is announced once');
  assert.equal(app.backendIdle(), true);
  assert.deepEqual(app.stages.at(-1), ['models', 'ready']);
});

test('a gateway failure still takes the core offline', async () => {
  const app = connect(async (_rt, { onStage }) => {
    onStage('core', 'running');
    throw new Error('Synthetic gateway failure');
  });
  await assert.rejects(app.connectBackend(), /Synthetic gateway failure/);
  assert.deepEqual(app.phases, ['starting', 'offline']);
});

test('going to sleep during the warmup does not announce a ready or offline core', async () => {
  const state = {};
  const app = connect(async (_rt, { onStage, signal }) => {
    onStage('core', 'ready');
    await new Promise((resolve) => signal.addEventListener('abort', resolve));
    signal.throwIfAborted();
  }, state);
  const connection = app.connectBackend();
  await new Promise(setImmediate);
  state.sleep = 'sleeping';
  app.abort(new Error('Synthetic sleep'));
  await assert.rejects(connection, /Synthetic sleep/);
  assert.deepEqual(app.phases, ['starting', 'ready']);
});

test('a message sent during the warmup waits for it instead of timing out behind it', () => {
  const turn = functionSource('submitMessageTurn');
  const wait = turn.indexOf('await backendPromise');
  assert(wait > 0);
  assert(wait < turn.indexOf('chat.send(input, emitChat)'));
  assert(wait < turn.indexOf('The local core is not ready yet.'));
});
