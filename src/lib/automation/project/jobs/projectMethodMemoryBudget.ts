import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { macWorkRoomBytes } from '@/lib/platform/workingRoom';

const MIB = 1024 ** 2;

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
  const byteLimit = macWorkRoomBytes(readHostDeviceMemoryBytes());
  return byteLimit === null ? null : { byteLimit, hasRoom: windowHasRoom };
}
