// SPDX-License-Identifier: GPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { Confirmations } from '../apps/desktop/main/confirmations.mjs';

function fixture() {
  const events = [];
  const confirmations = new Confirmations({ emit: (event) => events.push(event), show() {} });
  const requests = () => events.filter((event) => event.type === 'confirmation.request');
  return { confirmations, requests };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('a waiting request shows its card after the open one closes instead of being cancelled', async () => {
  const { confirmations, requests } = fixture();
  const other = confirmations.request({ title: 'Other subsystem' });
  const budget = confirmations.requestWhenIdle({ title: 'Pedido grande' });
  await tick();
  assert.equal(requests().length, 1);
  confirmations.respond({ id: requests()[0].id, choice: 'confirm' });
  assert.equal(await other, true);
  await tick();
  assert.equal(requests().length, 2);
  assert.equal(requests()[1].title, 'Pedido grande');
  confirmations.respond({ id: requests()[1].id, choice: 'confirm' });
  assert.equal(await budget, true);
});

test('a waiting request is dropped without a card when its signal aborts', async () => {
  const { confirmations, requests } = fixture();
  void confirmations.request({ title: 'Other subsystem' });
  const controller = new AbortController();
  const budget = confirmations.requestWhenIdle({ title: 'Pedido grande', signal: controller.signal });
  controller.abort();
  assert.equal(await budget, false);
  confirmations.cancel();
  await tick();
  assert.equal(requests().length, 1);
});

test('with nothing open the card is shown at once', async () => {
  const { confirmations, requests } = fixture();
  const budget = confirmations.requestWhenIdle({ title: 'Pedido grande' });
  assert.equal(requests().length, 1);
  confirmations.respond({ id: requests()[0].id, choice: 'cancel' });
  assert.equal(await budget, false);
});
