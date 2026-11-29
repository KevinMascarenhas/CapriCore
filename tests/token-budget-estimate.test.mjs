// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHARS_PER_TOKEN,
  DEFAULT_OUTPUT,
  IMAGE_TOKENS,
  calibrate,
  estimateRequest,
  requestChars,
} from '../apps/desktop/token-budget/estimate.mjs';

const text = (chars) => ({ messages: [{ role: 'user', content: 'x'.repeat(chars) }] });
const calibration = { charsPerToken: DEFAULT_CHARS_PER_TOKEN, recentOutputs: [] };

test('input tokens round the character estimate up by ten percent', () => {
  assert.equal(DEFAULT_CHARS_PER_TOKEN, 3.5);
  assert.equal(estimateRequest(text(3500), calibration).input, 1100);
});

test('text parts, tools and schemas are counted and images add a fixed amount', () => {
  const input = {
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'abcd' }, { type: 'image_url', image_url: { url: 'data:x' } }] },
      { role: 'user', content: 'ef', images: ['base64'] },
    ],
    tools: [{ name: 't' }],
  };
  const { chars, images } = requestChars(input);
  assert.equal(images, 2);
  assert.equal(chars, 6 + JSON.stringify(input.tools).length);
  assert.equal(IMAGE_TOKENS, 1600);
  const estimate = estimateRequest(input, calibration);
  assert.equal(estimate.input, Math.ceil((chars / 3.5) * 1.1) + 2 * 1600);
});

test('expected output is the median of recent outputs, bounded by the request limit', () => {
  assert.equal(estimateRequest(text(35), { ...calibration, recentOutputs: [100, 300, 900] }).output, 300);
  assert.equal(DEFAULT_OUTPUT, 800);
  assert.equal(estimateRequest(text(35), calibration).output, 800);
  assert.equal(estimateRequest({ ...text(35), max_tokens: 50 }, calibration).output, 50);
  assert.equal(estimateRequest({ ...text(35), max_completion_tokens: 60 }, calibration).output, 60);
  assert.equal(estimateRequest({ ...text(35), options: { num_predict: 70 } }, calibration).output, 70);
  const estimate = estimateRequest(text(3500), calibration);
  assert.equal(estimate.total, estimate.input + estimate.output);
  assert.equal(estimate.chars, 3500);
});

test('calibration moves a fifth of the way toward the observed ratio and stays bounded', () => {
  assert.ok(Math.abs(calibrate(3.5, 4000, 1000) - 3.6) < 1e-9);
  assert.equal(calibrate(3.5, 100000, 10), 6);
  assert.equal(calibrate(2.1, 10, 100), 2);
  assert.equal(calibrate(3.5, 4000, 0), 3.5);
  assert.equal(calibrate(3.5, 4000, 1.5), 3.5);
});
