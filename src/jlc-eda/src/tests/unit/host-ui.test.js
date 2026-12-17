import test from 'node:test';
import assert from 'node:assert/strict';
import {
  focusEditorCanvas,
  foldHostDialog,
  installFoldEscPassthrough,
  isHostDialogFolded,
  syncHostTheme,
  unfoldHostDialog,
} from '../../iframe/host-ui.js';

function withMockBrowser({ foldBtn, canvas, theme, hideCalls, showCalls }, fn) {
  const listeners = new Map();
  const attrs = new Map();

  globalThis.KeyboardEvent = function FakeKeyboardEvent(type, init) {
    this.type = type;
    Object.assign(this, init);
  };

  globalThis.document = {
    documentElement: {
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k),
    },
  };

  const parentDoc = {
    querySelector: (selector) => {
      if (selector === '[data-test="fold-up"]' || selector === '[data-test="fold-down"]') {
        return foldBtn || null;
      }
      if (selector === '#frame_tab-sch-1 canvas') {
        return canvas || null;
      }
      return null;
    },
    querySelectorAll: () => (canvas ? [canvas] : []),
  };

  globalThis.window = {
    frameElement: null,
    parent: { document: parentDoc },
    eda: {
      sys_IFrame: {
        hideIFrame: async (id) => {
          hideCalls.push(id);
          return true;
        },
        showIFrame: async (id) => {
          showCalls.push(id);
          return true;
        },
      },
      sys_Window: theme
        ? {
            getCurrentTheme: async () => theme,
          }
        : undefined,
    },
    addEventListener: (type, handler, capture) => {
      listeners.set(type + ':' + Boolean(capture), handler);
    },
    removeEventListener: (type, handler, capture) => {
      const key = type + ':' + Boolean(capture);
      if (listeners.get(key) === handler) listeners.delete(key);
    },
  };
  globalThis.window.parent.window = globalThis.window.parent;

  return Promise.resolve()
    .then(() => fn({ listeners, attrs }))
    .finally(() => {
      delete globalThis.window;
      delete globalThis.document;
      delete globalThis.KeyboardEvent;
    });
}

test('foldHostDialog uses [data-test="fold-up"] and forwards Escape to canvas while folded', async () => {
  let foldClicks = 0;
  let canvasFocused = 0;
  const dispatched = [];
  const hideCalls = [];
  const showCalls = [];

  await withMockBrowser(
    {
      foldBtn: { click: () => { foldClicks += 1; } },
      canvas: {
        offsetParent: {},
        focus: () => { canvasFocused += 1; },
        dispatchEvent: (ev) => dispatched.push(ev),
      },
      theme: 'dark',
      hideCalls,
      showCalls,
    },
    async ({ listeners, attrs }) => {
      const theme = await syncHostTheme();
      assert.equal(theme, 'dark');
      assert.equal(attrs.get('data-theme'), 'dark');

      const removeEsc = installFoldEscPassthrough({ hasOpenModal: () => false });
      const foldRes = await foldHostDialog();
      assert.deepEqual(foldRes, { folded: true, method: 'dom' });
      assert.equal(foldClicks, 1);
      assert.equal(hideCalls.length, 0);
      assert.equal(isHostDialogFolded(), true);

      assert.equal(focusEditorCanvas('tab-sch-1'), true);
      assert.equal(canvasFocused, 1);

      const onKeyDown = listeners.get('keydown:true');
      assert.equal(typeof onKeyDown, 'function');
      onKeyDown({ key: 'Escape' });
      assert.equal(dispatched.length, 1);
      assert.equal(dispatched[0].key, 'Escape');

      await unfoldHostDialog();
      assert.equal(foldClicks, 2);
      assert.equal(isHostDialogFolded(), false);
      removeEsc();
    },
  );
});

test('foldHostDialog falls back to sys_IFrame.hideIFrame when host fold button is missing', async () => {
  const hideCalls = [];
  const showCalls = [];

  await withMockBrowser(
    {
      foldBtn: null,
      canvas: null,
      theme: 'light',
      hideCalls,
      showCalls,
    },
    async ({ attrs }) => {
      const theme = await syncHostTheme();
      assert.equal(theme, 'light');
      assert.equal(attrs.get('data-theme'), 'light');

      const foldRes = await foldHostDialog();
      assert.deepEqual(foldRes, { folded: true, method: 'hide' });
      assert.deepEqual(hideCalls, ['labOdooV3Panel']);

      await unfoldHostDialog();
      assert.deepEqual(showCalls, ['labOdooV3Panel']);
      assert.equal(isHostDialogFolded(), false);
    },
  );
});
