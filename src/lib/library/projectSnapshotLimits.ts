import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';

/**
 * Editable-capture logical budget before offering a flattened snapshot.
 * Streaming encodes one layer at a time, so large photos can remain editable.
 * It counts the 8-bit pictures only: 16-bit copies never decide whether a photo keeps its layers.
 */
export const MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 640 * 1024 * 1024;

/** Per-snapshot logical ceiling (supports 50–100+ MP editable captures). */
export const MAX_PROJECT_SNAPSHOT_RECORD_BYTES = 1024 * 1024 * 1024;

const MAX_DESKTOP_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 2 * 1024 * 1024 * 1024;
const DESKTOP_RECORD_HEADROOM_BYTES = 256 * 1024 * 1024;

/**
 * Editable-capture logical budget for this host: 640 MiB on the web, and scaled with the Mac's real RAM in the desktop
 * app (up to 2 GiB on 32+ GiB Macs) so 50+ MP originals stay editable when the machine has room.
 */
export function maxEditableSnapshotTransientBytes(): number {
  const hostMemory = readHostDeviceMemoryBytes();
  if (hostMemory === null) return MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES;
  return Math.max(
    MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES,
    Math.min(Math.floor(hostMemory / 16), MAX_DESKTOP_EDITABLE_SNAPSHOT_TRANSIENT_BYTES),
  );
}

/** Per-snapshot logical ceiling, raised alongside `maxEditableSnapshotTransientBytes` on desktop. */
export function maxProjectSnapshotRecordBytes(): number {
  return Math.max(MAX_PROJECT_SNAPSHOT_RECORD_BYTES, maxEditableSnapshotTransientBytes() + DESKTOP_RECORD_HEADROOM_BYTES);
}

/**
 * Whether an editable look result for `source` at `output` exceeds this device's editable-snapshot limit even for a
 * single-layer original (hidden original + native-size subject + subject mask + output background/composite/shadow).
 */
export function projectPhotoExceedsEditableLimit(
  source: { readonly width: number; readonly height: number },
  output: { readonly width: number; readonly height: number },
  hasShadow = false,
  limit = maxEditableSnapshotTransientBytes(),
): boolean {
  const sourcePixels = source.width * source.height;
  const outputPixels = output.width * output.height;
  const resultBytes = sourcePixels * 12 + outputPixels * (hasShadow ? 16 : 8);
  const originalBytes = sourcePixels * 8;
  return Math.max(resultBytes, originalBytes) > limit;
}
