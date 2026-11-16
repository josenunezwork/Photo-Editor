import { rawTextureStorageForInternalFormat, type RawTextureSnapshotRole, type RawTextureSnapshotStorage } from './rawTextureSnapshot';
import type { Texture } from './texture';

/** The retained history unit for raster strokes. Rectangles use editor (top-left)
 * coordinates; WebGL readback/upload uses the derived lower-left `glY`. */
export const RASTER_HISTORY_TILE_SIZE = 256;
export const STROKE_HISTORY_SUBTILE_SIZE = 64;

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Tile geometry                               — Tile rectangles for a dirty area and their GL row order.
//   2. Storage formats and tile comparison          — Channel layouts, base-format matching and pruning identical before/after pairs.
//   3. Half-float packing and unpacking             — Packed pair buffers used by synchronous and streamed commits.
//   4. Fenced asynchronous capture                  — Pixel-buffer readbacks that wait on a fence instead of blocking the frame.
// Search for "── N." to jump.

// ── 1. Tile geometry ────────────────────────────────────────────────────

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

/**
 * How far past a dab's exact footprint a GPU stroke pass may change texels: its float
 * coverage is evaluated on a grid up to 4x coarser than the drawable and upsampled
 * LINEAR. Every undo tile set retained for a GPU stroke is padded by this much, so no
 * texel outside the retained tiles differs from the pre-stroke drawable.
 */
export const GPU_COVERAGE_BLEED_PX = 5;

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

/**
 * Coalesces contiguous axis-aligned tile rectangles into larger strips without
 * adding uncovered pixels, cutting framebuffer blits, typed-array allocations,
 * and per-row copies on large strokes.
 */
export function mergeContiguousTileRects(
  rects: readonly { x: number; y: number; width: number; height: number }[],
  maxMergedHeight = RASTER_HISTORY_TILE_SIZE,
): Array<{ x: number; y: number; width: number; height: number }> {
  if (rects.length <= 1) {
    return rects.map((r) => ({ ...r }));
  }
  const sorted = rects.slice().sort((a, b) => (a.y - b.y) || (a.x - b.x));
  const horizontal: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const rect of sorted) {
    const prev = horizontal[horizontal.length - 1];
    if (prev && prev.y === rect.y && prev.height === rect.height && prev.x + prev.width === rect.x) {
      prev.width += rect.width;
    } else {
      horizontal.push({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    }
  }
  if (horizontal.length <= 1) {
    return horizontal;
  }
  horizontal.sort((a, b) => (a.x - b.x) || (a.width - b.width) || (a.y - b.y));
  const merged: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const strip of horizontal) {
    const prev = merged[merged.length - 1];
    if (
      prev
      && prev.x === strip.x
      && prev.width === strip.width
      && prev.y + prev.height === strip.y
      && prev.height + strip.height <= maxMergedHeight
    ) {
      prev.height += strip.height;
    } else {
      merged.push(strip);
    }
  }
  merged.sort((a, b) => (a.y - b.y) || (a.x - b.x));
  return merged;
}

// ── 2. Storage formats and tile comparison ──────────────────────────────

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

