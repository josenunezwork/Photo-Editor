# ADR 0246 — Draft ADR: the context-loss checkpoint keeps RGBA16F colour as half bits

Status: draft (lane r-ckpthalf, 2026-12-08)

## Context

When the browser drops the WebGL context, the editor restores every resident texture from an in-memory
checkpoint (`ResourceManager.captureSnapshot` / `captureSnapshotAsync` and the incremental checkpoint). The
checkpoint is capped at `CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES` (384 MiB). Colour textures are RGBA16F, but the
checkpoint stored them as Float32 (`'rgba16f-float32'`, 16 B/px). A 12 MP colour texture cost 192 MB, so the cap
held two of them: a 12 MP photo with 3 full layers had no exact restore at all.

## Options

1. **Native half bits** (`'rgba16f-half'`, 8 B/px). The texture already stores binary16; keeping those bits is exact.
2. **uint8** (4 B/px). Lossy for HDR and out-of-range values; breaks the exact-restore promise. Rejected.
3. **Float32 for the active tab only.** Same 16 B/px; does not help one large document. Rejected.

## Decision

- The context checkpoint stores RGBA16F colour as `'rgba16f-half'` (`Uint16Array`). This covers the sync capture,
  the async PBO capture and the incremental checkpoint (full reads and region patches). Masks (RGBA8) and
  selections (R16F/R8) keep their native storage.
- Readback: when the context reports `IMPLEMENTATION_COLOR_READ_FORMAT/TYPE` = RGBA/HALF_FLOAT for the texture, the
  bits are read directly. Otherwise WebGL2's guaranteed RGBA/FLOAT read is used, and each strip (at most 8 MiB of
  Float32) is converted to half bits on the CPU with round-to-nearest-even.
- Restore uploads the bits with RGBA/HALF_FLOAT into an RGBA16F texture. A half snapshot refuses an RGBA8 target.
- `'rgba16f-half'` is checkpoint-only. `assertValidRawTextureSnapshot` (agent and geometry snapshots) still
  refuses it. `assertValidCheckpointTextureSnapshot` accepts it only for layer colour backed by a `Uint16Array`.
  `RESOURCE_MANAGER_SNAPSHOT_VERSION` is now 2. The checkpoint lives only in memory, so no stored data changes.
  `RAW_TEXTURE_SNAPSHOT_VERSION` stays 1 because plain snapshots are unchanged.
- The budget counts stored bytes (8 B/px for colour). The 384 MiB cap is unchanged.

## Exactness

Widening binary16 to binary32 is exact for every value: normals, denormals (which become binary32 normals), ±0,
±inf and NaN, whose payload lands in the top 10 mantissa bits. Narrowing those values back with
round-to-nearest-even gives the original bits. The unit test checks all 65,536 bit patterns and finds no
mismatch. A GPU could still canonicalise a NaN payload in its own FLOAT conversion. The direct HALF_FLOAT read
avoids that wherever the context offers it.

## Memory (4000 x 3000 = 12,000,000 px; cap 402,653,184 bytes)

| Content | Float32 (before) | Half bits (now) |
|---|---|---|
| one colour texture | 192 MB | 96 MB |
| 3 layers | 576 MB (no checkpoint) | 288 MB |
| 3 layers + 1 retained full backup | 768 MB | 384 MB (fits, 18.6 MB spare) |
| 3 layers + 1 backup + R16F selection (24 MB) | — | 408 MB (over by 5.4 MB) |
| 3 layers + selection + one RGBA8 mask (48 MB) | — | 360 MB (fits) |

The largest case now covered is four full 12 MP colour textures, for example 3 layers plus 1 retained backup.

## Not covered

- More than one retained full-size backup at 12 MP with 3 layers, or one backup plus a live selection. The
  options are to raise the cap, or to leave retained history backups beyond the newest N out of the exact
  checkpoint and trim Undo on restore. Trimming needs the restore path in CanvasView and Compositor, which another
  lane owns. This is a follow-up.
- Agent and geometry snapshots, and history tiles, keep their existing storage.
