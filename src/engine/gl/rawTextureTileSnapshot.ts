import { rawTextureStorageForInternalFormat, type RawTextureSnapshotRole, type RawTextureSnapshotStorage } from './rawTextureSnapshot';
import type { Texture } from './texture';

/** The retained history unit for raster strokes. Rectangles use editor (top-left)
 * coordinates; WebGL readback/upload uses the derived lower-left `glY`. */
export const RASTER_HISTORY_TILE_SIZE = 256;
export const STROKE_HISTORY_SUBTILE_SIZE = 64;

export function rawTileGlY(textureHeight: number, y: number, height: number): number {
  return textureHeight - (y + height);
}

export type RawTextureTileStorage = RawTextureSnapshotStorage | 'rgba16f-half';

export interface CaptureRawTextureTilesOptions {
  readonly preferHalfFloat?: boolean;
}

export interface RawTextureTileSnapshot {
  readonly role: RawTextureSnapshotRole;
  readonly storage: RawTextureTileStorage;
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
  rectCoverageBounds?(x: number, y: number, width: number, height: number): {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null;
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

/** Trims each covered tile cell to the tight bounding box of non-zero coverage inside it. */
export function tightenTileRectsByCoverage(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  coverage: Float32Array | StrokeCoverageReader,
  canvasWidth: number,
): Array<{ x: number; y: number; width: number; height: number }> {
  const result: Array<{ x: number; y: number; width: number; height: number }> = [];
  if (!(coverage instanceof Float32Array)) {
    if (coverage.rectCoverageBounds) {
      for (const rect of rects) {
        const tight = coverage.rectCoverageBounds(rect.x, rect.y, rect.width, rect.height);
        if (tight) result.push(tight);
      }
      return result;
    }
    for (const rect of rects) {
      let minX = rect.x + rect.width;
      let minY = rect.y + rect.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
          if (coverage.coverageAt(x, y) > 0) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX) {
        result.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
      }
    }
    return result;
  }

  for (const rect of rects) {
    let minX = rect.x + rect.width;
    let minY = rect.y + rect.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
      const row = y * canvasWidth;
      for (let x = rect.x; x < rect.x + rect.width; x += 1) {
        if ((coverage[row + x] ?? 0) > 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX >= minX) {
      result.push({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
    }
  }
  return result;
}

function channels(storage: RawTextureTileStorage): number {
  return storage === 'r16f-half' || storage === 'r8' ? 1 : 4;
}
function bytesPerValue(storage: RawTextureTileStorage): number {
  return storage === 'rgba16f-float32' ? 4 : storage === 'rgba16f-half' || storage === 'r16f-half' ? 2 : 1;
}
function pixelType(gl: WebGL2RenderingContext, storage: RawTextureTileStorage): number {
  return storage === 'rgba16f-float32'
    ? gl.FLOAT
    : storage === 'rgba16f-half' || storage === 'r16f-half'
      ? gl.HALF_FLOAT
      : gl.UNSIGNED_BYTE;
}
function allocate(storage: RawTextureTileStorage, values: number): Float32Array | Uint16Array | Uint8Array {
  return storage === 'rgba16f-float32'
    ? new Float32Array(values)
    : storage === 'rgba16f-half' || storage === 'r16f-half'
      ? new Uint16Array(values)
      : new Uint8Array(values);
}

function needsTightAlignment(storage: RawTextureTileStorage): boolean {
  return storage === 'r8' || storage === 'r16f-half';
}

function tileStorageMatchesBase(tileStorage: RawTextureTileStorage, baseStorage: RawTextureSnapshotStorage): boolean {
  if (tileStorage === baseStorage) return true;
  return baseStorage === 'rgba16f-float32' && tileStorage === 'rgba16f-half';
}

function validTileDataInstance(storage: RawTextureTileStorage, data: ArrayBufferView): boolean {
  if (storage === 'rgba16f-float32') return data instanceof Float32Array;
  if (storage === 'rgba16f-half' || storage === 'r16f-half') return data instanceof Uint16Array;
  return data instanceof Uint8Array;
}

export function assertValidRawTextureTiles(
  tiles: readonly RawTextureTileSnapshot[],
  texture: Pick<SnapshotTexture, 'height' | 'internalFormat' | 'width'>,
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  role: RawTextureSnapshotRole,
): void {
  const baseStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  for (const tile of tiles) {
    if (
      tile.role !== role
      || !tileStorageMatchesBase(tile.storage, baseStorage)
      || !validTileDataInstance(tile.storage, tile.data)
      || tile.glY !== rawTileGlY(texture.height, tile.y, tile.height)
      || tile.x < 0
      || tile.y < 0
      || tile.width <= 0
      || tile.height <= 0
      || tile.x + tile.width > texture.width
      || tile.y + tile.height > texture.height
      || tile.data.byteLength !== tile.width * tile.height * channels(tile.storage) * bytesPerValue(tile.storage)
    ) {
      throw new Error('Raster tile history is incompatible with its restore target.');
    }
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

interface PackedAtlasPlacement {
  readonly rectIndex: number;
  readonly glY: number;
  readonly dstX: number;
  readonly dstY: number;
}

function packAtlasPlacements(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  textureHeight: number,
): { atlasWidth: number; atlasHeight: number; placements: PackedAtlasPlacement[] } {
  const cols = Math.max(1, Math.ceil(Math.sqrt(rects.length)));
  const placements: PackedAtlasPlacement[] = [];
  let atlasWidth = 0;
  let atlasHeight = 0;
  for (let start = 0; start < rects.length; start += cols) {
    const end = Math.min(rects.length, start + cols);
    let rowWidth = 0;
    let rowHeight = 0;
    for (let index = start; index < end; index += 1) {
      const rect = rects[index]!;
      placements.push({
        rectIndex: index,
        glY: rawTileGlY(textureHeight, rect.y, rect.height),
        dstX: rowWidth,
        dstY: atlasHeight,
      });
      rowWidth += rect.width;
      if (rect.height > rowHeight) rowHeight = rect.height;
    }
    if (rowWidth > atlasWidth) atlasWidth = rowWidth;
    atlasHeight += rowHeight;
  }
  return { atlasWidth, atlasHeight, placements };
}

function resolveCaptureStorage(
  gl: WebGL2RenderingContext,
  baseStorage: RawTextureSnapshotStorage,
  options?: CaptureRawTextureTilesOptions,
): RawTextureTileStorage {
  if (!options?.preferHalfFloat || baseStorage !== 'rgba16f-float32') {
    return baseStorage;
  }
  const readFormatKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_FORMAT;
  const readTypeKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_TYPE;
  if (readFormatKey === undefined || readTypeKey === undefined) {
    return baseStorage;
  }
  const implFormat = gl.getParameter(readFormatKey) as number;
  const implType = gl.getParameter(readTypeKey) as number;
  return implFormat === gl.RGBA && implType === gl.HALF_FLOAT ? 'rgba16f-half' : baseStorage;
}

interface CachedTileAtlas {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
  internalFormat: number;
  format: number;
  type: number;
  scratchBuffer: ArrayBuffer;
}

const cachedTileAtlases = new WeakMap<WebGL2RenderingContext, CachedTileAtlas>();

export function releaseCachedTileAtlas(gl: WebGL2RenderingContext): void {
  const cached = cachedTileAtlases.get(gl);
  if (!cached) return;
  cachedTileAtlases.delete(gl);
  try {
    gl.deleteFramebuffer(cached.framebuffer);
    gl.deleteTexture(cached.texture);
  } catch {
    // Ignore cleanup errors on lost contexts.
  }
}

function acquireTileAtlas(
  gl: WebGL2RenderingContext,
  maybeGl: Partial<WebGL2RenderingContext>,
  texture: SnapshotTexture,
  requiredWidth: number,
  requiredHeight: number,
  requiredBytes: number,
): { atlasTexture: WebGLTexture; atlasFramebuffer: WebGLFramebuffer; scratchBuffer: ArrayBuffer; ephemeral: boolean } | null {
  const canCache = typeof maybeGl.isTexture === 'function' && typeof maybeGl.isFramebuffer === 'function';
  if (canCache) {
    const existing = cachedTileAtlases.get(gl);
    if (existing) {
      const valid = gl.isTexture(existing.texture) && gl.isFramebuffer(existing.framebuffer);
      if (
        valid
        && existing.internalFormat === texture.internalFormat
        && existing.format === texture.format
        && existing.type === texture.type
        && existing.width >= requiredWidth
        && existing.height >= requiredHeight
      ) {
        if (existing.scratchBuffer.byteLength < requiredBytes) {
          existing.scratchBuffer = new ArrayBuffer(requiredBytes);
        }
        return {
          atlasTexture: existing.texture,
          atlasFramebuffer: existing.framebuffer,
          scratchBuffer: existing.scratchBuffer,
          ephemeral: false,
        };
      }
      const nextW = valid && existing.internalFormat === texture.internalFormat
        ? Math.max(existing.width, requiredWidth)
        : requiredWidth;
      const nextH = valid && existing.internalFormat === texture.internalFormat
        ? Math.max(existing.height, requiredHeight)
        : requiredHeight;
      releaseCachedTileAtlas(gl);
      const createdTex = gl.createTexture();
      const createdFbo = gl.createFramebuffer();
      if (!createdTex || !createdFbo) {
        if (createdFbo) gl.deleteFramebuffer(createdFbo);
        if (createdTex) gl.deleteTexture(createdTex);
        return null;
      }
      gl.bindTexture(gl.TEXTURE_2D, createdTex);
      if (maybeGl.TEXTURE_MIN_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MIN_FILTER, gl.NEAREST!);
      if (maybeGl.TEXTURE_MAG_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MAG_FILTER, gl.NEAREST!);
      if (maybeGl.TEXTURE_WRAP_S !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE!);
      if (maybeGl.TEXTURE_WRAP_T !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE!);
      gl.texImage2D(gl.TEXTURE_2D, 0, texture.internalFormat, nextW, nextH, 0, texture.format, texture.type, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, createdFbo);
      gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, createdTex, 0);
      const scratchBuffer = existing && existing.scratchBuffer.byteLength >= requiredBytes
        ? existing.scratchBuffer
        : new ArrayBuffer(requiredBytes);
      cachedTileAtlases.set(gl, {
        texture: createdTex,
        framebuffer: createdFbo,
        width: nextW,
        height: nextH,
        internalFormat: texture.internalFormat,
        format: texture.format,
        type: texture.type,
        scratchBuffer,
      });
      return {
        atlasTexture: createdTex,
        atlasFramebuffer: createdFbo,
        scratchBuffer,
        ephemeral: false,
      };
    }

    const createdTex = gl.createTexture();
    const createdFbo = gl.createFramebuffer();
    if (!createdTex || !createdFbo) {
      if (createdFbo) gl.deleteFramebuffer(createdFbo);
      if (createdTex) gl.deleteTexture(createdTex);
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, createdTex);
    if (maybeGl.TEXTURE_MIN_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MIN_FILTER, gl.NEAREST!);
    if (maybeGl.TEXTURE_MAG_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MAG_FILTER, gl.NEAREST!);
    if (maybeGl.TEXTURE_WRAP_S !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE!);
    if (maybeGl.TEXTURE_WRAP_T !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE!);
    gl.texImage2D(gl.TEXTURE_2D, 0, texture.internalFormat, requiredWidth, requiredHeight, 0, texture.format, texture.type, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, createdFbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, createdTex, 0);
    const scratchBuffer = new ArrayBuffer(requiredBytes);
    cachedTileAtlases.set(gl, {
      texture: createdTex,
      framebuffer: createdFbo,
      width: requiredWidth,
      height: requiredHeight,
      internalFormat: texture.internalFormat,
      format: texture.format,
      type: texture.type,
      scratchBuffer,
    });
    return {
      atlasTexture: createdTex,
      atlasFramebuffer: createdFbo,
      scratchBuffer,
      ephemeral: false,
    };
  }

  const atlasTexture = gl.createTexture();
  const atlasFramebuffer = gl.createFramebuffer();
  if (!atlasTexture || !atlasFramebuffer) {
    if (atlasFramebuffer) gl.deleteFramebuffer(atlasFramebuffer);
    if (atlasTexture) gl.deleteTexture(atlasTexture);
    return null;
  }
  gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
  if (maybeGl.TEXTURE_MIN_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MIN_FILTER, gl.NEAREST!);
  if (maybeGl.TEXTURE_MAG_FILTER !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_MAG_FILTER, gl.NEAREST!);
  if (maybeGl.TEXTURE_WRAP_S !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE!);
  if (maybeGl.TEXTURE_WRAP_T !== undefined) gl.texParameteri(gl.TEXTURE_2D, maybeGl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE!);
  gl.texImage2D(gl.TEXTURE_2D, 0, texture.internalFormat, requiredWidth, requiredHeight, 0, texture.format, texture.type, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, atlasFramebuffer);
  gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, atlasTexture, 0);
  return {
    atlasTexture,
    atlasFramebuffer,
    scratchBuffer: new ArrayBuffer(requiredBytes),
    ephemeral: true,
  };
}

function viewScratch(
  storage: RawTextureTileStorage,
  buffer: ArrayBuffer,
  values: number,
): Float32Array | Uint16Array | Uint8Array {
  return storage === 'rgba16f-float32'
    ? new Float32Array(buffer, 0, values)
    : storage === 'rgba16f-half' || storage === 'r16f-half'
      ? new Uint16Array(buffer, 0, values)
      : new Uint8Array(buffer, 0, values);
}

function tryCapturePackedAtlas(
  gl: WebGL2RenderingContext,
  sourceFramebuffer: WebGLFramebuffer,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  storage: RawTextureTileStorage,
  readFormat: number,
  readType: number,
  rects: readonly { x: number; y: number; width: number; height: number }[],
): RawTextureTileSnapshot[] | null {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.blitFramebuffer !== 'function'
    || typeof maybeGl.createTexture !== 'function'
    || typeof maybeGl.deleteTexture !== 'function'
    || typeof maybeGl.texImage2D !== 'function'
    || typeof maybeGl.texParameteri !== 'function'
    || maybeGl.READ_FRAMEBUFFER === undefined
    || maybeGl.DRAW_FRAMEBUFFER === undefined
    || maybeGl.COLOR_BUFFER_BIT === undefined
    || maybeGl.NEAREST === undefined
    || maybeGl.CLAMP_TO_EDGE === undefined
  ) {
    return null;
  }

  const ch = channels(storage);
  const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, texture.height);
  const atlasArea = atlasWidth * atlasHeight;
  const atlasBytes = atlasArea * ch * bytesPerValue(storage);
  if (atlasArea <= 0 || atlasBytes > MAX_COALESCED_TILE_READBACK_BYTES) {
    return null;
  }
  if (maybeGl.MAX_TEXTURE_SIZE !== undefined) {
    const maxTexSize = gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number;
    if (Number.isFinite(maxTexSize) && maxTexSize > 0 && (atlasWidth > maxTexSize || atlasHeight > maxTexSize)) {
      return null;
    }
  }

  const prevActive = maybeGl.ACTIVE_TEXTURE !== undefined ? (gl.getParameter(maybeGl.ACTIVE_TEXTURE) as number) : null;
  if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
    gl.activeTexture(maybeGl.TEXTURE0);
  }
  const prevTex0 = maybeGl.TEXTURE_BINDING_2D !== undefined
    ? (gl.getParameter(maybeGl.TEXTURE_BINDING_2D) as WebGLTexture | null)
    : null;
  const scissorEnabled = typeof maybeGl.isEnabled === 'function'
    && maybeGl.SCISSOR_TEST !== undefined
    && gl.isEnabled(maybeGl.SCISSOR_TEST);

  let acquired: ReturnType<typeof acquireTileAtlas> = null;
  try {
    acquired = acquireTileAtlas(gl, maybeGl, texture, atlasWidth, atlasHeight, atlasBytes);
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    if (!acquired) return null;

    if (scissorEnabled && typeof maybeGl.disable === 'function' && maybeGl.SCISSOR_TEST !== undefined) {
      gl.disable(maybeGl.SCISSOR_TEST);
    }

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sourceFramebuffer);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, acquired.atlasFramebuffer);
    if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      return null;
    }

    for (const placement of placements) {
      const rect = rects[placement.rectIndex]!;
      gl.blitFramebuffer(
        rect.x,
        placement.glY,
        rect.x + rect.width,
        placement.glY + rect.height,
        placement.dstX,
        placement.dstY,
        placement.dstX + rect.width,
        placement.dstY + rect.height,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST,
      );
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, acquired.atlasFramebuffer);
    const atlasData = viewScratch(storage, acquired.scratchBuffer, atlasArea * ch);
    gl.readPixels(0, 0, atlasWidth, atlasHeight, readFormat, readType, atlasData);

    const atlasStride = atlasWidth * ch;
    const out: RawTextureTileSnapshot[] = new Array(rects.length);
    for (const placement of placements) {
      const rect = rects[placement.rectIndex]!;
      const rowValues = rect.width * ch;
      const data = allocate(storage, rect.height * rowValues);
      const baseX = placement.dstX * ch;
      for (let row = 0; row < rect.height; row += 1) {
        const srcStart = (placement.dstY + row) * atlasStride + baseX;
        data.set(atlasData.subarray(srcStart, srcStart + rowValues) as never, row * rowValues);
      }
      out[placement.rectIndex] = {
        role,
        storage,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        glY: placement.glY,
        data,
      };
    }
    return out;
  } finally {
    if (scissorEnabled && typeof maybeGl.enable === 'function' && maybeGl.SCISSOR_TEST !== undefined) {
      gl.enable(maybeGl.SCISSOR_TEST);
    }
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, sourceFramebuffer);
    if (acquired?.ephemeral) {
      gl.deleteFramebuffer(acquired.atlasFramebuffer);
      gl.deleteTexture(acquired.atlasTexture);
    }
  }
}

