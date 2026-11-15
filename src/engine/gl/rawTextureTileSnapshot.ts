import { rawTextureStorageForInternalFormat, type RawTextureSnapshotRole, type RawTextureSnapshotStorage } from './rawTextureSnapshot';
import type { Texture } from './texture';

/** The retained history unit for raster strokes. Rectangles use editor (top-left)
 * coordinates; WebGL readback/upload uses the derived lower-left `glY`. */
export const RASTER_HISTORY_TILE_SIZE = 256;

export function rawTileGlY(textureHeight: number, y: number, height: number): number {
  return textureHeight - (y + height);
}

export interface RawTextureTileSnapshot {
  readonly role: RawTextureSnapshotRole;
  readonly storage: RawTextureSnapshotStorage;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly glY: number;
  readonly data: Float32Array | Uint16Array | Uint8Array;
}

type SnapshotTexture = Pick<Texture, 'format' | 'handle' | 'height' | 'internalFormat' | 'type' | 'width' | 'uploadSubPixels'>;

export function tileRectsForDirtyRect(
  dirty: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
  tileSize = RASTER_HISTORY_TILE_SIZE,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || !Number.isInteger(tileSize) || tileSize <= 0) return [];
  const left = Math.max(0, Math.floor(dirty.x));
  const top = Math.max(0, Math.floor(dirty.y));
  const right = Math.min(width, Math.ceil(dirty.x + dirty.w));
  const bottom = Math.min(height, Math.ceil(dirty.y + dirty.h));
  if (right <= left || bottom <= top) return [];
  const result: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (let y = Math.floor(top / tileSize) * tileSize; y < bottom; y += tileSize) {
    for (let x = Math.floor(left / tileSize) * tileSize; x < right; x += tileSize) {
      result.push({ x, y, width: Math.min(tileSize, width - x), height: Math.min(tileSize, height - y) });
    }
  }
  return result;
}

export interface StrokeCoverageReader {
  readonly width: number;
  readonly height: number;
  coverageAt(x: number, y: number): number;
  rectHasCoverage?(x: number, y: number, width: number, height: number): boolean;
}

/** Drops tile-grid cells whose brush coverage is entirely zero. */
export function filterTileRectsByCoverage(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  coverage: Float32Array | StrokeCoverageReader,
  canvasWidth: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (!(coverage instanceof Float32Array)) {
    if (coverage.rectHasCoverage) {
      return rects.filter((rect) => coverage.rectHasCoverage!(rect.x, rect.y, rect.width, rect.height));
    }
    return rects.filter((rect) => {
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          if (coverage.coverageAt(x, y) > 0) return true;
        }
      }
      return false;
    });
  }
  return rects.filter((rect) => {
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      const row = y * canvasWidth;
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        if ((coverage[row + x] ?? 0) > 0) return true;
      }
    }
    return false;
  });
}

function channels(storage: RawTextureSnapshotStorage): number {
  return storage === 'r16f-half' || storage === 'r8' ? 1 : 4;
}
function pixelType(gl: WebGL2RenderingContext, storage: RawTextureSnapshotStorage): number {
  return storage === 'rgba16f-float32' ? gl.FLOAT : storage === 'r16f-half' ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
}
function allocate(storage: RawTextureSnapshotStorage, values: number): Float32Array | Uint16Array | Uint8Array {
  return storage === 'rgba16f-float32' ? new Float32Array(values) : storage === 'r16f-half' ? new Uint16Array(values) : new Uint8Array(values);
}

function needsTightAlignment(storage: RawTextureSnapshotStorage): boolean {
  return storage === 'r8' || storage === 'r16f-half';
}

export function assertValidRawTextureTiles(
  tiles: readonly RawTextureTileSnapshot[],
  texture: Pick<SnapshotTexture, 'height' | 'internalFormat' | 'width'>,
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  role: RawTextureSnapshotRole,
): void {
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  for (const tile of tiles) {
    if (tile.role !== role || tile.storage !== storage || tile.glY !== rawTileGlY(texture.height, tile.y, tile.height) || tile.x < 0 || tile.y < 0 || tile.width <= 0 || tile.height <= 0 || tile.x + tile.width > texture.width || tile.y + tile.height > texture.height || tile.data.byteLength !== tile.width * tile.height * channels(storage) * (storage === 'rgba16f-float32' ? 4 : storage === 'r16f-half' ? 2 : 1)) throw new Error('Raster tile history is incompatible with its restore target.');
  }
}

const MAX_COALESCED_TILE_READBACK_BYTES = 64 * 1024 * 1024;

function bytesEqualFast(left: ArrayBufferView, right: ArrayBufferView): boolean {
  if (left.byteLength !== right.byteLength) return false;
  const byteLength = left.byteLength;
  if ((left.byteOffset & 3) === 0 && (right.byteOffset & 3) === 0) {
    const words = byteLength >>> 2;
    const a32 = new Uint32Array(left.buffer, left.byteOffset, words);
    const b32 = new Uint32Array(right.buffer, right.byteOffset, words);
    for (let i = 0; i < words; i += 1) {
      if (a32[i] !== b32[i]) return false;
    }
    const tailOffset = words << 2;
    if (tailOffset === byteLength) return true;
    const a8 = new Uint8Array(left.buffer, left.byteOffset + tailOffset, byteLength - tailOffset);
    const b8 = new Uint8Array(right.buffer, right.byteOffset + tailOffset, byteLength - tailOffset);
    for (let i = 0; i < a8.length; i += 1) {
      if (a8[i] !== b8[i]) return false;
    }
    return true;
  }
  const a8 = new Uint8Array(left.buffer, left.byteOffset, byteLength);
  const b8 = new Uint8Array(right.buffer, right.byteOffset, byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    if (a8[i] !== b8[i]) return false;
  }
  return true;
}

