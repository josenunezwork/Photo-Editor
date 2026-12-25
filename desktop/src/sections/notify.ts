// The `notify` section: system notifications, and run progress on the Dock badge and a menu-bar item.
//
// - `show`: an Electron `Notification`. A click brings the app window forward and sends `notify.clicked`
//   with the tag. A second notice with the same tag replaces the first.
// - `progress`: `{ done, total, held }` sets the Dock badge (the held count while any photo is held, else
//   how many remain) and a menu-bar item whose title reads `640 of 3,600 · 2 need you` and whose menu has
//   Show Window, that line and Quit GIMPshop, and fills a bar on the Dock icon. `null` clears them. All are also cleared when the app window
//   closes and when the app quits, so a crashed or closed run never leaves a stale badge. A hidden window
//   is not closed, so the item stays while the window is hidden and is the way back to it.
//
// Text is counts only. The item has no icon, so no image is shipped: macOS shows the title alone.

import { app, Menu, Notification, Tray, nativeImage } from 'electron';

import type { DesktopProgress } from '../../../src/lib/platform/host/desktopBridgeContract';
import type { AppWindowLike, DesktopSection, SectionContext } from '../ipcRouter';
import { APP_SHORT_NAME } from '../../../src/lib/brand';

/** Notices kept so a click can be answered and a same-tag notice can replace its predecessor. */
export const MAX_LIVE_NOTICES = 32;

export function badgeText(progress: DesktopProgress): string {
  if (progress.held > 0) return String(progress.held);
  const remaining = progress.total - progress.done;
  return remaining > 0 ? String(remaining) : '';
}

const count = (value: number): string => value.toLocaleString('en-US');

/** `640 of 3,600`, then `· 1 needs you` / `· 2 need you` while photos are held. */
export function progressLabel(progress: DesktopProgress): string {
  const base = `${count(progress.done)} of ${count(progress.total)}`;
  if (progress.held <= 0) return base;
  return `${base} · ${count(progress.held)} ${progress.held === 1 ? 'needs' : 'need'} you`;
}

export function trayTitle(progress: DesktopProgress): string {
  return progressLabel(progress);
}

function focusWindow(window: AppWindowLike | null): void {
  if (window === null || window.isDestroyed()) return;
  try {
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  } catch { /* A window that closed under us has nothing to focus. */ }
}

export function createSection(context: SectionContext): DesktopSection {
  const notices = new Map<string, InstanceType<typeof Notification>>();
  let tray = null as InstanceType<typeof Tray> | null;
  let watching = null as AppWindowLike | null;

  /** The bar on the Dock icon; -1 takes it away. */
  const setBar = (fraction: number): void => {
    const window = context.getWindow() as (AppWindowLike & { setProgressBar?: (fraction: number) => void }) | null;
    if (window !== null && !window.isDestroyed()) window.setProgressBar?.(fraction);
  };
  const clearProgress = (): void => {
    setBar(-1);
    try { app.dock?.setBadge(''); } catch { /* No Dock on this system. */ }
    if (tray !== null) {
      try { tray.destroy(); } catch { /* Already gone. */ }
      tray = null;
    }
  };
  const closeNotices = (): void => {
    for (const notice of notices.values()) {
      try { notice.close(); } catch { /* Already dismissed. */ }
    }
    notices.clear();
  };
  const watchWindow = (): void => {
    const window = context.getWindow() as (AppWindowLike & { once?: (event: string, fn: () => void) => unknown }) | null;
    if (window === null || window === watching || typeof window.once !== 'function') return;
    watching = window;
    window.once('closed', () => { watching = null; clearProgress(); closeNotices(); });
  };

  const show = ({ title, body, tag }: { readonly title: string; readonly body: string; readonly tag: string }): null => {
    if (!Notification.isSupported()) return null;
    const previous = notices.get(tag);
    if (previous !== undefined) {
      notices.delete(tag);
      try { previous.close(); } catch { /* Already dismissed. */ }
    }
    if (notices.size >= MAX_LIVE_NOTICES) {
      const oldest = notices.keys().next().value;
      if (oldest !== undefined) {
        try { notices.get(oldest)?.close(); } catch { /* Already dismissed. */ }
        notices.delete(oldest);
      }
    }
    const notice = new Notification({ title, body });
    notice.on('click', () => {
      focusWindow(context.getWindow());
      context.emit('notify.clicked', { tag });
    });
    notice.on('close', () => { if (notices.get(tag) === notice) notices.delete(tag); });
    notices.set(tag, notice);
    notice.show();
    return null;
  };

  const progress = (value: DesktopProgress | null): null => {
    if (value === null) { clearProgress(); return null; }
    watchWindow();
    try { app.dock?.setBadge(badgeText(value)); } catch { /* No Dock on this system. */ }
    setBar(value.total > 0 ? value.done / value.total : -1);
    const label = progressLabel(value);
    const template = [
      { label: 'Show Window', click: () => focusWindow(context.getWindow()) },
      { type: 'separator' as const },
      { label, enabled: false },
      { type: 'separator' as const },
      { label: `Quit ${APP_SHORT_NAME}`, click: () => app.quit() },
    ];
    try {
      if (tray === null) tray = new Tray(nativeImage.createEmpty());
      tray.setTitle(trayTitle(value));
      tray.setToolTip(`${APP_SHORT_NAME}: ${label}`);
      tray.setContextMenu(Menu.buildFromTemplate(template));
    } catch { /* A shell without a menu bar still shows the badge. */ }
    return null;
  };

  return {
    handlers: {
      'notify.show': show,
      'notify.progress': progress,
    },
    stop: () => { clearProgress(); closeNotices(); },
    // Progress shown and cleared through the real Dock and menu bar leaves no item behind.
    smoke: () => {
      progress({ done: 1, total: 2, held: 0 });
      const shown = tray !== null;
      progress(null);
      return { progressShownAndCleared: shown && tray === null };
    },
  };
}
