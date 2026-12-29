import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';

// The one place that says how much memory a piece of work may take. A limit names the number that is safe in a browser
// tab and asks here; the Mac app answers from the Mac's real RAM. Working memory only: never a cap on stored data.

const GIB = 1024 ** 3;

/** The computer the browser's numbers are made for. */
const WEB_NUMBERS_RAM_BYTES = 8 * GIB;
/** Under this much RAM the Mac app keeps the browser's own numbers. */
const MIN_RAM_BYTES = 16 * GIB;
/** The other seven eighths stay with the open photo, the graphics card and the person's other programs. */
const RAM_FRACTION = 1 / 8;
/**
 * One window's page and workers together hold about 15 GiB of array buffers, whatever the Mac has; one more
 * allocation then fails, the open document's included (Electron 45, 64 GB Mac, 2026-12-28). Six leaves the editor
 * its 3 GiB of edits, a second piece of work, and room to spare.
 */
const WINDOW_CAP_BYTES = 6 * GIB;

/** The most one piece of work may take in the Mac app's window; null in a browser and on a small Mac. */
export function macWorkRoomBytes(ramBytes: number | null): number | null {
  return ramBytes === null || !(ramBytes >= MIN_RAM_BYTES) ? null : Math.min(WINDOW_CAP_BYTES, Math.floor(ramBytes * RAM_FRACTION));
}

/**
 * `webBytes` in a browser and on a small Mac. In the Mac app it grows with the RAM, up to `macWorkRoomBytes` and to
 * `most`, where a file format or a single buffer ends. Never less than `webBytes`.
 */
export function workingRoomBytes(webBytes: number, most = Infinity, ramBytes = readHostDeviceMemoryBytes()): number {
  const room = macWorkRoomBytes(ramBytes);
  if (room === null || ramBytes === null) return webBytes;
  return Math.max(webBytes, Math.min(most, room, Math.floor(webBytes * (ramBytes / WEB_NUMBERS_RAM_BYTES))));
}