export function captureRawTextureTilePair(
  gl: WebGL2RenderingContext,
  beforeTexture: SnapshotTexture,
  afterTexture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  options?: CaptureRawTextureTilesOptions,
): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
  if (
    rects.length === 0
    || beforeTexture.width !== afterTexture.width
    || beforeTexture.height !== afterTexture.height
    || beforeTexture.internalFormat !== afterTexture.internalFormat
    || beforeTexture.format !== afterTexture.format
    || beforeTexture.type !== afterTexture.type
  ) {
    return {
      before: captureRawTextureTiles(gl, beforeTexture, role, rects, options),
      after: captureRawTextureTiles(gl, afterTexture, role, rects, options),
    };
  }

  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.blitFramebuffer !== 'function'
    || typeof maybeGl.createTexture !== 'function'
    || typeof maybeGl.deleteTexture !== 'function'
    || typeof maybeGl.texImage2D !== 'function'
    || typeof maybeGl.texParameteri !== 'function'
    || maybeGl.READ_FRAMEBUFFER === undefined
    || maybeGl.DRAW_FRAMEBUFFER === undefined
    || maybeGl.COLOR_BUFFER_BIT === undefined
    || maybeGl.NEAREST === undefined
    || maybeGl.CLAMP_TO_EDGE === undefined
  ) {
    return {
      before: captureRawTextureTiles(gl, beforeTexture, role, rects, options),
      after: captureRawTextureTiles(gl, afterTexture, role, rects, options),
    };
  }

  for (const rect of rects) {
    if (
      rect.x < 0
      || rect.y < 0
      || rect.width <= 0
      || rect.height <= 0
      || rect.x + rect.width > beforeTexture.width
      || rect.y + rect.height > beforeTexture.height
    ) {
      throw new Error('Raster tile rectangle is outside its texture.');
    }
  }

  const baseStorage = rawTextureStorageForInternalFormat(gl, beforeTexture.internalFormat);
  const sourceFramebuffer = gl.createFramebuffer();
  if (!sourceFramebuffer) throw new Error('Unable to create a framebuffer for raster tile history.');
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  const prevActive = maybeGl.ACTIVE_TEXTURE !== undefined ? (gl.getParameter(maybeGl.ACTIVE_TEXTURE) as number) : null;
  if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
    gl.activeTexture(maybeGl.TEXTURE0);
  }
  const prevTex0 = maybeGl.TEXTURE_BINDING_2D !== undefined
    ? (gl.getParameter(maybeGl.TEXTURE_BINDING_2D) as WebGLTexture | null)
    : null;
  const scissorEnabled = typeof maybeGl.isEnabled === 'function'
    && maybeGl.SCISSOR_TEST !== undefined
    && gl.isEnabled(maybeGl.SCISSOR_TEST);

  let acquired: ReturnType<typeof acquireTileAtlas> = null;
  let fallbackPair = false;
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, sourceFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, beforeTexture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Raster tile source is not framebuffer complete.');
    }
    const storage = resolveCaptureStorage(gl, baseStorage, options);
    const ch = channels(storage);
    const readFormat = storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA;
    const readType = pixelType(gl, storage);
    if (needsTightAlignment(storage)) gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

    const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, beforeTexture.height);
    const pairHeight = atlasHeight * 2;
    const pairArea = atlasWidth * pairHeight;
    const pairBytes = pairArea * ch * bytesPerValue(storage);
    const maxTexSize = maybeGl.MAX_TEXTURE_SIZE !== undefined ? (gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number) : 0;
    if (
      pairArea <= 0
      || pairBytes > MAX_COALESCED_TILE_READBACK_BYTES
      || (Number.isFinite(maxTexSize) && maxTexSize > 0 && (atlasWidth > maxTexSize || pairHeight > maxTexSize))
    ) {
      fallbackPair = true;
    } else {
      acquired = acquireTileAtlas(gl, maybeGl, beforeTexture, atlasWidth, pairHeight, pairBytes);
      gl.bindTexture(gl.TEXTURE_2D, prevTex0);
      if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
        gl.activeTexture(prevActive);
      }
      if (!acquired) {
        fallbackPair = true;
      } else {
        if (scissorEnabled && typeof maybeGl.disable === 'function' && maybeGl.SCISSOR_TEST !== undefined) {
          gl.disable(maybeGl.SCISSOR_TEST);
        }
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sourceFramebuffer);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, acquired.atlasFramebuffer);
        if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
          fallbackPair = true;
        } else {
          for (const placement of placements) {
            const rect = rects[placement.rectIndex]!;
            gl.blitFramebuffer(
              rect.x,
              placement.glY,
              rect.x + rect.width,
              placement.glY + rect.height,
              placement.dstX,
              placement.dstY,
              placement.dstX + rect.width,
              placement.dstY + rect.height,
              gl.COLOR_BUFFER_BIT,
              gl.NEAREST,
            );
          }
          gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, afterTexture.handle, 0);
          if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('Raster tile source is not framebuffer complete.');
          }
          for (const placement of placements) {
            const rect = rects[placement.rectIndex]!;
            const dstY = atlasHeight + placement.dstY;
            gl.blitFramebuffer(
              rect.x,
              placement.glY,
              rect.x + rect.width,
              placement.glY + rect.height,
              placement.dstX,
              dstY,
              placement.dstX + rect.width,
              dstY + rect.height,
              gl.COLOR_BUFFER_BIT,
              gl.NEAREST,
            );
          }

          gl.bindFramebuffer(gl.FRAMEBUFFER, acquired.atlasFramebuffer);
          const atlasData = viewScratch(storage, acquired.scratchBuffer, pairArea * ch);
          gl.readPixels(0, 0, atlasWidth, pairHeight, readFormat, readType, atlasData);

          const atlasStride = atlasWidth * ch;
          const beforeOut: RawTextureTileSnapshot[] = new Array(rects.length);
          const afterOut: RawTextureTileSnapshot[] = new Array(rects.length);
          for (const placement of placements) {
            const rect = rects[placement.rectIndex]!;
            const rowValues = rect.width * ch;
            const bData = allocate(storage, rect.height * rowValues);
            const aData = allocate(storage, rect.height * rowValues);
            const baseX = placement.dstX * ch;
            for (let row = 0; row < rect.height; row += 1) {
              const bStart = (placement.dstY + row) * atlasStride + baseX;
              const aStart = (atlasHeight + placement.dstY + row) * atlasStride + baseX;
              bData.set(atlasData.subarray(bStart, bStart + rowValues) as never, row * rowValues);
              aData.set(atlasData.subarray(aStart, aStart + rowValues) as never, row * rowValues);
            }
            beforeOut[placement.rectIndex] = {
              role,
              storage,
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              glY: placement.glY,
              data: bData,
            };
            afterOut[placement.rectIndex] = {
              role,
              storage,
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
              glY: placement.glY,
              data: aData,
            };
          }
          return { before: beforeOut, after: afterOut };
        }
      }
    }
  } finally {
    if (scissorEnabled && typeof maybeGl.enable === 'function' && maybeGl.SCISSOR_TEST !== undefined) {
      gl.enable(maybeGl.SCISSOR_TEST);
    }
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    if (acquired?.ephemeral) {
      gl.deleteFramebuffer(acquired.atlasFramebuffer);
      gl.deleteTexture(acquired.atlasTexture);
    }
    gl.deleteFramebuffer(sourceFramebuffer);
  }

  if (fallbackPair) {
    return {
      before: captureRawTextureTiles(gl, beforeTexture, role, rects, options),
      after: captureRawTextureTiles(gl, afterTexture, role, rects, options),
    };
  }
  return { before: [], after: [] };
}

