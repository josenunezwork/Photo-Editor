// One step to Accounts on desktop: the native app menu's Settings… item (Cmd+,) and the in-page Cmd+, both open
// Preferences on Accounts. Kept free of the Accounts dialog so the header can load it cheaply.

import { useEffect, useRef } from 'react';
import type { PlatformHost } from '@/lib/platform/host/platformHost';

/** The window event the desktop shell's Settings… item dispatches (same string as desktop/src/main.ts). */
export const OPEN_SETTINGS_EVENT = 'gimpshop-open-settings';

export function isDesktopAccountsHost(host: Pick<PlatformHost, 'keys' | 'accounts'>): boolean {
  return Boolean(host.keys) || Boolean(host.accounts);
}

/** The name in the app header: the desktop app is just "GIMPshop". */
export function appHeaderName(host: Pick<PlatformHost, 'keys' | 'accounts'>): string {
  return isDesktopAccountsHost(host) ? 'GIMPshop' : 'GIMPshop Web';
}

/** A quiet first-run line for Start (see the lane report's UI request). */
export const setupAccountsHint = Object.freeze({ text: 'Ask and Automate need an AI tool or an API key.', action: 'Set up…' });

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
 * Shown text on desktop. Display only: the pinned label and command id stay "About GIMPshop Web", and the Cmd+, binding
 * stays. Preferences… shows no key there because Cmd+, opens Accounts on desktop (useOpenSettingsEvent).
 */
export function displayMenuItems<T extends { label?: string; shortcut?: string }>(items: T[], desktop: boolean): T[] {
  if (!desktop) return items;
  return items.map(item => (
    item.label === 'About GIMPshop Web' ? { ...item, label: 'About GIMPshop' }
      : item.label === 'Preferences…' && item.shortcut ? { ...item, shortcut: undefined }
        : item
  ));
}

/** The Keyboard Shortcuts row for Cmd+, on desktop names the dialog the key opens there: Accounts, not Preferences. */
export function displayShortcutSections<T extends { rows: readonly { action: string }[] }>(sections: T[], desktop: boolean): T[] {
  if (!desktop) return sections;
  return sections.map(section => (
    section.rows.some(row => row.action === 'Preferences')
      ? { ...section, rows: section.rows.map(row => (row.action === 'Preferences' ? { ...row, action: 'Accounts' } : row)) }
      : section
  ));
}
