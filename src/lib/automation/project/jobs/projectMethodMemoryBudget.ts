import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

/** Under this much RAM the Mac app keeps the browser's own numbers. */
const MIN_RAM_BYTES = 16 * GIB;
/** The same share of RAM an open document may grow to (`DESKTOP_ADMISSION_RAM_FRACTION`). */
const RAM_FRACTION = 1 / 8;
/**
 * One window's page and workers together hold about 14.5 GiB of array buffers, whatever the Mac has; one more
 * allocation then fails, the open document's included (Electron 45, 64 GB Mac, 2026-12-23). Six leaves the editor
 * its 3 GiB of edits, Keep All its own allowance, and room to spare.
 */
const CAP_BYTES = 6 * GIB;
/** Free space the window must have while photos are made side by side; with less, their results are not trusted. */
export const PROJECT_WORK_SLACK_BYTES = 512 * MIB;
/** One buffer stays well under the allocator's own limit for a single block. */
const PROBE_BLOCK_BYTES = 256 * MIB;

/** One allowance for a run's working photos and its waiting results together. */
export interface ProjectWorkBudget {
  readonly byteLimit: number;
  /** False when the window cannot hold this many more bytes now. */
  readonly hasRoom: (bytes: number) => boolean;
}

/** The Mac app's budget for project work, from the Mac's real RAM; null in a browser and on a small Mac. */
export function projectWorkBudgetBytes(ramBytes: number | null): number | null {
  return ramBytes === null || !(ramBytes >= MIN_RAM_BYTES) ? null : Math.min(CAP_BYTES, Math.floor(ramBytes * RAM_FRACTION));
}

/**
 * Asks the allocator itself: no page API reports what the workers hold. The blocks are never written, so they cost no
 * RAM, and `transfer(0)` gives them back at once; a dropped buffer would hold its share until the next collection.
 */
function windowHasRoom(bytes: number): boolean {
  type Block = ArrayBuffer & { transfer?: (byteLength: number) => ArrayBuffer };
  if (typeof (ArrayBuffer.prototype as Block).transfer !== 'function') return true;
  const blocks: Block[] = [];
  try {
    for (let left = bytes; left > 0; left -= PROBE_BLOCK_BYTES) blocks.push(new ArrayBuffer(Math.min(left, PROBE_BLOCK_BYTES)));
    return true;
  } catch {
    return false;
  } finally {
    for (const block of blocks) block.transfer!(0);
  }
}

export function hostProjectWorkBudget(): ProjectWorkBudget | null {
  const byteLimit = projectWorkBudgetBytes(readHostDeviceMemoryBytes());
  return byteLimit === null ? null : { byteLimit, hasRoom: windowHasRoom };
}