export function captureRawTextureTiles(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  options?: CaptureRawTextureTilesOptions,
): RawTextureTileSnapshot[] {
  const baseStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) throw new Error('Unable to create a framebuffer for raster tile history.');
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  const result: RawTextureTileSnapshot[] = [];
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Raster tile source is not framebuffer complete.');
    const storage = resolveCaptureStorage(gl, baseStorage, options);
    const ch = channels(storage);
    const bytesPerElement = bytesPerValue(storage);
    const readFormat = storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA;
    const readType = pixelType(gl, storage);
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

    if (rects.length === 0) return result;

    const unionWidth = rects.length > 1 ? maxX - minX : 0;
    const unionHeight = rects.length > 1 ? maxGlY - minGlY : 0;
    const unionArea = unionWidth * unionHeight;
    const unionBytes = unionArea * ch * bytesPerElement;
    if (rects.length > 1 && unionArea === tileArea && unionBytes <= MAX_COALESCED_TILE_READBACK_BYTES) {
      // Zero-waste contiguous block/row readback directly from the source framebuffer.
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
      return result;
    }

    if (rects.length > 1) {
      const packed = tryCapturePackedAtlas(gl, framebuffer, texture, role, storage, readFormat, readType, rects);
      if (packed) return packed;
    }

    for (const rect of rects) {
      const glY = rawTileGlY(texture.height, rect.y, rect.height);
      const data = allocate(storage, rect.width * rect.height * ch);
      gl.readPixels(rect.x, glY, rect.width, rect.height, readFormat, readType, data);
      result.push({ role, storage, x: rect.x, y: rect.y, width: rect.width, height: rect.height, glY, data });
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
  const baseStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  assertValidRawTextureTiles(tiles, texture, gl, role);
  const previousUnpack = gl.getParameter(gl.UNPACK_ALIGNMENT) as number;
  const previousActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  // Texture.uploadSubPixels always operates on unit 0. Read that unit's binding
  // explicitly: TEXTURE_BINDING_2D otherwise describes whichever unit the caller
  // had active, and restoring it on unit 0 would corrupt the compositor state.
  gl.activeTexture(gl.TEXTURE0);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  try {
    if (needsTightAlignment(baseStorage)) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    for (const tile of tiles) {
      texture.uploadSubPixels(
        tile.x,
        tile.glY,
        tile.width,
        tile.height,
        tile.data,
        tile.storage === 'r8' || tile.storage === 'r16f-half' ? gl.RED : gl.RGBA,
        pixelType(gl, tile.storage),
      );
    }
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

/** A bounded native page read uses a pixel-pack buffer so the GPU never stalls the input thread. */
export async function captureRawTextureTileAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rect: { x: number; y: number; width: number; height: number },
): Promise<RawTextureTileSnapshot> {
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
    return captureRawTextureTiles(gl, texture, role, [rect], { preferHalfFloat: true })[0]!;
  }
  if (rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0
    || rect.x + rect.width > texture.width || rect.y + rect.height > texture.height) throw new Error('Local page rectangle is outside its texture.');
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const fields = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS];
  const previousPack = fields.map(field => gl.getParameter(field) as number);
  const framebuffer = gl.createFramebuffer();
  const buffer = gl.createBuffer();
  let sync: WebGLSync | null = null;
  if (!framebuffer || !buffer) {
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    if (buffer) gl.deleteBuffer(buffer);
    throw new Error('Unable to prepare a native photo page read.');
  }
  try {
    let storage: RawTextureTileStorage;
    let data: RawTextureTileSnapshot['data'];
    const glY = rawTileGlY(texture.height, rect.y, rect.height);
    try {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Local photo source is not framebuffer complete.');
      storage = resolveCaptureStorage(gl, rawTextureStorageForInternalFormat(gl, texture.internalFormat), { preferHalfFloat: true });
      data = allocate(storage, rect.width * rect.height * channels(storage));
      for (const field of fields) gl.pixelStorei(field, field === gl.PACK_ALIGNMENT ? 1 : 0);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, data.byteLength, gl.STREAM_READ);
      gl.readPixels(rect.x, glY, rect.width, rect.height, channels(storage) === 1 ? gl.RED : gl.RGBA, pixelType(gl, storage), 0);
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) throw new Error('Unable to fence the local photo page read.');
      gl.flush();
    } finally {
      fields.forEach((field, index) => gl.pixelStorei(field, previousPack[index]!));
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousBuffer);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
    }
    const fence = sync;
    await new Promise<void>((resolve, reject) => {
      const poll = () => {
        if (gl.isContextLost()) { reject(new Error('The photo renderer was lost while paging.')); return; }
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED) resolve();
        else if (status === gl.WAIT_FAILED) reject(new Error('The native photo page read failed.'));
        else setTimeout(poll, 2);
      };
      poll();
    });
    const packBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
    try {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, data);
    } finally { gl.bindBuffer(gl.PIXEL_PACK_BUFFER, packBuffer); }
    if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw new Error('The native photo page could not be read exactly.');
    return { ...rect, glY, role, storage, data };
  } finally {
    if (sync) gl.deleteSync(sync);
    gl.deleteBuffer(buffer);
    gl.deleteFramebuffer(framebuffer);
  }
}
