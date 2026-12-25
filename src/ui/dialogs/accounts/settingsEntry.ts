// One step to Accounts on desktop: the native app menu's Settings… item (Cmd+,) and the in-page Cmd+, both open
// Preferences on Accounts. Kept free of the Accounts dialog so the header can load it cheaply.

import { useEffect, useRef } from 'react';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import type { PlatformHost } from '@/lib/platform/host/platformHost';

/** The window event the desktop shell's Settings… item dispatches (same string as desktop/src/main.ts). */
export const OPEN_SETTINGS_EVENT = 'gimpshop-open-settings';

export function isDesktopAccountsHost(host: Pick<PlatformHost, 'keys' | 'accounts'>): boolean {
  return Boolean(host.keys) || Boolean(host.accounts);
}

/** The name in the app header: the desktop app is `APP_SHORT_NAME`. */
export function appHeaderName(host: Pick<PlatformHost, 'keys' | 'accounts'>): string {
  return isDesktopAccountsHost(host) ? APP_SHORT_NAME : APP_NAME;
}

/** Calls `onOpen` for the shell's Settings… item and, on desktop only, for Cmd+, in the page. */
export function useOpenSettingsEvent(onOpen: () => void, desktop: boolean): void {
  const latest = useRef(onOpen);
  latest.current = onOpen;
  useEffect(() => {
    const open = () => latest.current();
    const key = (event: KeyboardEvent) => {
      if (!desktop || event.key !== ',' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open();
    };
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    window.addEventListener('keydown', key);
    return () => { window.removeEventListener(OPEN_SETTINGS_EVENT, open); window.removeEventListener('keydown', key); };
  }, [desktop]);
}

/**
 * Shown text on desktop. Display only: the registered label and the command id stay the web app’s, and the Cmd+, binding
 * stays. Preferences… shows no key there because Cmd+, opens Accounts on desktop (useOpenSettingsEvent).
 */
export function displayMenuItems<T extends { label?: string; shortcut?: string }>(items: T[], desktop: boolean): T[] {
  if (!desktop) return items;
  return items.map(item => (
    item.label === `About ${APP_NAME}` ? { ...item, label: `About ${APP_SHORT_NAME}` }
      : item.label === 'Preferences…' && item.shortcut ? { ...item, shortcut: undefined }
        : item
  ));
}

/** The Keyboard Shortcuts row for Cmd+, on desktop names the screen the key opens there: Power, not Preferences. */
export function displayShortcutSections<T extends { rows: readonly { action: string }[] }>(sections: T[], desktop: boolean): T[] {
  if (!desktop) return sections;
  return sections.map(section => (
    section.rows.some(row => row.action === 'Preferences')
      ? { ...section, rows: section.rows.map(row => (row.action === 'Preferences' ? { ...row, action: 'Power' } : row)) }
      : section
  ));
}
