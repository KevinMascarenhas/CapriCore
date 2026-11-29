// SPDX-License-Identifier: GPL-3.0-only
/** Fast pre-send estimate. It rounds up so a large request is never under-reported. */
export const DEFAULT_CHARS_PER_TOKEN = 3.5;
export const IMAGE_TOKENS = 1600;
export const DEFAULT_OUTPUT = 800;
const SAFETY = 1.1;
const MIN_CHARS_PER_TOKEN = 2;
const MAX_CHARS_PER_TOKEN = 6;

const serializedLength = (value) => (value === undefined ? 0 : JSON.stringify(value).length);

export function requestChars(input) {
  let chars = 0,
    images = 0;
  for (const message of Array.isArray(input?.messages) ? input.messages : []) {
    if (typeof message?.content === 'string') chars += message.content.length;
    else if (Array.isArray(message?.content))
      for (const part of message.content) {
        if (part?.type === 'text' && typeof part.text === 'string') chars += part.text.length;
        if (part?.type === 'image_url') images++;
      }
    if (Array.isArray(message?.images)) images += message.images.length;
  }
  chars += serializedLength(input?.tools) + serializedLength(input?.format);
  chars += serializedLength(input?.response_format);
  return { chars, images };
}

function median(values) {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  if (!sorted.length) return DEFAULT_OUTPUT;
  const middle = sorted.length >> 1;
  return Math.ceil(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
}

export function estimateRequest(input, { charsPerToken, recentOutputs = [] }) {
  const { chars, images } = requestChars(input);
  const inputTokens = Math.ceil((chars / charsPerToken) * SAFETY) + images * IMAGE_TOKENS;
  const limit = [input?.max_tokens, input?.max_completion_tokens, input?.options?.num_predict].find(
    (value) => Number.isSafeInteger(value) && value > 0,
  );
  const output = Math.min(median(recentOutputs), limit ?? Infinity);
  return { input: inputTokens, output, total: inputTokens + output, chars };
}

export function calibrate(charsPerToken, chars, promptTokens) {
  if (!Number.isSafeInteger(promptTokens) || promptTokens <= 0 || !(chars > 0)) return charsPerToken;
  const next = charsPerToken * 0.8 + (chars / promptTokens) * 0.2;
  return Math.min(MAX_CHARS_PER_TOKEN, Math.max(MIN_CHARS_PER_TOKEN, next));
}
