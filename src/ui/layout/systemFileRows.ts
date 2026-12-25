import type { DesktopMenuCommand } from '@/lib/platform/host/desktopBridgeContract';

/** A File row only the Mac's own menu bar has: a recent photo, Share, Show in Finder. */
export interface SystemFileRow extends Pick<DesktopMenuCommand, 'id' | 'label' | 'enabled' | 'folder'> {
  /** Waits for the full-size photo, as exporting it does. */
  readonly needsFullPhoto?: boolean;
  readonly run: () => void;
}

/** The submenu recent work stands in; the Dock's menu shows the same rows. */
export const OPEN_RECENT_FOLDER = 'Open Recent';

let rows: readonly SystemFileRow[] = [];
let listener = null as (() => void) | null;

export const systemFileRows = {
  get: () => rows,
  publish: (next: readonly SystemFileRow[]) => { rows = next; listener?.(); },
  /** One menu bar, so one listener. */
  listen: (next: () => void) => { listener = next; return () => { if (listener === next) listener = null; }; },
};
