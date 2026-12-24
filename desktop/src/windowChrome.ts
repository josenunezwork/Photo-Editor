// The app's own top row as the Mac title bar: the traffic lights sit in it and its empty parts drag the window.
// The page is unchanged; the style below is added by the shell, so a browser never sees it.

/** The page tells the shell when its top row is hidden (zen) and which theme it shows. Private to preload.ts and main.ts. */
export const WINDOW_LOOK_CHANNEL = 'gimpshop-window-look';
export interface WindowLook { readonly rowHidden: boolean; readonly light: boolean }

/** Centres the 14 px lights in the page's 40 px row (`--topbar-h`). */
export const TRAFFIC_LIGHTS = { x: 14, y: 13 } as const;
const LIGHTS_WIDTH = '78px';

/** The page's `--bg-app` in each theme, seen for a moment at the edge of a fast resize. */
export const windowBackground = (light: boolean) => (light ? '#ececec' : '#1c1c1e');

/**
 * macOS takes every press inside a drag region before the page does, whatever is drawn on top, so each thing a person
 * can press there has to be cut out. Regions apply in tree order: the strip is the body's first box, the cut-outs follow.
 * A dialog's scrim is not cut out: the window can still be moved behind a dialog.
 */
export const WINDOW_CHROME_CSS = `
body::before {
  content: '';
  position: fixed;
  inset: 0 0 auto 0;
  height: var(--topbar-h, 40px);
  pointer-events: none;
  -webkit-app-region: drag;
}
[data-editor-menu-bar] :is(button:not([aria-disabled='true']), a, input, select, textarea, label, [role='group'], [role='radiogroup'], [role='toolbar'], [role='search'], [role='menuitem'], [tabindex]),
.app-chrome > main,
[data-radix-popper-content-wrapper],
:is([role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']) {
  -webkit-app-region: no-drag;
}
[data-editor-menu-bar] {
  padding-left: ${LIGHTS_WIDTH};
}
`;

/** Full screen has no traffic lights, so the row takes their room back. */
export const FULL_SCREEN_CSS = '[data-editor-menu-bar][data-editor-menu-bar] { padding-left: 0; }';

/** Behind another window the row's words and glyphs step back, as a Mac title bar's do. The row itself keeps its tone. */
export const BEHIND_CSS = '[data-editor-menu-bar] > * { opacity: 0.45; }';

export function isWindowLook(value: unknown): value is WindowLook {
  return typeof value === 'object' && value !== null
    && typeof (value as WindowLook).rowHidden === 'boolean' && typeof (value as WindowLook).light === 'boolean';
}

/** Runs in the preload: reports the look at start and on each change. */
export function watchWindowLook(page: Document, send: (look: WindowLook) => void): void {
  let last = '';
  const report = () => {
    const look: WindowLook = {
      rowHidden: page.querySelector(".app-chrome[data-zen='true'][data-hub-open='false']") !== null,
      light: page.documentElement.dataset.theme === 'light',
    };
    const key = JSON.stringify(look);
    if (key === last) return;
    last = key;
    send(look);
  };
  const start = () => {
    new MutationObserver(report).observe(page.documentElement, {
      subtree: true, attributes: true, attributeFilter: ['data-zen', 'data-hub-open', 'data-theme'],
    });
    // An error page replaces the app without changing an attribute.
    const root = page.getElementById('root');
    if (root !== null) new MutationObserver(report).observe(root, { childList: true });
    report();
  };
  if (page.readyState === 'loading') page.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}

export interface ChromeWindow {
  isDestroyed(): boolean;
  isFullScreen(): boolean;
  isFocused(): boolean;
  setBackgroundColor(color: string): void;
  setWindowButtonVisibility(visible: boolean): void;
  setWindowButtonPosition(position: { x: number; y: number } | null): void;
  on(event: 'enter-full-screen' | 'leave-full-screen' | 'focus' | 'blur', listener: () => void): unknown;
  readonly webContents: {
    on(event: 'dom-ready', listener: () => void): unknown;
    insertCSS(css: string): Promise<string>;
    removeInsertedCSS(key: string): Promise<void>;
    setVisualZoomLevelLimits(minimum: number, maximum: number): Promise<void>;
  };
}

/** A style that comes and goes. `forget` drops it without touching the page: a load has already taken it away. */
function removableStyle(contents: ChromeWindow['webContents'], css: string) {
  let added = null as Promise<string> | null;
  return {
    add: () => { added ??= contents.insertCSS(css); added.catch(() => undefined); },
    remove: () => {
      const style = added;
      added = null;
      void style?.then(key => contents.removeInsertedCSS(key)).catch(() => undefined);
    },
    forget: () => { added = null; },
  };
}

