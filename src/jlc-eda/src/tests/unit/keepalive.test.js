import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KEEPALIVE_TIMEOUT_MS,
  PANEL_ID,
  pingPanel,
  publishTabSwitch,
  wakePanel,
} from '../../main/panel.js';
import { installPanelKeepalive } from '../../iframe/bridge-client.js';

function createFakeMessageBus() {
  const subs = new Map();
  return {
    subs,
    subscribe(topic, fn) {
      if (!subs.has(topic)) subs.set(topic, new Set());
      const set = subs.get(topic);
      set.add(fn);
      return {
        cancel() {
          set.delete(fn);
        },
      };
    },
    publish(topic, message) {
      const set = subs.get(topic);
      if (!set) return;
      for (const fn of [...set]) {
        fn(message);
      }
    },
  };
}

test('pingPanel wakes alive panel and publishTabSwitch navigates without losing state', async () => {
  const bus = createFakeMessageBus();
  const shown = [];
  const eda = {
    sys_MessageBus: bus,
    sys_IFrame: {
      isIFrameAlreadyExist: async (id) => id === PANEL_ID,
      showIFrame: async (id) => {
        shown.push(id);
        return true;
      },
    },
  };

  globalThis.window = { eda: { sys_Storage: {}, sys_MessageBus: bus } };
  const switched = [];
  let woken = 0;

  try {
    const keepalive = installPanelKeepalive(
      { nonce: 'nonce-keepalive-1' },
      {
        getTab: () => 'inventory',
        onSwitchTab: (tab) => switched.push(tab),
        onWake: () => {
          woken += 1;
        },
      },
    );
    assert.equal(keepalive.active, true);

    const pong = await pingPanel(eda, { timeoutMs: KEEPALIVE_TIMEOUT_MS, expectedNonce: 'nonce-keepalive-1' });
    assert.ok(pong, 'expected pong from alive panel');
    assert.equal(pong.nonce, 'nonce-keepalive-1');
    assert.equal(pong.tab, 'inventory');

    await wakePanel(eda, { nonce: 'nonce-keepalive-1', title: '原理图库存' });
    publishTabSwitch(eda, 'nonce-keepalive-1', 'bom');

    assert.deepEqual(shown, [PANEL_ID]);
    assert.equal(woken, 1);
    assert.deepEqual(switched, ['bom']);

    // Mismatched nonce control messages must be ignored
    publishTabSwitch(eda, 'wrong-nonce', 'settings');
    assert.deepEqual(switched, ['bom']);

    keepalive.close();
  } finally {
    delete globalThis.window;
  }
});

test('pingPanel times out cleanly and returns null when panel is dead', async () => {
  const bus = createFakeMessageBus();
  const eda = {
    sys_MessageBus: bus,
    sys_IFrame: {
      isIFrameAlreadyExist: async () => true,
    },
  };

  const started = Date.now();
  const pong = await pingPanel(eda, { timeoutMs: 40 });
  const elapsed = Date.now() - started;
  assert.equal(pong, null);
  assert.ok(elapsed >= 30 && elapsed < 1000);
});

test('pingPanel short-circuits when isIFrameAlreadyExist returns false', async () => {
  const bus = createFakeMessageBus();
  let published = 0;
  bus.publish = () => {
    published += 1;
  };
  const eda = {
    sys_MessageBus: bus,
    sys_IFrame: {
      isIFrameAlreadyExist: async () => false,
    },
  };
  const pong = await pingPanel(eda, { timeoutMs: 400 });
  assert.equal(pong, null);
  assert.equal(published, 0);
});