export function rawTextureTilesEqual(left: readonly RawTextureTileSnapshot[], right: readonly RawTextureTileSnapshot[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const tile = left[index]!;
    const other = right[index];
    if (!other || tile.role !== other.role || tile.storage !== other.storage || tile.x !== other.x || tile.y !== other.y || tile.width !== other.width || tile.height !== other.height || tile.glY !== other.glY || !bytesEqualFast(tile.data, other.data)) {
      return false;
    }
  }
  return true;
}

/** Keeps only changed pairs, so no-op tiles never consume history memory. */
export function pruneIdenticalRawTextureTilePairs(
  before: readonly RawTextureTileSnapshot[],
  after: readonly RawTextureTileSnapshot[],
): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
  if (before.length !== after.length) throw new Error('Raster tile pairs have mismatched lengths.');
  const keptBefore: RawTextureTileSnapshot[] = [];
  const keptAfter: RawTextureTileSnapshot[] = [];
  for (let index = 0; index < before.length; index += 1) {
    const b = before[index]!;
    const a = after[index]!;
    if (!rawTextureTilesEqual([b], [a])) {
      keptBefore.push(b);
      keptAfter.push(a);
    }
  }
  return { before: keptBefore, after: keptAfter };
}

export function captureRawTextureTiles(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
): RawTextureTileSnapshot[] {
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) throw new Error('Unable to create a framebuffer for raster tile history.');
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  const result: RawTextureTileSnapshot[] = [];
  const ch = channels(storage);
  const bytesPerElement = storage === 'rgba16f-float32' ? 4 : storage === 'r16f-half' ? 2 : 1;
  const readFormat = storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA;
  const readType = pixelType(gl, storage);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Raster tile source is not framebuffer complete.');
    if (needsTightAlignment(storage)) gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

    let minX = Infinity;
    let minGlY = Infinity;
    let maxX = 0;
    let maxGlY = 0;
    let tileArea = 0;
    for (const rect of rects) {
      if (rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 || rect.x + rect.width > texture.width || rect.y + rect.height > texture.height) throw new Error('Raster tile rectangle is outside its texture.');
      const glY = rawTileGlY(texture.height, rect.y, rect.height);
      minX = Math.min(minX, rect.x);
      minGlY = Math.min(minGlY, glY);
      maxX = Math.max(maxX, rect.x + rect.width);
      maxGlY = Math.max(maxGlY, glY + rect.height);
      tileArea += rect.width * rect.height;
    }

    const unionWidth = rects.length > 1 ? maxX - minX : 0;
    const unionHeight = rects.length > 1 ? maxGlY - minGlY : 0;
    const unionArea = unionWidth * unionHeight;
    const unionBytes = unionArea * ch * bytesPerElement;
    if (rects.length > 1 && unionArea <= tileArea * 3 && unionBytes <= MAX_COALESCED_TILE_READBACK_BYTES) {
      // Coalesce multi-tile stroke footprints into one GPU readPixels sync so a
      // stroke spanning dozens of 256px tiles pays a single command-buffer stall.
      const unionData = allocate(storage, unionArea * ch);
      gl.readPixels(minX, minGlY, unionWidth, unionHeight, readFormat, readType, unionData);
      const unionStride = unionWidth * ch;
      for (const rect of rects) {
        const glY = rawTileGlY(texture.height, rect.y, rect.height);
        const rowValues = rect.width * ch;
        const data = allocate(storage, rect.height * rowValues);
        const baseX = (rect.x - minX) * ch;
        const baseRow = glY - minGlY;
        for (let row = 0; row < rect.height; row += 1) {
          const srcStart = (baseRow + row) * unionStride + baseX;
          data.set(unionData.subarray(srcStart, srcStart + rowValues) as never, row * rowValues);
        }
        result.push({ role, storage, x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY, data });
      }
    } else {
      for (const rect of rects) {
        const glY = rawTileGlY(texture.height, rect.y, rect.height);
        const data = allocate(storage, rect.width * rect.height * ch);
        gl.readPixels(rect.x, glY, rect.width, rect.height, readFormat, readType, data);
        result.push({ role, storage, x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY, data });
      }
    }
  } finally {
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    gl.deleteFramebuffer(framebuffer);
  }
  return result;
}

export function restoreRawTextureTiles(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  tiles: readonly RawTextureTileSnapshot[],
): void {
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  assertValidRawTextureTiles(tiles, texture, gl, role);
  const previousUnpack = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
  const previousActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  // Texture.uploadSubPixels always operates on unit 0. Read that unit's binding
  // explicitly: TEXTURE_BINDING_2D otherwise describes whichever unit the caller
  // had active, and restoring it on unit 0 would corrupt the compositor state.
  gl.activeTexture(gl.TEXTURE0);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  try {
    if (needsTightAlignment(storage)) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const tile of tiles) texture.uploadSubPixels(tile.x, tile.glY, tile.width, tile.height, tile.data, storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA, pixelType(gl, storage));
  } finally {
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousUnpack);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(previousActive);
  }
}

export function rawTextureTilesByteLength(tiles: readonly RawTextureTileSnapshot[]): number {
  return tiles.reduce((total, tile) => total + tile.data.byteLength, 0);
}
