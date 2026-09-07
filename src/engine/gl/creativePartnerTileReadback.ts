import type { Texture } from './texture';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerBufferLeaseV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from '@/lib/automation/agent/creativePartner/resources/proofBufferPool';
import { createCreativePartnerTileCoverageV1, creativePartnerTileMatchesV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerTileRectV1 } from '@/lib/automation/agent/creativePartner/resources/tileCoverage';

export interface CreativePartnerTileReadbackInputV1 {
  readonly gl: WebGL2RenderingContext;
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
  const { gl, texture, target, pool, lease, signal, isCurrent } = input;
  let framebuffer: WebGLFramebuffer | null = null;
  let restore: (() => void) | null = null;
  let accepted: number | false = false;
  let inspected: ReturnType<typeof inspectCreativePartnerNativePixelsV1> = null;
  try {
    const width = texture.width, height = texture.height, handle = texture.handle, generation = texture.storageMutationGeneration;
    const format = texture.internalFormat;
    const storage = format === gl.RGBA16F ? 'rgba16f-float32' : format === gl.RGBA8 ? 'rgba8' : null;
    if (!storage || texture.format !== gl.RGBA) return false;
    inspected = inspectCreativePartnerNativePixelsV1(target, storage);
    const coverage = createCreativePartnerTileCoverageV1(width, height), tile = input.tile;
    if (!coverage || !Number.isSafeInteger(tile.index) || tile.index < 0 || tile.index >= coverage.tileCount) return false;
    const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, columns = Math.ceil(width / edge);
    const x = tile.index % columns * edge, y = Math.floor(tile.index / columns) * edge;
    const tileWidth = Math.min(edge, width - x), tileHeight = Math.min(edge, height - y);
    if (!creativePartnerTileMatchesV1(tile, { index: tile.index, x, y, width: tileWidth, height: tileHeight, glY: height - y - tileHeight })) return false;
    const required = tileWidth * tileHeight * (storage === 'rgba8' ? 4 : 16);
    if (!inspected || inspected.byteLength !== required || lease.byteLength < required) return false;
    const current = () => isCurrent() && !signal.aborted && pool.isCurrent(lease) && !gl.isContextLost()
      && texture.handle === handle && texture.width === width && texture.height === height
      && texture.internalFormat === format && texture.storageMutationGeneration === generation;
    if (!current() || !gl.isTexture(handle) || gl.getError() !== gl.NO_ERROR) return false;
    const previousFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
    const packFields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_PIXELS, gl.PACK_SKIP_ROWS];
    const previousPack = packFields.map(field => gl.getParameter(field) as number);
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
    gl.readPixels(x, tile.glY, tileWidth, tileHeight, gl.RGBA, storage === 'rgba8' ? gl.UNSIGNED_BYTE : gl.FLOAT, target);
    // The pixels written are those of the issued rectangle. A zero product is unreachable — the tile
    // grid only exists for an extent `creativePartnerProofExtentIsValidV1` accepted — so the zero-fill
    // below still reads correctly against a falsy `accepted`.
    accepted = current() && gl.getError() === gl.NO_ERROR ? tileWidth * tileHeight : false;
  } catch { accepted = false; }
  finally {
    try { restore?.(); if (framebuffer) gl.deleteFramebuffer(framebuffer); }
    catch { accepted = false; }
    if (!accepted && inspected) {
      // Never leave failed/stale readback bytes consumable by an unwary caller.
      try { new Uint8Array(inspected.buffer, inspected.byteOffset, inspected.byteLength).fill(0); } catch { /* A detached destination already has no readable bytes. */ }
    }
  }
  return accepted;
}
