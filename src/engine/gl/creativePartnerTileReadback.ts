import { glBatchClean } from './glErrorPolicy';
import type { Texture } from './texture';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerBufferLeaseV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { createCreativePartnerTileCoverageV1, creativePartnerTileMatchesV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerTileRectV1 } from '@/lib/automation/agent/creativePartner/resources/tileCoverage';
import { isLiveHandle } from './keptGlState';
import { rememberedParameter } from './rememberedGlState';

export interface CreativePartnerTileReadbackInputV1 {
  readonly gl: WebGL2RenderingContext;
  readonly localPreview?: boolean;
  /** Native owner must hold this exact allocation stable throughout role capture. */
  readonly texture: Pick<Texture, 'handle' | 'width' | 'height' | 'format' | 'internalFormat' | 'storageMutationGeneration'>;
  readonly tile: CreativePartnerTileRectV1;
  /** Caller owns and accounts destination storage. No additional pixel buffer is allocated. */
  readonly target: CreativePartnerNativePixelsV1;
  readonly pool: CreativePartnerProofBufferPoolV1;
  readonly lease: CreativePartnerBufferLeaseV1;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}

/** One synchronous native read into caller-owned storage; neither display conversion nor proof authority.
 * READ_FRAMEBUFFER is isolated from DRAW_FRAMEBUFFER, and all pixel pack state is restored.
 *
 * R106. Returns the number of pixels the read wrote into `target` — the extent of the rectangle this
 * function issued to `readPixels`, recomputed from the capture texture's own grid — or `false` when
 * nothing was accepted. The count is deliberately never the caller's `input.tile` arithmetic: the
 * digest that tallies it must be cross-checking an independent report, not restating its own loop. */
export function readCreativePartnerNativeTileV1(input: CreativePartnerTileReadbackInputV1): number | false {
  const { tile, target, ...rest } = input;
  const result = readCreativePartnerNativeTilesV1({ ...rest, reads: [{ tile, target }] });
  return result ? result[0]! : false;
}

export interface CreativePartnerTileBatchReadbackInputV1 extends Omit<CreativePartnerTileReadbackInputV1, 'tile' | 'target'> {
  /** Disjoint caller-owned destinations, one per tile; together they fit inside `lease`. */
  readonly reads: readonly Readonly<{ tile: CreativePartnerTileRectV1; target: CreativePartnerNativePixelsV1 }>[];
}

/**
 * MAGIC1 S2. Several tiles of one capture in one synchronous call and ONE GL error scope.
 *
 * WebGL's error flags are sticky: an error any call raises stays recorded until `getError` reads it.
 * This function runs start to finish without yielding and calls nothing that reads the flag between
 * its two checks — no caller callback runs between the reads — so the single `getError` after the
 * last read observes every error any read in the batch raised, exactly as a check after each read
 * would. The flag must be clear before the batch (a pre-existing error refuses, as before), and it
 * is read FIRST after the batch, before the caller's currentness callback can run. Any error, any
 * loss of currentness and any thrown call refuses the whole batch and zeroes every destination.
 *
 * Returns one written-pixel count per read, in order (R106: each the extent this function issued),
 * or `false`.
 */
