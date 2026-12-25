import { create } from 'zustand';

import { deviceNeverHadLibrary } from '@/lib/library/firstRunDevice';

/** The day of the first row of `WHATS_NEW` (`src/ui/whatsNew/whatsNewTable.tsx`), which start-up may not load. The compiler holds the two together. */
export const WHATS_NEW_DAY = '2026-12-25';

const SEEN_KEY = 'gimpshop:whatsNewSeen';

function rememberSeen(): void {
  try { localStorage.setItem(SEEN_KEY, WHATS_NEW_DAY); } catch { /* Unwritable storage reads as seen. */ }
}

/** The newest day the person has looked at, on this device; '' before their first look. To someone new nothing is news. */
function readSeenDay(): string {
  try {
    const seen = localStorage.getItem(SEEN_KEY);
    if (seen !== null) return seen;
    if (!deviceNeverHadLibrary()) return '';
    rememberSeen();
  } catch { /* As seen: without storage the mark would come back on every visit. */ }
  return WHATS_NEW_DAY;
}

interface WhatsNewState {
  readonly open: boolean;
  readonly seenDay: string;
  readonly setOpen: (open: boolean) => void;
}

/** Whether What's New is asked for, and up to which day it was read. Opening it once clears the mark at Help and the line on Start. */
export const useWhatsNewStore = create<WhatsNewState>((set) => ({
  open: false,
  seenDay: readSeenDay(),
  setOpen: (open) => {
    if (open) rememberSeen();
    set(open ? { open, seenDay: WHATS_NEW_DAY } : { open });
  },
}));

export const useHasUnseenNews = (): boolean => useWhatsNewStore((state) => state.seenDay < WHATS_NEW_DAY);
