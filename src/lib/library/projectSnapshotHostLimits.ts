// Apart from `projectSnapshotLimits` on purpose: every worker loads that file, and the host's RAM is read only here.
import { readHostDeviceMemoryBytes } from '@/lib/platform/deviceMemoryBudget';
import { macWorkRoomBytes, workingRoomBytes } from '@/lib/platform/workingRoom';
import { MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES, MAX_PROJECT_SNAPSHOT_RECORD_BYTES } from './projectSnapshotLimits';

/**
 * Per-snapshot logical ceiling in the desktop app on computers with 16 GB of memory or more.
 * Each raster plane is stored as its own CAS entry and streamed one at a time on save and reopen,
 * so a 2 GiB layered photo (such as 50 MP with 5–8 layers) never holds all layers in memory at once.
 */
const MAX_MAC_PROJECT_SNAPSHOT_RECORD_BYTES = 2 * 1024 * 1024 * 1024;

/** Transient working-memory limit for editable snapshot capture: 640 MiB on web/8 GB, scaled by RAM on >= 16 GB desktop. */
export function editableSnapshotTransientLimitBytes(ramBytes: number | null): number {
  return workingRoomBytes(MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES, undefined, ramBytes);
}

/** Per-snapshot logical limit: 1 GiB on web/8 GB, up to 2 GiB on >= 16 GB desktop. */
export function projectSnapshotRecordLimitBytes(ramBytes: number | null): number {
  return workingRoomBytes(MAX_PROJECT_SNAPSHOT_RECORD_BYTES, MAX_MAC_PROJECT_SNAPSHOT_RECORD_BYTES, ramBytes);
}

/**
 * The largest editable photo this device stores with its layers. Where the save streams one plane at a time (the Mac app
 * with 16 GB or more), only the record's own limit counts; elsewhere the whole picture is in memory at once.
 */
export function maxEditableSnapshotBytes(): number {
  const ramBytes = readHostDeviceMemoryBytes();
  return macWorkRoomBytes(ramBytes) !== null ? projectSnapshotRecordLimitBytes(ramBytes) : MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES;
}

/**
 * Whether an editable look result for `source` at `output` exceeds this device's editable-snapshot limit even for a
 * single-layer original (hidden original + native-size subject + subject mask + output background/composite/shadow).
 */
export function projectPhotoExceedsEditableLimit(
  source: { readonly width: number; readonly height: number },
  output: { readonly width: number; readonly height: number },
  hasShadow = false,
  limit = maxEditableSnapshotBytes(),
): boolean {
  const sourcePixels = source.width * source.height;
  const outputPixels = output.width * output.height;
  const resultBytes = sourcePixels * 12 + outputPixels * (hasShadow ? 16 : 8);
  const originalBytes = sourcePixels * 8;
  return Math.max(resultBytes, originalBytes) > limit;
}
