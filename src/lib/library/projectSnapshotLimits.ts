/**
 * Editable-capture logical budget before offering a flattened snapshot.
 * Streaming encodes one layer at a time, so large photos can remain editable.
 * It counts the 8-bit pictures only: 16-bit copies never decide whether a photo keeps its layers.
 */
export const MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 640 * 1024 * 1024;

/** Per-snapshot logical ceiling in browsers and 8 GB devices (supports 50–100+ MP single-layer editable captures). */
export const MAX_PROJECT_SNAPSHOT_RECORD_BYTES = 1024 * 1024 * 1024;
