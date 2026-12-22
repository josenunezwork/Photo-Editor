/**
 * CPU recovery snapshots are deliberately capped independently of the GPU.
 * Plain snapshots read RGBA16F as four Float32 values per pixel, so a seemingly
 * modest texture can otherwise trigger a multi-GB allocation during an autosave
 * checkpoint. Context checkpoints keep the native half bits instead (8 B/px).
 */
export const MAX_RAW_TEXTURE_SNAPSHOT_BYTES = 512 * 1024 * 1024;