/** Dresses the page on every load, and follows full screen, the front window and the page's look. Returns the look's listener. */
export function attachWindowChrome(window: ChromeWindow): (look: WindowLook) => void {
  const contents = window.webContents;
  const fullScreenStyle = removableStyle(contents, FULL_SCREEN_CSS);
  const behindStyle = removableStyle(contents, BEHIND_CSS);
  let rowHidden = false;
  const showLights = () => {
    window.setWindowButtonVisibility(!rowHidden);
    // macOS puts lights that come back at its own default place.
    if (!rowHidden) window.setWindowButtonPosition({ ...TRAFFIC_LIGHTS });
  };
  contents.on('dom-ready', () => {
    void contents.insertCSS(WINDOW_CHROME_CSS).catch(() => undefined);
    fullScreenStyle.forget();
    behindStyle.forget();
    if (window.isFullScreen()) fullScreenStyle.add();
    if (!window.isFocused()) behindStyle.add();
    // A pinch belongs to the photo: the page still hears it, the window's own magnifier never does.
    void contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  });
  window.on('enter-full-screen', fullScreenStyle.add);
  window.on('leave-full-screen', () => { fullScreenStyle.remove(); showLights(); });
  window.on('blur', behindStyle.add);
  window.on('focus', behindStyle.remove);
  return (look) => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(windowBackground(look.light));
    if (look.rowHidden === rowHidden) return;
    rowHidden = look.rowHidden;
    if (!window.isFullScreen()) showLights();
  };
}

// The page's title is `• photo — GIMPshop Web` (src/lib/shell/windowTitle.ts); a run puts its progress in front.
const PAGE_APP_NAME = 'GIMPshop Web';
const MAX_TITLE_LENGTH = 120;
/** Control characters, line ends and the marks that turn text around: a photo's name could otherwise rewrite the title. */
const TITLE_NOISE = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;
const UNSAVED_MARK = /^((?:● Ready — )?(?:\d{1,3}% · )?)• /u;

/** What the window is called and whether its red button carries the unsaved dot. */
export function windowTitleParts(pageTitle: string, appName: string): { readonly title: string; readonly edited: boolean } {
  const clean = pageTitle.replace(TITLE_NOISE, '');
  const named = clean.replace(UNSAVED_MARK, '$1');
  const suffix = ` — ${PAGE_APP_NAME}`;
  const title = named.endsWith(suffix) ? named.slice(0, -suffix.length) : named.replace(PAGE_APP_NAME, appName);
  const letters = [...title.trim()];
  const short = letters.length > MAX_TITLE_LENGTH ? `${letters.slice(0, MAX_TITLE_LENGTH - 1).join('')}…` : letters.join('');
  return { title: short || appName, edited: named !== clean };
}

export interface KeyedWindow {
  isFullScreen(): boolean;
  setFullScreen(on: boolean): void;
  minimize(): void;
  close(): void;
  readonly webContents: {
    on(event: 'before-input-event', listener: (event: { preventDefault: () => void }, input: { type: string; key: string; control: boolean; meta: boolean; shift: boolean; alt: boolean; isAutoRepeat: boolean }) => void): unknown;
  };
}

/**
 * Control+Cmd+F is macOS's own key for full screen, and Control+Cmd+M is Minimize, as in Photoshop. The page would hear Cmd+F in
 * the one and repeat the last filter, and Cmd+M in the other and open Curves. Shift+Cmd+W closes the window; Cmd+W is the menu's (appMenu.ts).
 */
export function keepWindowKeys(window: KeyedWindow): void {
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.meta && !input.control && !input.alt && input.key.toLowerCase() === 'w') {
      // Held down, Cmd+W would close one photo after another, and then the window.
      if (input.isAutoRepeat) event.preventDefault();
      // The menu's row shows Shift+Cmd+W, but macOS does not run it for the key.
      else if (input.shift) { event.preventDefault(); window.close(); }
      return;
    }
    if (input.type !== 'keyDown' || !input.control || !input.meta || input.shift || input.alt) return;
    const key = input.key.toLowerCase();
    if (key !== 'f' && key !== 'm') return;
    // A held key repeats: the page must not hear the repeats either.
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (key === 'f') window.setFullScreen(!window.isFullScreen());
    // macOS has no minimised full-screen window.
    else if (!window.isFullScreen()) window.minimize();
  });
}

export interface TitledWindow {
  isDestroyed(): boolean;
  setTitle(title: string): void;
  setDocumentEdited(edited: boolean): void;
  on(event: 'page-title-updated', listener: (event: { preventDefault: () => void }, title: string) => void): unknown;
}

/**
 * The photo's name alone, as Mac windows are named in the Window menu, the Dock and Mission Control. The unsaved dot is the
 * page's word and only a picture: closing and quitting ask the page itself (`will-prevent-unload`), never this mark.
 */
export function attachWindowTitle(window: TitledWindow, appName: string): void {
  window.on('page-title-updated', (event, pageTitle) => {
    event.preventDefault();
    if (window.isDestroyed()) return;
    const { title, edited } = windowTitleParts(pageTitle, appName);
    window.setTitle(title);
    window.setDocumentEdited(edited);
  });
}
