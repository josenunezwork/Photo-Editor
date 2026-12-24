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
  setBackgroundColor(color: string): void;
  setWindowButtonVisibility(visible: boolean): void;
  setWindowButtonPosition(position: { x: number; y: number } | null): void;
  on(event: 'enter-full-screen' | 'leave-full-screen', listener: () => void): unknown;
  readonly webContents: {
    on(event: 'dom-ready', listener: () => void): unknown;
    insertCSS(css: string): Promise<string>;
    removeInsertedCSS(key: string): Promise<void>;
    setVisualZoomLevelLimits(minimum: number, maximum: number): Promise<void>;
  };
}

/** Dresses the page on every load, and follows full screen and the page's look. Returns the look's listener. */
export function attachWindowChrome(window: ChromeWindow): (look: WindowLook) => void {
  const contents = window.webContents;
  let fullScreenStyle = null as Promise<string> | null;
  let rowHidden = false;
  const showLights = () => {
    window.setWindowButtonVisibility(!rowHidden);
    // macOS puts lights that come back at its own default place.
    if (!rowHidden) window.setWindowButtonPosition({ ...TRAFFIC_LIGHTS });
  };
  const enter = () => { fullScreenStyle ??= contents.insertCSS(FULL_SCREEN_CSS); fullScreenStyle.catch(() => undefined); };
  const leave = () => {
    const style = fullScreenStyle;
    fullScreenStyle = null;
    void style?.then(key => contents.removeInsertedCSS(key)).catch(() => undefined);
    showLights();
  };
  contents.on('dom-ready', () => {
    void contents.insertCSS(WINDOW_CHROME_CSS).catch(() => undefined);
    fullScreenStyle = null;
    if (window.isFullScreen()) enter();
    // A pinch belongs to the photo: the page still hears it, the window's own magnifier never does.
    void contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  });
  window.on('enter-full-screen', enter);
  window.on('leave-full-screen', leave);
  return (look) => {
    if (window.isDestroyed()) return;
    window.setBackgroundColor(windowBackground(look.light));
    if (look.rowHidden === rowHidden) return;
    rowHidden = look.rowHidden;
    if (!window.isFullScreen()) showLights();
  };
}