const MAX_COALESCED_TILE_READBACK_BYTES = 128 * 1024 * 1024;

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
  alignEvenX = false,
): { atlasWidth: number; atlasHeight: number; placements: PackedAtlasPlacement[] } {
  let maxSingleWidth = 1;
  let totalArea = 0;
  for (const rect of rects) {
    const paddedW = alignEvenX ? ((rect.width + 1) & ~1) : rect.width;
    if (paddedW > maxSingleWidth) maxSingleWidth = paddedW;
    totalArea += paddedW * rect.height;
  }
  const targetRowWidth = Math.max(maxSingleWidth, Math.min(4096, Math.ceil(Math.sqrt(totalArea))));
  const placements: PackedAtlasPlacement[] = [];
  let atlasWidth = 0;
  let atlasHeight = 0;
  let rowWidth = 0;
  let rowHeight = 0;
  for (let index = 0; index < rects.length; index += 1) {
    const rect = rects[index]!;
    const stepW = alignEvenX ? ((rect.width + 1) & ~1) : rect.width;
    if (rowWidth > 0 && rowWidth + stepW > targetRowWidth) {
      if (rowWidth > atlasWidth) atlasWidth = rowWidth;
      atlasHeight += rowHeight;
      rowWidth = 0;
      rowHeight = 0;
    }
    placements.push({
      rectIndex: index,
      glY: rawTileGlY(textureHeight, rect.y, rect.height),
      dstX: rowWidth,
      dstY: atlasHeight,
    });
    rowWidth += stepW;
    if (rect.height > rowHeight) rowHeight = rect.height;
  }
  if (rowWidth > atlasWidth) atlasWidth = rowWidth;
  atlasHeight += rowHeight;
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

// ── 3. Half-float packing and unpacking ─────────────────────────────────

interface CachedHalfPacker {
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  uSourceLoc: WebGLUniformLocation | null;
  uSrcOriginLoc: WebGLUniformLocation | null;
  uDstOriginLoc: WebGLUniformLocation | null;
  uSrcMaxXLoc: WebGLUniformLocation | null;
  atlasTexture: WebGLTexture | null;
  atlasFramebuffer: WebGLFramebuffer | null;
  packedWidth: number;
  height: number;
}

const cachedTileAtlases = new WeakMap<WebGL2RenderingContext, CachedTileAtlas>();
const cachedHalfPackers = new WeakMap<WebGL2RenderingContext, CachedHalfPacker>();

const HALF_PACK_VERTEX_GLSL = `#version 300 es
void main() {
  float x = (gl_VertexID == 1) ? 3.0 : -1.0;
  float y = (gl_VertexID == 2) ? 3.0 : -1.0;
  gl_Position = vec4(x, y, 0.0, 1.0);
}
`;

const HALF_PACK_FRAGMENT_GLSL = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uSource;
uniform ivec2 uSrcOrigin;
uniform ivec2 uDstOrigin;
uniform int uSrcMaxX;
out uvec4 outPacked;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) - uDstOrigin;
  int sx0 = uSrcOrigin.x + p.x * 2;
  int sx1 = min(uSrcMaxX, sx0 + 1);
  int sy = uSrcOrigin.y + p.y;
  vec4 c0 = texelFetch(uSource, ivec2(sx0, sy), 0);
  vec4 c1 = texelFetch(uSource, ivec2(sx1, sy), 0);
  outPacked = uvec4(packHalf2x16(c0.rg), packHalf2x16(c0.ba), packHalf2x16(c1.rg), packHalf2x16(c1.ba));
}
`;

export function releaseCachedTileAtlas(gl: WebGL2RenderingContext): void {
  const cached = cachedTileAtlases.get(gl);
  if (cached) {
    cachedTileAtlases.delete(gl);
    try {
      gl.deleteFramebuffer(cached.framebuffer);
      gl.deleteTexture(cached.texture);
    } catch {
      // Ignore cleanup errors on lost contexts.
    }
  }
  const packer = cachedHalfPackers.get(gl);
  if (packer) {
    cachedHalfPackers.delete(gl);
    try {
      if (packer.atlasFramebuffer) gl.deleteFramebuffer(packer.atlasFramebuffer);
      if (packer.atlasTexture) gl.deleteTexture(packer.atlasTexture);
      gl.deleteVertexArray(packer.vao);
      gl.deleteProgram(packer.program);
    } catch {
      // Ignore cleanup errors on lost contexts.
    }
  }
}

export function warmHalfPacker(gl: WebGL2RenderingContext): void {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.getParameter !== 'function'
    || typeof maybeGl.bindFramebuffer !== 'function'
    || typeof maybeGl.bindTexture !== 'function'
    || maybeGl.FRAMEBUFFER_BINDING === undefined
    || maybeGl.DRAW_FRAMEBUFFER === undefined
    || maybeGl.TEXTURE_BINDING_2D === undefined
    || maybeGl.TEXTURE_2D === undefined
  ) {
    return;
  }
  const prevDrawFbo = gl.getParameter(
    maybeGl.DRAW_FRAMEBUFFER_BINDING ?? gl.FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const prevActive = maybeGl.ACTIVE_TEXTURE !== undefined ? (gl.getParameter(maybeGl.ACTIVE_TEXTURE) as number) : null;
  if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
    gl.activeTexture(maybeGl.TEXTURE0);
  }
  const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  try {
    acquireHalfPacker(gl, 256, 512);
  } catch {
    // Best-effort warmup; fallback readback paths remain available.
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevDrawFbo);
  }
}

function acquireHalfPacker(
  gl: WebGL2RenderingContext,
  packedWidth: number,
  height: number,
): CachedHalfPacker | null {
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.createProgram !== 'function'
    || typeof maybeGl.createShader !== 'function'
    || typeof maybeGl.createVertexArray !== 'function'
    || typeof maybeGl.createTexture !== 'function'
    || typeof maybeGl.createFramebuffer !== 'function'
    || maybeGl.RGBA32UI === undefined
    || maybeGl.RGBA_INTEGER === undefined
    || maybeGl.UNSIGNED_INT === undefined
  ) {
    return null;
  }
  let packer = cachedHalfPackers.get(gl);
  if (!packer) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    const prog = gl.createProgram();
    const vao = gl.createVertexArray();
    if (!vs || !fs || !prog || !vao) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      if (prog) gl.deleteProgram(prog);
      if (vao) gl.deleteVertexArray(vao);
      return null;
    }
    gl.shaderSource(vs, HALF_PACK_VERTEX_GLSL);
    gl.compileShader(vs);
    gl.shaderSource(fs, HALF_PACK_FRAGMENT_GLSL);
    gl.compileShader(fs);
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      return null;
    }
    packer = {
      program: prog,
      vao,
      uSourceLoc: gl.getUniformLocation(prog, 'uSource'),
      uSrcOriginLoc: gl.getUniformLocation(prog, 'uSrcOrigin'),
      uDstOriginLoc: gl.getUniformLocation(prog, 'uDstOrigin'),
      uSrcMaxXLoc: gl.getUniformLocation(prog, 'uSrcMaxX'),
      atlasTexture: null,
      atlasFramebuffer: null,
      packedWidth: 0,
      height: 0,
    };
    cachedHalfPackers.set(gl, packer);
  }

  if (
    !packer.atlasTexture
    || !packer.atlasFramebuffer
    || packer.packedWidth < packedWidth
    || packer.height < height
  ) {
    const nextW = Math.max(packer.packedWidth, packedWidth);
    const nextH = Math.max(packer.height, height);
    if (packer.atlasFramebuffer) gl.deleteFramebuffer(packer.atlasFramebuffer);
    if (packer.atlasTexture) gl.deleteTexture(packer.atlasTexture);
    const tex = gl.createTexture();
    const fbo = gl.createFramebuffer();
    if (!tex || !fbo) {
      if (fbo) gl.deleteFramebuffer(fbo);
      if (tex) gl.deleteTexture(tex);
      packer.atlasTexture = null;
      packer.atlasFramebuffer = null;
      packer.packedWidth = 0;
      packer.height = 0;
      return null;
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32UI, nextW, nextH, 0, gl.RGBA_INTEGER, gl.UNSIGNED_INT, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      packer.atlasTexture = null;
      packer.atlasFramebuffer = null;
      packer.packedWidth = 0;
      packer.height = 0;
      return null;
    }
    packer.atlasTexture = tex;
    packer.atlasFramebuffer = fbo;
    packer.packedWidth = nextW;
    packer.height = nextH;
  }
  return packer;
}

function renderHalfPackedPairToAtlas(
  gl: WebGL2RenderingContext,
  packer: CachedHalfPacker,
  beforeTexture: SnapshotTexture,
  afterTexture: SnapshotTexture | null,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  placements: readonly PackedAtlasPlacement[],
  packedAtlasW: number,
  atlasHeight: number,
): void {
  const prevProgram = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null;
  const prevVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  const prevViewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const prevScissorBox = gl.getParameter(gl.SCISSOR_BOX) as Int32Array;
  const prevScissor = gl.isEnabled(gl.SCISSOR_TEST);
  const prevBlend = gl.isEnabled(gl.BLEND);
  try {
    if (prevBlend) gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, packer.atlasFramebuffer);
    gl.viewport(0, 0, packedAtlasW, afterTexture ? atlasHeight * 2 : atlasHeight);
    gl.enable(gl.SCISSOR_TEST);
    gl.useProgram(packer.program);
    gl.bindVertexArray(packer.vao);
    gl.activeTexture(gl.TEXTURE0);
    if (packer.uSourceLoc !== null) gl.uniform1i(packer.uSourceLoc, 0);

    const drawSet = (tex: SnapshotTexture, yOffset: number) => {
      gl.bindTexture(gl.TEXTURE_2D, tex.handle);
      for (const placement of placements) {
        const rect = rects[placement.rectIndex]!;
        const dstX2 = placement.dstX >>> 1;
        const dstY = yOffset + placement.dstY;
        const packedRectW = (rect.width + 1) >>> 1;
        gl.scissor(dstX2, dstY, packedRectW, rect.height);
        if (packer.uSrcOriginLoc !== null) gl.uniform2i(packer.uSrcOriginLoc, rect.x, placement.glY);
        if (packer.uDstOriginLoc !== null) gl.uniform2i(packer.uDstOriginLoc, dstX2, dstY);
        if (packer.uSrcMaxXLoc !== null) gl.uniform1i(packer.uSrcMaxXLoc, rect.x + rect.width - 1);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    };

    drawSet(beforeTexture, 0);
    if (afterTexture) {
      drawSet(afterTexture, atlasHeight);
    }
  } finally {
    if (prevBlend) gl.enable(gl.BLEND);
    gl.scissor(prevScissorBox[0]!, prevScissorBox[1]!, prevScissorBox[2]!, prevScissorBox[3]!);
    if (prevScissor) gl.enable(gl.SCISSOR_TEST);
    else gl.disable(gl.SCISSOR_TEST);
    gl.viewport(prevViewport[0]!, prevViewport[1]!, prevViewport[2]!, prevViewport[3]!);
    gl.bindVertexArray(prevVao);
    gl.useProgram(prevProgram);
  }
}

function unpackHalfPackedSingleBuffer(
  singleBuffer: ArrayBuffer,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  placements: readonly PackedAtlasPlacement[],
  packedAtlasW: number,
): RawTextureTileSnapshot[] {
  const u16Atlas = new Uint16Array(singleBuffer);
  const atlasPixelWidth = packedAtlasW * 2;
  const atlasStride = atlasPixelWidth * 4;
  const out: RawTextureTileSnapshot[] = new Array(rects.length);
  for (const placement of placements) {
    const rect = rects[placement.rectIndex]!;
    const rowValues = rect.width * 4;
    const totalValues = rect.height * rowValues;
    const baseX = placement.dstX * 4;
    let data: Uint16Array;
    if (rect.width === atlasPixelWidth && baseX === 0) {
      const start = placement.dstY * atlasStride;
      data = u16Atlas.subarray(start, start + totalValues);
    } else {
      data = new Uint16Array(totalValues);
      for (let row = 0; row < rect.height; row += 1) {
        const start = (placement.dstY + row) * atlasStride + baseX;
        data.set(u16Atlas.subarray(start, start + rowValues), row * rowValues);
      }
    }
    out[placement.rectIndex] = {
      role,
      storage: 'rgba16f-half',
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      glY: placement.glY,
      data,
    };
  }
  return out;
}

function unpackHalfPackedPairBuffer(
  pairBuffer: ArrayBuffer,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  placements: readonly PackedAtlasPlacement[],
  packedAtlasW: number,
  atlasHeight: number,
): { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] } {
  const u16Atlas = new Uint16Array(pairBuffer);
  const atlasPixelWidth = packedAtlasW * 2;
  const atlasStride = atlasPixelWidth * 4;
  const beforeOut: RawTextureTileSnapshot[] = new Array(rects.length);
  const afterOut: RawTextureTileSnapshot[] = new Array(rects.length);
  for (const placement of placements) {
    const rect = rects[placement.rectIndex]!;
    const rowValues = rect.width * 4;
    const totalValues = rect.height * rowValues;
    const baseX = placement.dstX * 4;
    let bData: Uint16Array;
    let aData: Uint16Array;
    if (rect.width === atlasPixelWidth && baseX === 0) {
      const bStart = placement.dstY * atlasStride;
      const aStart = (atlasHeight + placement.dstY) * atlasStride;
      bData = u16Atlas.subarray(bStart, bStart + totalValues);
      aData = u16Atlas.subarray(aStart, aStart + totalValues);
    } else {
      bData = new Uint16Array(totalValues);
      aData = new Uint16Array(totalValues);
      for (let row = 0; row < rect.height; row += 1) {
        const bStart = (placement.dstY + row) * atlasStride + baseX;
        const aStart = (atlasHeight + placement.dstY + row) * atlasStride + baseX;
        bData.set(u16Atlas.subarray(bStart, bStart + rowValues), row * rowValues);
        aData.set(u16Atlas.subarray(aStart, aStart + rowValues), row * rowValues);
      }
    }
    beforeOut[placement.rectIndex] = {
      role,
      storage: 'rgba16f-half',
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      glY: placement.glY,
      data: bData,
    };
    afterOut[placement.rectIndex] = {
      role,
      storage: 'rgba16f-half',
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
  let splitBatch = false;
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, sourceFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, beforeTexture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Raster tile source is not framebuffer complete.');
    }
    const storage = resolveCaptureStorage(gl, baseStorage, options);
    const maxTexSize = maybeGl.MAX_TEXTURE_SIZE !== undefined ? (gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number) : 0;

    if (options?.preferHalfFloat && baseStorage === 'rgba16f-float32' && storage === 'rgba16f-float32') {
      const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, beforeTexture.height, true);
      const packedAtlasW = Math.max(1, (atlasWidth + 1) >>> 1);
      const pairHeight = atlasHeight * 2;
      const packedBytes = packedAtlasW * pairHeight * 16;
      const exceedsHalfBounds = packedBytes > MAX_COALESCED_TILE_READBACK_BYTES
        || (Number.isFinite(maxTexSize) && maxTexSize > 0 && (packedAtlasW > maxTexSize || pairHeight > maxTexSize));
      if (packedBytes > 0 && !exceedsHalfBounds) {
        const packer = acquireHalfPacker(gl, packedAtlasW, pairHeight);
        if (packer) {
          renderHalfPackedPairToAtlas(gl, packer, beforeTexture, afterTexture, rects, placements, packedAtlasW, atlasHeight);
          gl.bindFramebuffer(gl.FRAMEBUFFER, packer.atlasFramebuffer);
          const pairBuffer = new ArrayBuffer(packedBytes);
          gl.readPixels(0, 0, packedAtlasW, pairHeight, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(pairBuffer));
          return unpackHalfPackedPairBuffer(pairBuffer, role, rects, placements, packedAtlasW, atlasHeight);
        }
      } else if (exceedsHalfBounds && rects.length > 1) {
        splitBatch = true;
      }
    }

    const ch = channels(storage);
    const readFormat = storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA;
    const readType = pixelType(gl, storage);
    if (needsTightAlignment(storage)) gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

    const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, beforeTexture.height);
    const pairHeight = atlasHeight * 2;
    const pairArea = atlasWidth * pairHeight;
    const pairBytes = pairArea * ch * bytesPerValue(storage);
    const exceedsAtlasBounds = pairBytes > MAX_COALESCED_TILE_READBACK_BYTES
      || (Number.isFinite(maxTexSize) && maxTexSize > 0 && (atlasWidth > maxTexSize || pairHeight > maxTexSize));
    if (pairArea <= 0 || exceedsAtlasBounds || splitBatch) {
      if ((exceedsAtlasBounds || splitBatch) && rects.length > 1) {
        splitBatch = true;
      } else {
        fallbackPair = true;
      }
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
            const totalValues = rect.height * rowValues;
            const bData = allocate(storage, totalValues);
            const aData = allocate(storage, totalValues);
            const baseX = placement.dstX * ch;
            if (rect.width === atlasWidth && baseX === 0) {
              const bStart = placement.dstY * atlasStride;
              const aStart = (atlasHeight + placement.dstY) * atlasStride;
              bData.set(atlasData.subarray(bStart, bStart + totalValues) as never, 0);
              aData.set(atlasData.subarray(aStart, aStart + totalValues) as never, 0);
            } else {
              for (let row = 0; row < rect.height; row += 1) {
                const bStart = (placement.dstY + row) * atlasStride + baseX;
                const aStart = (atlasHeight + placement.dstY + row) * atlasStride + baseX;
                bData.set(atlasData.subarray(bStart, bStart + rowValues) as never, row * rowValues);
                aData.set(atlasData.subarray(aStart, aStart + rowValues) as never, row * rowValues);
              }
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

  if (splitBatch) {
    const mid = rects.length >>> 1;
    const first = captureRawTextureTilePair(gl, beforeTexture, afterTexture, role, rects.slice(0, mid), options);
    const second = captureRawTextureTilePair(gl, beforeTexture, afterTexture, role, rects.slice(mid), options);
    return {
      before: [...first.before, ...second.before],
      after: [...first.after, ...second.after],
    };
  }

  if (fallbackPair) {
    return {
      before: captureRawTextureTiles(gl, beforeTexture, role, rects, options),
      after: captureRawTextureTiles(gl, afterTexture, role, rects, options),
    };
  }
  return { before: [], after: [] };
}

// ── 4. Fenced asynchronous capture ──────────────────────────────────────

export interface AsyncRawTextureTilePairCapture {
  pollReady: () => boolean;
  finishSync: () => { before: RawTextureTileSnapshot[]; after: RawTextureTileSnapshot[] };
  cancel: () => void;
}

/**
 * Initiates a non-blocking GPU-to-PBO half-float pair readback for large strokes
 * so `pointerup` never stalls the main thread waiting on a multi-tens-of-MB
 * synchronous `gl.readPixels` flush. Both source textures are rendered into the
 * integer pack atlas and queued into the PBO before this returns, so ephemeral
 * stroke backups can be recycled immediately.
 */
export function beginAsyncRawTextureTilePairCapture(
  gl: WebGL2RenderingContext,
  beforeTexture: SnapshotTexture,
  afterTexture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  options?: CaptureRawTextureTilesOptions,
): AsyncRawTextureTilePairCapture | null {
  if (
    rects.length === 0
    || beforeTexture.width !== afterTexture.width
    || beforeTexture.height !== afterTexture.height
    || beforeTexture.internalFormat !== afterTexture.internalFormat
    || beforeTexture.format !== afterTexture.format
    || beforeTexture.type !== afterTexture.type
  ) {
    return null;
  }
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  if (
    typeof maybeGl.createBuffer !== 'function'
    || typeof maybeGl.deleteBuffer !== 'function'
    || typeof maybeGl.bindBuffer !== 'function'
    || typeof maybeGl.bufferData !== 'function'
    || typeof maybeGl.getBufferSubData !== 'function'
    || typeof maybeGl.fenceSync !== 'function'
    || typeof maybeGl.clientWaitSync !== 'function'
    || typeof maybeGl.deleteSync !== 'function'
    || maybeGl.PIXEL_PACK_BUFFER === undefined
    || maybeGl.RGBA32UI === undefined
    || maybeGl.RGBA_INTEGER === undefined
    || maybeGl.UNSIGNED_INT === undefined
  ) {
    return null;
  }
  const baseStorage = rawTextureStorageForInternalFormat(gl, beforeTexture.internalFormat);
  if (baseStorage !== 'rgba16f-float32' || !options?.preferHalfFloat) {
    return null;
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
      return null;
    }
  }

  const maxTexSize = maybeGl.MAX_TEXTURE_SIZE !== undefined ? (gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number) : 0;
  const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, beforeTexture.height, true);
  const packedAtlasW = Math.max(1, (atlasWidth + 1) >>> 1);
  const pairHeight = atlasHeight * 2;
  const packedBytes = packedAtlasW * pairHeight * 16;
  if (
    packedBytes <= 0
    || packedBytes > MAX_COALESCED_TILE_READBACK_BYTES * 2
    || (Number.isFinite(maxTexSize) && maxTexSize > 0 && (packedAtlasW > maxTexSize || pairHeight > maxTexSize))
  ) {
    return null;
  }

  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  const previousPackBuffer = maybeGl.PIXEL_PACK_BUFFER_BINDING !== undefined
    ? (gl.getParameter(maybeGl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null)
    : null;
  const prevActive = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  gl.activeTexture(gl.TEXTURE0);
  const prevTex0 = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;

  let pbo: WebGLBuffer | null = null;
  let sync: WebGLSync | null = null;
  try {
    const packer = acquireHalfPacker(gl, packedAtlasW, pairHeight);
    if (!packer) {
      return null;
    }
    renderHalfPackedPairToAtlas(gl, packer, beforeTexture, afterTexture, rects, placements, packedAtlasW, atlasHeight);
    pbo = gl.createBuffer();
    if (!pbo) return null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, packer.atlasFramebuffer);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, packedBytes, gl.STREAM_READ);
    gl.readPixels(0, 0, packedAtlasW, pairHeight, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      gl.deleteBuffer(pbo);
      pbo = null;
      return null;
    }
    gl.flush();
  } catch {
    if (sync) gl.deleteSync(sync);
    if (pbo) gl.deleteBuffer(pbo);
    return null;
  } finally {
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    gl.activeTexture(prevActive);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
  }

  const capturedPbo = pbo;
  const capturedSync = sync;
  let settled = false;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    try {
      gl.deleteSync(capturedSync);
      gl.deleteBuffer(capturedPbo);
    } catch {
      // Ignore cleanup errors on lost contexts.
    }
  };

  return {
    pollReady: () => {
      if (settled || gl.isContextLost()) return true;
      const status = gl.clientWaitSync(capturedSync, 0, 0);
      return status === gl.ALREADY_SIGNALED || status === gl.CONDITION_SATISFIED || status === gl.WAIT_FAILED;
    },
    finishSync: () => {
      if (settled) {
        return { before: [], after: [] };
      }
      const prevPackBuf = maybeGl.PIXEL_PACK_BUFFER_BINDING !== undefined
        ? (gl.getParameter(maybeGl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null)
        : null;
      try {
        // WebGL2 sets MAX_CLIENT_WAIT_TIMEOUT_WEBGL = 0 on browser main threads
        // and raises GL_INVALID_OPERATION for any non-zero timeout; flush with 0
        // and let getBufferSubData synchronize with the queued PBO write.
        if (!gl.isContextLost()) {
          gl.clientWaitSync(capturedSync, gl.SYNC_FLUSH_COMMANDS_BIT, 0);
        }
        const pairBuffer = new ArrayBuffer(packedBytes);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, capturedPbo);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, new Uint32Array(pairBuffer));
        return unpackHalfPackedPairBuffer(pairBuffer, role, rects, placements, packedAtlasW, atlasHeight);
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPackBuf);
        cleanup();
      }
    },
    cancel: cleanup,
  };
}

export function captureRawTextureTiles(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  rects: readonly { x: number; y: number; width: number; height: number }[],
  options?: CaptureRawTextureTilesOptions,
): RawTextureTileSnapshot[] {
  const baseStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPack = gl.getParameter(gl.PACK_ALIGNMENT) as number;
  const prevActive = maybeGl.ACTIVE_TEXTURE !== undefined ? (gl.getParameter(maybeGl.ACTIVE_TEXTURE) as number) : null;
  if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
    gl.activeTexture(maybeGl.TEXTURE0);
  }
  const prevTex0 = maybeGl.TEXTURE_BINDING_2D !== undefined
    ? (gl.getParameter(maybeGl.TEXTURE_BINDING_2D) as WebGLTexture | null)
    : null;
  const result: RawTextureTileSnapshot[] = [];
  let framebuffer: WebGLFramebuffer | null = null;
  let splitSingleBatch = false;
  try {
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

    if (rects.length === 0) {
      framebuffer = gl.createFramebuffer();
      if (!framebuffer) throw new Error('Unable to create a framebuffer for raster tile history.');
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Raster tile source is not framebuffer complete.');
      return result;
    }

    if (options?.preferHalfFloat && baseStorage === 'rgba16f-float32') {
      const maxTexSize = maybeGl.MAX_TEXTURE_SIZE !== undefined ? (gl.getParameter(maybeGl.MAX_TEXTURE_SIZE) as number) : 0;
      const { atlasWidth, atlasHeight, placements } = packAtlasPlacements(rects, texture.height, true);
      const packedAtlasW = Math.max(1, (atlasWidth + 1) >>> 1);
      const packedBytes = packedAtlasW * atlasHeight * 16;
      const exceedsHalfBounds = (rects.length > 1 && packedBytes > MAX_COALESCED_TILE_READBACK_BYTES)
        || (Number.isFinite(maxTexSize) && maxTexSize > 0 && (packedAtlasW > maxTexSize || atlasHeight > maxTexSize));
      if (packedBytes > 0 && !exceedsHalfBounds) {
        const packer = acquireHalfPacker(gl, packedAtlasW, atlasHeight);
        if (packer) {
          renderHalfPackedPairToAtlas(gl, packer, texture, null, rects, placements, packedAtlasW, atlasHeight);
          gl.bindFramebuffer(gl.FRAMEBUFFER, packer.atlasFramebuffer);
          const singleBuffer = new ArrayBuffer(packedBytes);
          gl.readPixels(0, 0, packedAtlasW, atlasHeight, gl.RGBA_INTEGER, gl.UNSIGNED_INT, new Uint32Array(singleBuffer));
          return unpackHalfPackedSingleBuffer(singleBuffer, role, rects, placements, packedAtlasW);
        }
      } else if (exceedsHalfBounds && rects.length > 1) {
        splitSingleBatch = true;
      }
    }

    if (!splitSingleBatch) {
      framebuffer = gl.createFramebuffer();
      if (!framebuffer) throw new Error('Unable to create a framebuffer for raster tile history.');
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Raster tile source is not framebuffer complete.');
      const storage = resolveCaptureStorage(gl, baseStorage, options);
      const ch = channels(storage);
      const bytesPerElement = bytesPerValue(storage);
      const readFormat = storage === 'r8' || storage === 'r16f-half' ? gl.RED : gl.RGBA;
      const readType = pixelType(gl, storage);
      if (needsTightAlignment(storage)) gl.pixelStorei(gl.PACK_ALIGNMENT, 1);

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
    }
  } finally {
    if (maybeGl.TEXTURE0 !== undefined && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(maybeGl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, prevTex0);
    }
    if (prevActive !== null && typeof maybeGl.activeTexture === 'function') {
      gl.activeTexture(prevActive);
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPack);
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
  }
  if (splitSingleBatch) {
    const mid = rects.length >>> 1;
    return [
      ...captureRawTextureTiles(gl, texture, role, rects.slice(0, mid), options),
      ...captureRawTextureTiles(gl, texture, role, rects.slice(mid), options),
    ];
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
