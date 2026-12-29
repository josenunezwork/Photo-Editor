/**
 * Editable-capture logical budget before offering a flattened snapshot.
 * Streaming encodes one layer at a time, so large photos can remain editable.
 * It counts the 8-bit pictures only: 16-bit copies never decide whether a photo keeps its layers.
 */
export const MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 640 * 1024 * 1024;

/** Per-snapshot logical ceiling in browsers and 8 GB devices (supports 50–100+ MP single-layer editable captures). */
export const MAX_PROJECT_SNAPSHOT_RECORD_BYTES = 1024 * 1024 * 1024;

/**
 * Per-snapshot logical ceiling in the desktop app on computers with 16 GB of memory or more.
 * Each raster plane is stored as its own CAS entry and streamed one at a time on save and reopen,
 * so a 2 GiB layered photo (such as 50 MP with 5–8 layers) never holds all layers in memory at once.
 */
export const MAX_MAC_PROJECT_SNAPSHOT_RECORD_BYTES = 2 * 1024 * 1024 * 1024;

const GIB = 1024 ** 3;
const WEB_NUMBERS_RAM_BYTES = 8 * GIB;
const MIN_MAC_RAM_BYTES = 16 * GIB;
const MAC_RAM_FRACTION = 1 / 8;
const MAC_WINDOW_CAP_BYTES = 6 * GIB;

/**
 * Working-memory room matching `workingRoomBytes` (cx/mb-u5-macunbound): browsers and 8 GB machines keep `webBytes`;
 * desktop hosts with 16 GB+ scale with RAM up to `most` and the 6 GiB window cap. Pure and worker-safe.
 */
export function snapshotWorkingRoomBytes(webBytes: number, ramBytes: number | null, most = Infinity): number {
  if (ramBytes === null || !(ramBytes >= MIN_MAC_RAM_BYTES)) return webBytes;
  const room = Math.min(MAC_WINDOW_CAP_BYTES, Math.floor(ramBytes * MAC_RAM_FRACTION));
  return Math.max(webBytes, Math.min(most, room, Math.floor(webBytes * (ramBytes / WEB_NUMBERS_RAM_BYTES))));
}

/** True when the desktop host has enough RAM (>= 16 GB) to stream large layered snapshots beyond browser defaults. */
export function hasExpandedSnapshotRoom(ramBytes: number | null): boolean {
  return ramBytes !== null && ramBytes >= MIN_MAC_RAM_BYTES;
}

/** Transient working-memory limit for editable snapshot capture: 640 MiB on web/8 GB, scaled by RAM on >= 16 GB desktop. */
export function editableSnapshotTransientLimitBytes(ramBytes: number | null): number {
  return snapshotWorkingRoomBytes(MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES, ramBytes);
}

/** Per-snapshot logical limit: 1 GiB on web/8 GB, up to 2 GiB on >= 16 GB desktop. */
export function projectSnapshotRecordLimitBytes(ramBytes: number | null): number {
  return snapshotWorkingRoomBytes(MAX_PROJECT_SNAPSHOT_RECORD_BYTES, ramBytes, MAX_MAC_PROJECT_SNAPSHOT_RECORD_BYTES);
}
