/**
 * Tile bookkeeping for demand-paged stroke backups. A backup starts as an empty texture
 * the size of its source; a tile is copied from the source only just before the first
 * write that would change it (or the first read that needs it), so pointer-down on a
 * 24–50 MP drawable copies nothing. The Compositor owns the entries and decides when to
 * page in; this module only knows the tile grid and the blit.
 */
import type { DrawableKind } from './Compositor';
import type { Texture } from './gl/texture';

/** Tile edge in texels. The index maths below shifts by 8, so this must stay 256. */
const TILE_SIZE = 256;

export interface LazyBackupEntry {
  readonly sourceId: string;
  readonly kind: DrawableKind;
  /** Set for a copy History already holds, made again after an Undo or Redo (`layerExchange.ts`). */
  readonly held?: true;
  readonly width: number;
  readonly height: number;
  readonly tilesX: number;
  readonly tilesY: number;
  /** 1 once the backup holds the source's pre-write texels for that tile. */
  readonly copiedTiles: Uint8Array;
  /** 1 once the source tile has been written since the backup began. */
  readonly dirtyTiles: Uint8Array;
}

export function createLazyBackupEntry(sourceId: string, kind: DrawableKind, width: number, height: number): LazyBackupEntry {
  const tilesX = Math.max(1, Math.ceil(width / TILE_SIZE));
  const tilesY = Math.max(1, Math.ceil(height / TILE_SIZE));
  return {
    sourceId,
    kind,
    width,
    height,
    tilesX,
    tilesY,
    copiedTiles: new Uint8Array(tilesX * tilesY),
    dirtyTiles: new Uint8Array(tilesX * tilesY),
  };
}

/** Calls `visit` with the index of every tile a top-left rect touches, clipped to the drawable. */
export function forEachLazyBackupTile(
  entry: LazyBackupEntry,
  x: number,
  y: number,
  width: number,
  height: number,
  visit: (tileIndex: number) => void,
): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(entry.width, Math.ceil(x + width));
  const y1 = Math.min(entry.height, Math.ceil(y + height));
  if (x1 <= x0 || y1 <= y0) return;
  const tx0 = x0 >>> 8;
  const tx1 = (x1 - 1) >>> 8;
  const ty0 = y0 >>> 8;
  const ty1 = (y1 - 1) >>> 8;
  for (let ty = ty0; ty <= ty1; ty += 1) {
    const row = ty * entry.tilesX;
    for (let tx = tx0; tx <= tx1; tx += 1) visit(row + tx);
  }
}

/**
 * Copies every tile whose `tiles` byte equals `matchValue` from `source` to `destination`,
 * one blit per horizontal run. Tile rows are top-down; GL rows are bottom-up. The caller
 * saves and restores framebuffer bindings and disables the scissor test.
 */
export function blitLazyBackupTileRuns(
  gl: WebGL2RenderingContext,
  source: Texture,
  destination: Texture,
  width: number,
  height: number,
  tilesX: number,
  tilesY: number,
  tiles: Uint8Array,
  matchValue: number,
): void {
  const readFbo = gl.createFramebuffer();
  const drawFbo = gl.createFramebuffer();
  if (!readFbo || !drawFbo) {
    if (readFbo) gl.deleteFramebuffer(readFbo);
    if (drawFbo) gl.deleteFramebuffer(drawFbo);
    throw new Error('Unable to allocate framebuffers for lazy stroke backup.');
  }
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, readFbo);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source.handle, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, drawFbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, destination.handle, 0);
    for (let ty = 0; ty < tilesY; ty += 1) {
      const rowBase = ty * tilesX;
      const y0 = ty * TILE_SIZE;
      const th = Math.min(TILE_SIZE, height - y0);
      const glY = height - (y0 + th);
      let tx = 0;
      while (tx < tilesX) {
        if (tiles[rowBase + tx] !== matchValue) {
          tx += 1;
          continue;
        }
        const startTx = tx;
        while (tx < tilesX && tiles[rowBase + tx] === matchValue) {
          tx += 1;
        }
        const x0 = startTx * TILE_SIZE;
        const x1 = Math.min(width, tx * TILE_SIZE);
        gl.blitFramebuffer(x0, glY, x1, glY + th, x0, glY, x1, glY + th, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
    }
  } finally {
    gl.deleteFramebuffer(readFbo);
    gl.deleteFramebuffer(drawFbo);
  }
}

/** The copies still filled from `sourceId`: all, or those of one drawable, or with `strokes` only those of a brush stroke. */
export function lazyBackupsOf(
  entries: ReadonlyMap<string, LazyBackupEntry> | undefined, sourceId: string, kind?: DrawableKind, strokes = false,
): string[] {
  return [...entries ?? []].filter(([, lazy]) => lazy.sourceId === sourceId && (kind === undefined || lazy.kind === kind) && !(strokes && lazy.held))
    .map(([id]) => id);
}