export function readCreativePartnerNativeTilesV1(input: CreativePartnerTileBatchReadbackInputV1): readonly number[] | false {
  const { gl, texture, reads, pool, lease, signal, isCurrent } = input;
  let framebuffer: WebGLFramebuffer | null = null;
  let restore: (() => void) | null = null;
  let accepted: number[] | false = false;
  const inspected: NonNullable<ReturnType<typeof inspectCreativePartnerNativePixelsV1>>[] = [];
  try {
    const width = texture.width, height = texture.height, handle = texture.handle, generation = texture.storageMutationGeneration;
    const format = texture.internalFormat;
    const storage = format === gl.RGBA16F ? 'rgba16f-float32' : format === gl.RGBA8 ? 'rgba8' : null;
    if (!storage || texture.format !== gl.RGBA || !Array.isArray(reads) || reads.length < 1) return false;
    const coverage = createCreativePartnerTileCoverageV1(width, height, input.localPreview ? width * height : undefined);
    if (!coverage) return false;
    const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, columns = Math.ceil(width / edge);
    const rects: Readonly<{ x: number; glY: number; width: number; height: number; target: CreativePartnerNativePixelsV1 }>[] = [];
    let requiredTotal = 0;
    for (const read of reads) {
      const view = inspectCreativePartnerNativePixelsV1(read?.target, storage);
      if (view) inspected.push(view);
      const tile = read?.tile;
      if (!view || !tile || !Number.isSafeInteger(tile.index) || tile.index < 0 || tile.index >= coverage.tileCount) return false;
      const x = tile.index % columns * edge, y = Math.floor(tile.index / columns) * edge;
      const tileWidth = Math.min(edge, width - x), tileHeight = Math.min(edge, height - y);
      if (!creativePartnerTileMatchesV1(tile, { index: tile.index, x, y, width: tileWidth, height: tileHeight, glY: height - y - tileHeight })) return false;
      const required = tileWidth * tileHeight * (storage === 'rgba8' ? 4 : 16);
      if (view.byteLength !== required) return false;
      requiredTotal += required;
      rects.push({ x, glY: tile.glY, width: tileWidth, height: tileHeight, target: view.pixels });
    }
    // Destinations must not overlap: a later read would otherwise overwrite an earlier tile's bytes
    // after that tile was counted.
    const spans = inspected.map(view => [view.buffer, view.byteOffset, view.byteOffset + view.byteLength] as const)
      .sort((a, b) => a[1] - b[1]);
    for (let index = 1; index < spans.length; index += 1) {
      const [buffer, start] = spans[index]!;
      if (spans.some(([other, , end], at) => at < index && other === buffer && end > start)) return false;
    }
    if (lease.byteLength < requiredTotal) return false;
    const current = () => isCurrent() && !signal.aborted && pool.isCurrent(lease) && !gl.isContextLost()
      && texture.handle === handle && texture.width === width && texture.height === height
      && texture.internalFormat === format && texture.storageMutationGeneration === generation;
    if (!current() || !isLiveHandle(handle) || !glBatchClean(gl)) return false;
    const previousFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
    const packFields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
    const previousPack = packFields.map(field => rememberedParameter(gl, field) as number);
    framebuffer = gl.createFramebuffer();
    if (!framebuffer) return false;
    restore = () => {
      for (let i = 0; i < packFields.length; i += 1) gl.pixelStorei(packFields[i]!, previousPack[i]!);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousFramebuffer);
    };
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, handle, 0);
    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    for (const field of packFields) gl.pixelStorei(field, field === gl.PACK_ALIGNMENT ? 1 : 0);
    const type = storage === 'rgba8' ? gl.UNSIGNED_BYTE : gl.FLOAT;
    // No callback, await or flag read between these reads: the error check below covers them all.
    for (const rect of rects) gl.readPixels(rect.x, rect.glY, rect.width, rect.height, gl.RGBA, type, rect.target);
    // The pixels written are those of each issued rectangle. A zero product is unreachable — the tile
    // grid only exists for an extent `creativePartnerProofExtentIsValidV1` accepted — so the zero-fill
    // below still reads correctly against a falsy `accepted`.
    accepted = gl.getError() === gl.NO_ERROR && current() ? rects.map(rect => rect.width * rect.height) : false;
  } catch { accepted = false; }
  finally {
    try { restore?.(); if (framebuffer) gl.deleteFramebuffer(framebuffer); }
    catch { accepted = false; }
    if (!accepted) {
      // Never leave failed/stale readback bytes consumable by an unwary caller.
      for (const view of inspected) {
        try { new Uint8Array(view.buffer, view.byteOffset, view.byteLength).fill(0); } catch { /* A detached destination already has no readable bytes. */ }
      }
    }
  }
  return accepted;
}
