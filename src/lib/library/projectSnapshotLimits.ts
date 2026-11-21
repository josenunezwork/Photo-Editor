/**
 * Editable-capture logical budget before offering a flattened snapshot.
 * Streaming encodes one layer at a time, so large photos can remain editable.
 */
export const MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES = 640 * 1024 * 1024;
