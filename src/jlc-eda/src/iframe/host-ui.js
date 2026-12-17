import { getIframeEda } from './bridge-client.js';

const PANEL_ID = 'labOdooV3Panel';

let foldedState = false;
let foldedMethod = ''; // 'dom' | 'hide' | ''
let activeTabId = '';

export function isHostDialogFolded() {
  return foldedState;
}

function safeParentDocument() {
  try {
    if (typeof window !== 'undefined' && window.parent && window.parent !== window && window.parent.document) {
      return window.parent.document;
    }
  } catch (_) {
    /* cross-origin host frame */
  }
  return null;
}

function findHostDialogRoot(parentDoc) {
  if (!parentDoc) return null;
  try {
    const frame = typeof window !== 'undefined' ? window.frameElement : null;
    if (frame && typeof frame.closest === 'function') {
      const dialog = frame.closest('[role="dialog"], .el-dialog, .dialog, .modal');
      if (dialog) return dialog;
    }
  } catch (_) {
    /* ignore */
  }
  return parentDoc;
}

function findFoldButton(parentDoc, mode) {
  const root = findHostDialogRoot(parentDoc);
  if (!root || typeof root.querySelector !== 'function') return null;
  if (mode === 'unfold') {
    return root.querySelector('[data-test="fold-down"]') || root.querySelector('[data-test="fold-up"]');
  }
  return root.querySelector('[data-test="fold-up"]');
}

function findEditorCanvas(parentDoc, tabId) {
  if (!parentDoc) return null;
  const id = String(tabId || activeTabId || '').trim();
  if (id) {
    try {
      const scoped = parentDoc.querySelector('#frame_' + id + ' canvas');
      if (scoped) return scoped;
    } catch (_) {
      /* ignore invalid selector */
    }
  }
  const frames = parentDoc.querySelectorAll('[id^="frame_"] canvas');
  for (const canvas of frames) {
    if (canvas && canvas.offsetParent !== null) return canvas;
  }
  return frames[0] || null;
}

export function focusEditorCanvas(tabId) {
  if (tabId) activeTabId = String(tabId);
  const parentDoc = safeParentDocument();
  const canvas = findEditorCanvas(parentDoc, activeTabId);
  if (canvas && typeof canvas.focus === 'function') {
    try {
      canvas.focus();
      return true;
    } catch (_) {
      /* ignore */
    }
  }
  return false;
}

/**
 * Fold the host dialog (`[data-test="fold-up"]`) with safe fallback to
 * `eda.sys_IFrame.hideIFrame`. Never throws if host DOM changes.
 */
export async function foldHostDialog() {
  const parentDoc = safeParentDocument();
  const foldBtn = findFoldButton(parentDoc, 'fold');
  if (foldBtn && typeof foldBtn.click === 'function') {
    try {
      foldBtn.click();
      foldedState = true;
      foldedMethod = 'dom';
      return { folded: true, method: 'dom' };
    } catch (_) {
      /* fall through to hideIFrame */
    }
  }
  try {
    const eda = getIframeEda();
    if (eda && eda.sys_IFrame && typeof eda.sys_IFrame.hideIFrame === 'function') {
      await eda.sys_IFrame.hideIFrame(PANEL_ID);
      foldedState = true;
      foldedMethod = 'hide';
      return { folded: true, method: 'hide' };
    }
  } catch (_) {
    /* ignore */
  }
  return { folded: false, method: '' };
}

/**
 * Unfold / show the host dialog safely.
 */
export async function unfoldHostDialog() {
  if (foldedMethod === 'dom') {
    const parentDoc = safeParentDocument();
    const unfoldBtn = findFoldButton(parentDoc, 'unfold');
    if (unfoldBtn && typeof unfoldBtn.click === 'function') {
      try {
        unfoldBtn.click();
      } catch (_) {
        /* ignore */
      }
    }
  }
  try {
    const eda = getIframeEda();
    if (eda && eda.sys_IFrame && typeof eda.sys_IFrame.showIFrame === 'function') {
      await eda.sys_IFrame.showIFrame(PANEL_ID);
    }
  } catch (_) {
    /* ignore */
  }
  foldedState = false;
  foldedMethod = '';
}

/**
 * Install a capture-phase Escape listener so pressing Esc while the dialog
 * is folded passes the key through to the editor canvas to cancel placement.
 */
export function installFoldEscPassthrough(options = {}) {
  if (typeof window === 'undefined') return () => {};
  const hasModal = typeof options.hasOpenModal === 'function' ? options.hasOpenModal : () => false;

  const onKeyDown = (event) => {
    if (!event || event.key !== 'Escape') return;
    if (!foldedState || hasModal()) return;
    const parentDoc = safeParentDocument();
    const canvas = findEditorCanvas(parentDoc, activeTabId);
    if (canvas) {
      try {
        if (typeof canvas.focus === 'function') canvas.focus();
        const forwarded = new KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          keyCode: 27,
          which: 27,
          bubbles: true,
          cancelable: true,
        });
        canvas.dispatchEvent(forwarded);
      } catch (_) {
        /* ignore */
      }
    }
  };

  window.addEventListener('keydown', onKeyDown, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
  };
}

/**
 * Sync iframe `data-theme` attribute from `eda.sys_Window.getCurrentTheme()`.
 * Falls back cleanly to `fallbackTheme` or CSS `prefers-color-scheme`.
 */
export async function syncHostTheme(fallbackTheme = null) {
  if (typeof document === 'undefined' || !document.documentElement) return null;
  let theme = null;
  try {
    const eda = getIframeEda();
    if (eda && eda.sys_Window && typeof eda.sys_Window.getCurrentTheme === 'function') {
      const current = await eda.sys_Window.getCurrentTheme();
      if (current === 'light' || current === 'dark') theme = current;
    }
  } catch (_) {
    /* ignore */
  }
  if (!theme && (fallbackTheme === 'light' || fallbackTheme === 'dark')) {
    theme = fallbackTheme;
  }
  if (theme) {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  return theme;
}
