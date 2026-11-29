// SPDX-License-Identifier: GPL-3.0-only
/** Reads provider-reported token usage without changing what reaches OpenClaw. */
const tokens = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

export function packetUsage(packet) {
  const input = tokens(packet?.usage?.prompt_tokens ?? packet?.prompt_eval_count);
  const output = tokens(packet?.usage?.completion_tokens ?? packet?.eval_count);
  return input === null || output === null ? null : { input, output };
}

export class SseUsageTap {
  constructor() {
    this.tail = '';
    this.usage = null;
    this.outputChars = 0;
  }
  push(text) {
    this.tail += text;
    const events = this.tail.split(/\r?\n\r?\n/u);
    this.tail = events.pop();
    for (const event of events) this.read(event);
  }
  read(event) {
    const data = event
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data || data === '[DONE]') return;
    let packet;
    try {
      packet = JSON.parse(data);
    } catch {
      return;
    }
    this.usage = packetUsage(packet) ?? this.usage;
    for (const choice of Array.isArray(packet?.choices) ? packet.choices : [])
      if (typeof choice?.delta?.content === 'string') this.outputChars += choice.delta.content.length;
  }
  result() {
    if (this.tail) {
      this.read(this.tail);
      this.tail = '';
    }
    return this.usage;
  }
}
