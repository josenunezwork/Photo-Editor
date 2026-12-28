import type { Texture } from './texture';
import { glErrorsSeen, glPerCallErrorChecksEnabled, throwOnGlBatchError, throwOnGlCallError } from './glErrorPolicy';
import {
  acquireHalfPackStrip,
  MAX_HALF_PACK_STRIP_BYTES,
  unpackHalfPackedRows,
  withHalfPackStripPass,
} from './halfPacker';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from './rawTextureLimits';
import { waitGpuFenceAsync, whenGpuCaughtUp } from './waitGpuFence';
import { rememberedParameter } from './rememberedGlState';

export { MAX_RAW_TEXTURE_SNAPSHOT_BYTES };
export const RAW_TEXTURE_SNAPSHOT_VERSION = 1 as const;
export const RAW_TEXTURE_SNAPSHOT_ORIGIN = 'webgl-lower-left' as const;

export type RawTextureSnapshotRole = 'resource-color' | 'resource-mask' | 'selection-mask';
export type RawTextureSnapshotStorage = 'rgba16f-float32' | 'rgba8' | 'r16f-half' | 'r8';

interface RawTextureSnapshotBase {
  version: typeof RAW_TEXTURE_SNAPSHOT_VERSION;
  role: RawTextureSnapshotRole;
  width: number;
  height: number;
  /**
   * The first row is the first row returned by WebGL readPixels. Restoring
   * feeds that same row order to texImage2D, so no lossy or ambiguous flip is
   * introduced by the recovery boundary.
   */
  origin: typeof RAW_TEXTURE_SNAPSHOT_ORIGIN;
}

export interface RawFloatTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba16f-float32';
  data: Float32Array;
}

export interface RawHalfTextureSnapshot extends RawTextureSnapshotBase {
  /** Native R16F bit-patterns read and restored with RED/HALF_FLOAT. */
  storage: 'r16f-half';
  data: Uint16Array;
}

export interface RawByteTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba8' | 'r8';
  data: Uint8Array;
}

export type RawTextureSnapshot = RawFloatTextureSnapshot | RawHalfTextureSnapshot | RawByteTextureSnapshot;

/**
 * RGBA16F colour kept as its native binary16 bit-patterns (8 B/px). Only the
 * context-loss checkpoint holds this form: the texture already stores exactly
 * these bits, so keeping them is lossless at half the bytes of Float32.
 */
export interface RawHalfColorTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba16f-half';
  data: Uint16Array;
}

/**
 * RGBA16F colour whose every half value is exactly the binary16 an 8-bit code
 * b becomes (round to nearest even of b/255), held as those codes (4 B/px).
 * Context-checkpoint only, chosen per texture after readback; restore expands
 * the codes through {@link HALF_BITS_OF_BYTE}, which is the identity on the
 * texture's own bits. Any other half value keeps the texture in `rgba16f-half`.
 */
export interface RawByteColorTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba16f-u8';
  data: Uint8Array;
}

/**
 * RGBA8 whose every pixel is (v, v, v, 255), held as v alone (1 B/px): what every layer mask, and every History copy of
 * one, holds. Context-checkpoint only, chosen per texture after readback; any other pixel keeps the texture in `rgba8`.
 */
export interface RawGrayTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba8-gray';
  data: Uint8Array;
}

/** What a context checkpoint holds per texture: every plain snapshot form, plus half-bit and exact 8-bit colour and gray. */
export type CheckpointTextureSnapshot = RawTextureSnapshot | RawHalfColorTextureSnapshot | RawByteColorTextureSnapshot | RawGrayTextureSnapshot;
export type CheckpointTextureStorage = RawTextureSnapshotStorage | 'rgba16f-half' | 'rgba16f-u8' | 'rgba8-gray';

/** The mutation witness is optional so plain test doubles stay valid; without it async capture never yields mid-submission. */
type SnapshotTexture = Pick<Texture, 'format' | 'handle' | 'height' | 'internalFormat' | 'type' | 'width'>
  & Partial<Pick<Texture, 'storageMutationGeneration'>>;
type SnapshotUploadTarget = Pick<Texture, 'height' | 'internalFormat' | 'uploadPixels' | 'width'>;

const RGBA_CHANNELS = 4;

/** Every native layout a snapshot, a checkpoint or a history tile holds. */
type RawStorage = CheckpointTextureStorage;

export function isSingleChannelStorage(storage: RawStorage): storage is 'r16f-half' | 'r8' {
  return storage === 'r16f-half' || storage === 'r8';
}

export function rawStorageChannels(storage: RawStorage): number {
  return storage === 'rgba8-gray' || isSingleChannelStorage(storage) ? 1 : RGBA_CHANNELS;
}

export function rawStorageBytesPerValue(storage: RawStorage): number {
  return storage === 'rgba16f-float32' ? 4 : storage === 'rgba16f-half' || storage === 'r16f-half' ? 2 : 1;
}

export function rawStorageReadFormat(gl: Pick<WebGL2RenderingContext, 'RED' | 'RGBA'>, storage: RawStorage): number {
  return isSingleChannelStorage(storage) ? gl.RED : gl.RGBA;
}

export function rawStoragePixelType(
  gl: Pick<WebGL2RenderingContext, 'FLOAT' | 'HALF_FLOAT' | 'UNSIGNED_BYTE'>,
  storage: RawStorage,
): number {
  return storage === 'rgba16f-float32'
    ? gl.FLOAT
    : storage === 'rgba16f-half' || storage === 'r16f-half'
      ? gl.HALF_FLOAT
      : gl.UNSIGNED_BYTE;
}

export function allocateRawStorage(storage: RawStorage, values: number): Float32Array | Uint16Array | Uint8Array {
  return storage === 'rgba16f-float32'
    ? new Float32Array(values)
    : storage === 'rgba16f-half' || storage === 'r16f-half'
      ? new Uint16Array(values)
      : new Uint8Array(values);
}

function validatePositiveInteger(value: number, label: string): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(label + ' must be a positive integer.');
  }

  return value;
}

export function validateRawSnapshotByteLimit(maxBytes: number): number {
  const checked = validatePositiveInteger(maxBytes, 'Raw texture snapshot byte limit');

  if (checked > MAX_RAW_TEXTURE_SNAPSHOT_BYTES) {
    throw new Error(
      'Raw texture snapshot byte limit cannot exceed the engine ceiling of '
        + MAX_RAW_TEXTURE_SNAPSHOT_BYTES.toLocaleString('en-US')
        + ' bytes.',
    );
  }

  return checked;
}

export function checkedRawTextureSnapshotByteLength(
  width: number,
  height: number,
  storage: RawStorage,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  label = 'Raw texture snapshot',
): number {
  const checkedWidth = validatePositiveInteger(width, label + ' width');
  const checkedHeight = validatePositiveInteger(height, label + ' height');
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
  const byteLength = checkedWidth * checkedHeight * rawStorageChannels(storage) * rawStorageBytesPerValue(storage);

  if (!Number.isSafeInteger(byteLength) || byteLength > checkedLimit) {
    throw new Error(
      label
        + ' requires '
        + byteLength.toLocaleString('en-US')
        + ' bytes; the configured limit is '
        + checkedLimit.toLocaleString('en-US')
        + ' bytes.',
    );
  }

  return byteLength;
}

export function rawTextureStorageForInternalFormat(
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  internalFormat: number,
): RawTextureSnapshotStorage {
  if (internalFormat === gl.RGBA16F) {
    return 'rgba16f-float32';
  }

  if (internalFormat === gl.RGBA8) {
    return 'rgba8';
  }
  if (internalFormat === gl.R16F) return 'r16f-half';
  if (internalFormat === gl.R8) return 'r8';

  throw new Error('Raw recovery snapshots only support RGBA16F, RGBA8, R16F and R8 textures.');
}

/** The checkpoint storage for a texture: RGBA16F keeps its native half bits; every other format is unchanged. */
export function checkpointTextureStorageForInternalFormat(
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  internalFormat: number,
): CheckpointTextureStorage {
  const storage = rawTextureStorageForInternalFormat(gl, internalFormat);
  return storage === 'rgba16f-float32' ? 'rgba16f-half' : storage;
}

/** The fewest bytes a checkpoint can hold a texture in: which exact form it takes is known only once its pixels are read. */
export function checkpointTextureFloorByteLength(
  gl: Pick<WebGL2RenderingContext, 'R16F' | 'R8' | 'RGBA16F' | 'RGBA8'>,
  texture: Pick<Texture, 'height' | 'internalFormat' | 'width'>,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  label?: string,
): number {
  const storage = checkpointTextureStorageForInternalFormat(gl, texture.internalFormat);
  return checkedRawTextureSnapshotByteLength(texture.width, texture.height,
    storage === 'rgba16f-half' ? 'rgba16f-u8' : storage === 'rgba8' ? 'rgba8-gray' : storage, maxBytes, label);
}

/** Plain snapshots: refuses the checkpoint-only forms. */
export function assertValidRawTextureSnapshot(
  snapshot: RawTextureSnapshot,
  expectedRole?: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  assertValidSnapshotShape(snapshot, expectedRole, maxBytes, false);
}

/** Context checkpoint snapshots: also accepts the forms only a checkpoint holds. */
export function assertValidCheckpointTextureSnapshot(
  snapshot: CheckpointTextureSnapshot,
  expectedRole?: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  assertValidSnapshotShape(snapshot, expectedRole, maxBytes, true);
}

function assertValidSnapshotShape(
  snapshot: CheckpointTextureSnapshot,
  expectedRole: RawTextureSnapshotRole | undefined,
  maxBytes: number,
  checkpoint: boolean,
): void {
  if (snapshot.version !== RAW_TEXTURE_SNAPSHOT_VERSION) {
    throw new Error('Unsupported raw texture snapshot version.');
  }

  if (snapshot.origin !== RAW_TEXTURE_SNAPSHOT_ORIGIN) {
    throw new Error('Raw texture snapshot has an unsupported row origin.');
  }

  if (expectedRole && snapshot.role !== expectedRole) {
    throw new Error('Raw texture snapshot role does not match the requested resource.');
  }

  if (snapshot.role === 'resource-mask' && snapshot.storage !== 'rgba8' && !(checkpoint && snapshot.storage === 'rgba8-gray')) {
    throw new Error('Mask recovery snapshots must use exact RGBA8 storage.');
  }
  if (snapshot.role === 'selection-mask' && !isSingleChannelStorage(snapshot.storage) && snapshot.storage !== 'rgba8') {
    throw new Error('Selection recovery snapshots must use exact single-channel R16F/R8 or legacy RGBA8 storage.');
  }

  // Storage tag and array type first: the byte length below trusts the tag.
  const storage: string = snapshot.storage;
  if (storage === 'rgba16f-float32') {
    if (!(snapshot.data instanceof Float32Array)) {
      throw new Error('RGBA16F recovery snapshots require Float32Array data.');
    }
  } else if (storage === 'rgba16f-half') {
    if (!checkpoint) throw new Error('Half-bit RGBA16F snapshots are only valid inside a context checkpoint.');
    if (snapshot.role !== 'resource-color') throw new Error('Half-bit RGBA16F snapshots must hold layer colour.');
    if (!(snapshot.data instanceof Uint16Array)) throw new Error('Half-bit RGBA16F snapshots require Uint16Array data.');
  } else if (storage === 'rgba16f-u8') {
    if (!checkpoint) throw new Error('8-bit RGBA16F snapshots are only valid inside a context checkpoint.');
    if (snapshot.role !== 'resource-color') throw new Error('8-bit RGBA16F snapshots must hold layer colour.');
    if (!(snapshot.data instanceof Uint8Array)) throw new Error('8-bit RGBA16F snapshots require Uint8Array data.');
  } else if (storage === 'rgba8-gray') {
    if (!checkpoint) throw new Error('Gray RGBA8 snapshots are only valid inside a context checkpoint.');
    if (!(snapshot.data instanceof Uint8Array)) throw new Error('Gray RGBA8 snapshots require Uint8Array data.');
  } else if (storage === 'r16f-half') {
    if (!(snapshot.data instanceof Uint16Array)) throw new Error('R16F recovery snapshots require Uint16Array data.');
  } else if (storage === 'rgba8' || storage === 'r8') {
    if (!(snapshot.data instanceof Uint8Array)) throw new Error('RGBA8 recovery snapshots require Uint8Array data.');
  } else {
    throw new Error('Raw texture snapshot has an unsupported storage.');
  }

  const byteLength = checkedRawTextureSnapshotByteLength(
    snapshot.width,
    snapshot.height,
    snapshot.storage,
    maxBytes,
  );
  const expectedValues = snapshot.width * snapshot.height * rawStorageChannels(snapshot.storage);

  if (snapshot.data.length !== expectedValues || snapshot.data.byteLength !== byteLength) {
    throw new Error(
      'Raw texture snapshot data length does not match '
        + snapshot.width.toString()
        + ' × '
        + snapshot.height.toString()
        + ' RGBA storage.',
    );
  }
}

function throwIfContextLost(gl: WebGL2RenderingContext, operation: string): void {
  if (gl.isContextLost()) {
    throw new Error('Cannot ' + operation + ' after the WebGL context is lost.');
  }
}

/** Resolves the texture's storage and refuses a texture whose channels or format cannot carry `role`. */
function captureStorageFor(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  checkpoint = false,
): RawStorage {
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  const singleChannel = isSingleChannelStorage(storage);
  if (role === 'resource-mask' && singleChannel) {
    throw new Error('Raw recovery snapshot texture channels do not match its resource role.');
  }
  if (role === 'selection-mask' && !singleChannel && storage !== 'rgba8') {
    throw new Error('Raw recovery snapshot texture channels do not match its resource role.');
  }
  if (texture.format !== rawStorageReadFormat(gl, storage)) {
    throw new Error('Raw recovery snapshot texture format does not match its storage.');
  }
  return checkpoint && storage === 'rgba16f-float32' ? 'rgba16f-half' : storage;
}

/**
 * True when this context reads `texture` as RGBA/HALF_FLOAT, so half bits come
 * back untouched (NaN payloads included). WebGL2 only guarantees RGBA/FLOAT for
 * float colour buffers, so anything else reads Float32 and converts per strip.
 */
function halfColorReadsNatively(gl: WebGL2RenderingContext, texture: SnapshotTexture): boolean {
  const formatKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_FORMAT;
  const typeKey = (gl as Partial<WebGL2RenderingContext>).IMPLEMENTATION_COLOR_READ_TYPE;
  if (formatKey === undefined || typeKey === undefined) return false;
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) return false;
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
    return gl.getParameter(formatKey) === gl.RGBA && gl.getParameter(typeKey) === gl.HALF_FLOAT;
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
    gl.deleteFramebuffer(framebuffer);
  }
}

/** The layout pixels cross the GPU boundary in; differs from `storage` only for half colour read as Float32. */
function transferStorageFor(gl: WebGL2RenderingContext, texture: SnapshotTexture, storage: RawStorage): RawStorage {
  if (storage !== 'rgba16f-half') return storage;
  return halfColorReadsNatively(gl, texture) ? 'rgba16f-half' : 'rgba16f-float32';
}

/**
 * IEEE binary32 bits -> binary16 bits, round to nearest even. Every value that
 * came from a half texture is exactly representable, so for checkpoint
 * readback this is the identity on the texture's own bits (denormals and
 * infinities included; a NaN keeps the top ten payload bits, which is all of a
 * half NaN's payload).
 */
export function float32BitsToHalfBits(bits: number): number {
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  const mantissa = bits & 0x7f_ffff;
  if (exponent === 0xff) {
    if (mantissa === 0) return sign | 0x7c00;
    const payload = mantissa >>> 13;
    return sign | 0x7c00 | (payload === 0 ? 0x200 : payload);
  }
  const halfExponent = exponent - 112;
  if (halfExponent >= 31) return sign | 0x7c00;
  if (halfExponent <= 0) {
    if (halfExponent < -10) return sign;
    const full = mantissa | 0x80_0000;
    const shift = 14 - halfExponent;
    let halfMantissa = full >>> shift;
    const remainder = full & ((1 << shift) - 1);
    const halfway = 1 << (shift - 1);
    if (remainder > halfway || (remainder === halfway && (halfMantissa & 1) === 1)) halfMantissa += 1;
    // A carry into bit 10 is exactly the smallest normal half's encoding.
    return sign | halfMantissa;
  }
  let halfMantissa = mantissa >>> 13;
  const remainder = mantissa & 0x1fff;
  if (remainder > 0x1000 || (remainder === 0x1000 && (halfMantissa & 1) === 1)) halfMantissa += 1;
  let roundedExponent = halfExponent;
  if (halfMantissa === 0x400) {
    halfMantissa = 0;
    roundedExponent += 1;
    if (roundedExponent >= 31) return sign | 0x7c00;
  }
  return sign | (roundedExponent << 10) | halfMantissa;
}

/**
 * After a native bulk conversion: rewrites every NaN half (exponent 0x1f, non-zero mantissa) with the
 * reference conversion so payloads stay exact. Four 32-bit words (eight halves) are screened at a time:
 * a half is a NaN exactly when (half & 0x7fff) + 0x03ff carries into bit 15.
 */
function patchNativeNaNs(bits: Uint32Array, target: Uint16Array, targetOffset: number): void {
  const length = bits.length;
  const fixRange = (from: number, to: number): void => {
    for (let index = from; index < to; index += 1) {
      if ((target[targetOffset + index]! & 0x7fff) > 0x7c00) target[targetOffset + index] = float32BitsToHalfBits(bits[index]!);
    }
  };
  if (((target.byteOffset + targetOffset * 2) & 3) !== 0) {
    fixRange(0, length);
    return;
  }
  const words = new Uint32Array(target.buffer, target.byteOffset + targetOffset * 2, length >>> 1);
  const blocks = words.length & ~3;
  for (let word = 0; word < blocks; word += 4) {
    const any = ((words[word]! & 0x7fff_7fff) + 0x03ff_03ff)
      | ((words[word + 1]! & 0x7fff_7fff) + 0x03ff_03ff)
      | ((words[word + 2]! & 0x7fff_7fff) + 0x03ff_03ff)
      | ((words[word + 3]! & 0x7fff_7fff) + 0x03ff_03ff);
    if ((any & 0x8000_8000) !== 0) fixRange(word * 2, word * 2 + 8);
  }
  fixRange(blocks * 2, length);
}

/** Converts `source` Float32 values into half bits at `target[targetOffset...]`. */
export function writeFloat32AsHalfBits(source: Float32Array, target: Uint16Array, targetOffset = 0): void {
  if (!Number.isInteger(targetOffset) || targetOffset < 0) throw new Error('Half-bit conversion target offset must be a non-negative integer.');
  if (targetOffset + source.length > target.length) throw new Error('Half-bit conversion target is too short.');
  const bits = new Uint32Array(source.buffer, source.byteOffset, source.length);
  const Float16ArrayCtor = (globalThis as { readonly Float16Array?: new (buffer: ArrayBufferLike, byteOffset: number, length: number) => { set(source: Float32Array): void } }).Float16Array;
  // Shared backing store: the bulk write would overwrite source bits before the NaN patch reads them.
  if (Float16ArrayCtor !== undefined && source.length > 0 && source.buffer !== target.buffer) {
    // Native bulk conversion (round to nearest even, same as the loop below), then restore exact NaN
    // payloads: the engine may canonicalise a NaN, the reference keeps the top ten payload bits.
    new Float16ArrayCtor(target.buffer, target.byteOffset + targetOffset * 2, source.length).set(source);
    patchNativeNaNs(bits, target, targetOffset);
    return;
  }
  for (let index = 0; index < bits.length; index += 1) {
    const value = bits[index]!;
    // Fast paths for transparent zero, opaque one, and finite normal half exponents (1..30).
    if (value === 0) {
      target[targetOffset + index] = 0;
    } else if (value === 0x3f80_0000) {
      target[targetOffset + index] = 0x3c00;
    } else {
      const exponent = (value >>> 23) & 0xff;
      if (exponent > 112 && exponent < 143) {
        // Round-to-nearest-even inlined; a mantissa carry at exponent 142 lands on 0x7c00 (Infinity).
        target[targetOffset + index] = ((value >>> 16) & 0x8000)
          | (((exponent - 112) << 10) + (((value & 0x7f_ffff) + 0x0fff + ((value >>> 13) & 1)) >>> 13));
      } else {
        target[targetOffset + index] = float32BitsToHalfBits(value);
      }
    }
  }
}

/** binary16 bits -> the number they encode (exact). */
function halfBitsToNumber(bits: number): number {
  const sign = (bits & 0x8000) === 0 ? 1 : -1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x3ff;
  if (exponent === 0) return sign * mantissa * 2 ** -24;
  if (exponent === 0x1f) return mantissa === 0 ? sign * Infinity : Number.NaN;
  return sign * (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/**
 * The binary16 bits of `b / 255` for every 8-bit code b, rounded to nearest
 * (ties cannot occur: b/255 is never a half midpoint). Chosen as the nearest of
 * the neighbouring patterns in double precision, so no float32 double rounding.
 */
export const HALF_BITS_OF_BYTE: Uint16Array = Uint16Array.from({ length: 256 }, (_, code) => {
  const value = code / 255;
  const guess = float32BitsToHalfBits(new Uint32Array(new Float32Array([value]).buffer)[0]!);
  let best = guess;
  for (const candidate of [guess - 1, guess + 1]) {
    if (candidate < 0 || candidate > 0x7bff) continue;
    if (Math.abs(halfBitsToNumber(candidate) - value) < Math.abs(halfBitsToNumber(best) - value)) best = candidate;
  }
  return best;
});

let byteOfHalfBits: Int16Array | null = null;

/** Inverse of {@link HALF_BITS_OF_BYTE}: the code for a half pattern, or -1 when no code maps to it. */
function byteOfHalfBitsTable(): Int16Array {
  if (!byteOfHalfBits) {
    const table = new Int16Array(65_536).fill(-1);
    for (let code = 0; code < 256; code += 1) table[HALF_BITS_OF_BYTE[code]!] = code;
    byteOfHalfBits = table;
  }
  return byteOfHalfBits;
}

/**
 * Writes `source[start..end)` as 8-bit codes into `target` at the same indices.
 * Returns false at the first half value that is not exactly some code's half
 * (then `target` holds a partial write the caller must discard).
 */
function writeExactHalfAsBytes(source: Uint16Array, target: Uint8Array, start: number, end: number): boolean {
  const table = byteOfHalfBitsTable();
  for (let index = start; index < end; index += 1) {
    const code = table[source[index]!]!;
    if (code < 0) return false;
    target[index] = code;
  }
  return true;
}

/** The 8-bit codes of `halfBits` when every value is exactly a code's half; otherwise null. */
export function exactHalfColorAsBytes(halfBits: Uint16Array): Uint8Array | null {
  const bytes = new Uint8Array(halfBits.length);
  return writeExactHalfAsBytes(halfBits, bytes, 0, halfBits.length) ? bytes : null;
}

/** Half values an 8-bit sRGB colour code, or an 8-bit alpha code, becomes on the GPU: bit 0 for colour, bit 1 for alpha. */
let srgbByteHalves: Uint8Array | null = null;

function srgbByteHalvesTable(): Uint8Array {
  if (srgbByteHalves) return srgbByteHalves;
  const table = new Uint8Array(65_536);
  const float = new Float32Array(1);
  const bits = new Uint32Array(float.buffer);
  const mark = (value: number, bit: number) => {
    float[0] = value;
    table[float32BitsToHalfBits(bits[0]!)]! |= bit;
  };
  for (let code = 0; code < 256; code += 1) {
    const unit = code / 255;
    mark(unit <= 0.04045 ? unit / 12.92 : Math.pow((unit + 0.055) / 1.055, 2.4), 1);
    mark(unit, 2);
  }
  srgbByteHalves = table;
  return table;
}

/**
 * True when every linear RGBA half value is exactly the one an 8-bit sRGB code uploads as, so an 8-bit copy loses
 * nothing. A GPU whose `pow` rounds differently answers false, which stores more than needed and never less.
 */
export function halfColorHoldsOnlySrgbBytes(halfBits: Uint16Array): boolean {
  const table = srgbByteHalvesTable();
  for (let index = 0; index < halfBits.length; index += 4) {
    if ((table[halfBits[index]!]! & table[halfBits[index + 1]!]! & table[halfBits[index + 2]!]! & 1) === 0
      || (table[halfBits[index + 3]!]! & 2) === 0) return false;
  }
  return true;
}

/** Swaps rows end for end in place: GPU rows run bottom up, every stored raster runs top down. */
function flipHalfRows(data: Uint16Array, width: number, height: number): Uint16Array {
  const rowValues = width * RGBA_CHANNELS;
  const held = new Uint16Array(rowValues);
  for (let top = 0, bottom = height - 1; top < bottom; top += 1, bottom -= 1) {
    held.set(data.subarray(top * rowValues, (top + 1) * rowValues));
    data.copyWithin(top * rowValues, bottom * rowValues, (bottom + 1) * rowValues);
    data.set(held, bottom * rowValues);
  }
  return data;
}

type TopDownRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

/** The native half bits of an RGBA16F colour texture's rectangle, rows top down. Blocking. */
export function readHalfColorTopDown(gl: WebGL2RenderingContext, texture: SnapshotTexture, rect: TopDownRect): Uint16Array {
  throwIfContextLost(gl, 'read layer pixels');
  checkedRawTextureSnapshotByteLength(rect.w, rect.h, 'rgba16f-half');
  const data = readRawTextureRect(gl, texture, 'rgba16f-half', transferStorageFor(gl, texture, 'rgba16f-half'),
    rect.x, texture.height - rect.y - rect.h, rect.w, rect.h) as Uint16Array;
  return flipHalfRows(data, rect.w, rect.h);
}

/** As {@link readHalfColorTopDown}, without blocking the page on the GPU. Rejects if the texture changes while it is read. */
export async function readHalfColorTopDownAsync(gl: WebGL2RenderingContext, texture: SnapshotTexture, rect: TopDownRect, signal?: AbortSignal): Promise<Uint16Array> {
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') return readHalfColorTopDown(gl, texture, rect);
  throwIfContextLost(gl, 'read layer pixels');
  checkedRawTextureSnapshotByteLength(rect.w, rect.h, 'rgba16f-half');
  const data = await readRawTextureRectAsync(gl, texture, 'rgba16f-half', transferStorageFor(gl, texture, 'rgba16f-half'),
    rect.x, texture.height - rect.y - rect.h, rect.w, rect.h, signal) as Uint16Array;
  return flipHalfRows(data, rect.w, rect.h);
}

/** Values scanned between clock checks in the async downgrade (about 1 ms of work). */
const DOWNGRADE_CHUNK_VALUES = 1 << 20;

/** As {@link exactHalfColorAsBytes}, yielding to the event loop every few milliseconds. */
async function exactHalfColorAsBytesAsync(halfBits: Uint16Array, signal?: AbortSignal): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(halfBits.length);
  let sliceStart = performance.now();
  for (let start = 0; start < halfBits.length; start += DOWNGRADE_CHUNK_VALUES) {
    const end = Math.min(halfBits.length, start + DOWNGRADE_CHUNK_VALUES);
    if (!writeExactHalfAsBytes(halfBits, bytes, start, end)) return null;
    if (end < halfBits.length && performance.now() - sliceStart >= 3.5) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (signal?.aborted) throw new Error('Raw texture capture aborted.');
      sliceStart = performance.now();
    }
  }
  return bytes;
}

/** 8-bit codes -> their exact half bits (the inverse of the downgrade). */
export function expandBytesToHalfBits(bytes: Uint8Array): Uint16Array {
  const halfBits = new Uint16Array(bytes.length);
  for (let index = 0; index < bytes.length; index += 1) halfBits[index] = HALF_BITS_OF_BYTE[bytes[index]!]!;
  return halfBits;
}

/** Writes the gray value of `rgba[start..end)` (pixels) into `target`; false at the first pixel that is not (v, v, v, 255). */
function writeExactGray(rgba: Uint8Array, target: Uint8Array, start: number, end: number): boolean {
  for (let pixel = start, at = start * 4; pixel < end; pixel += 1, at += 4) {
    const value = rgba[at]!;
    if (rgba[at + 1] !== value || rgba[at + 2] !== value || rgba[at + 3] !== 255) return false;
    target[pixel] = value;
  }
  return true;
}

/** The gray values of `rgba` when every pixel is exactly (v, v, v, 255); otherwise null. */
function exactGray(rgba: Uint8Array): Uint8Array | null {
  const gray = new Uint8Array(rgba.length / 4);
  return writeExactGray(rgba, gray, 0, gray.length) ? gray : null;
}

/** As {@link exactGray}, yielding to the event loop every few milliseconds. */
async function exactGrayAsync(rgba: Uint8Array, signal?: AbortSignal): Promise<Uint8Array | null> {
  const gray = new Uint8Array(rgba.length / 4);
  let sliceStart = performance.now();
  for (let start = 0; start < gray.length; start += DOWNGRADE_CHUNK_VALUES) {
    const end = Math.min(gray.length, start + DOWNGRADE_CHUNK_VALUES);
    if (!writeExactGray(rgba, gray, start, end)) return null;
    if (end < gray.length && performance.now() - sliceStart >= 3.5) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (signal?.aborted) throw new Error('Raw texture capture aborted.');
      sliceStart = performance.now();
    }
  }
  return gray;
}

/** Gray values -> the RGBA8 pixels they stand for (the inverse of {@link exactGray}). */
export function expandGrayToRgba(gray: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(gray.length * 4);
  for (let pixel = 0, at = 0; pixel < gray.length; pixel += 1, at += 4) {
    rgba[at] = rgba[at + 1] = rgba[at + 2] = gray[pixel]!;
    rgba[at + 3] = 255;
  }
  return rgba;
}

/** Rows per conversion or GPU half-pack strip: bounds scratch and strip FBO to 8 MiB whatever the texture size. */
const CONVERSION_STRIP_BYTES = MAX_HALF_PACK_STRIP_BYTES;

/**
 * Reads `(x, y, width, height)` from `texture` (attached to the bound read
 * framebuffer) into `out` in `storage` layout. Pack state must already be set
 * by the caller.
 */
function readRectInto(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  x: number,
  y: number,
  width: number,
  height: number,
  storage: RawStorage,
  transfer: RawStorage,
  out: Float32Array | Uint16Array | Uint8Array,
): void {
  if (transfer === storage) {
    gl.readPixels(x, y, width, height, rawStorageReadFormat(gl, storage), rawStoragePixelType(gl, storage), out);
    return;
  }
  const target = out as Uint16Array;
  const packedWidth = (width + 1) >>> 1;
  const packedRowBytes = packedWidth * 16;
  const packedStripRows = Math.max(1, Math.min(height, Math.floor(CONVERSION_STRIP_BYTES / Math.max(1, packedRowBytes))));
  const packer = acquireHalfPackStrip(gl, packedWidth, packedStripRows, CONVERSION_STRIP_BYTES);
  if (packer) {
    const rowValues = width * RGBA_CHANNELS;
    const needsRowUnpack = (width & 1) !== 0 || (target.byteOffset & 3) !== 0;
    const scratchU32 = needsRowUnpack ? new Uint32Array(packedStripRows * packedWidth * 4) : null;
    const scratchU16 = scratchU32 ? new Uint16Array(scratchU32.buffer) : null;
    withHalfPackStripPass(gl, packer, texture.handle, (drawStrip) => {
      for (let row = 0; row < height; row += packedStripRows) {
        const rows = Math.min(packedStripRows, height - row);
        drawStrip(x, y + row, width, rows, packedWidth);
        if (scratchU32) {
          const stripU32 = scratchU32.subarray(0, rows * packedWidth * 4);
          gl.readPixels(0, 0, packedWidth, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, stripU32);
          unpackHalfPackedRows(scratchU16!, target, row, rows, width, packedWidth);
        } else {
          const dstU32 = new Uint32Array(
            target.buffer,
            target.byteOffset + row * rowValues * 2,
            rows * packedWidth * 4,
          );
          gl.readPixels(0, 0, packedWidth, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, dstU32);
        }
      }
    });
    return;
  }
  const rowValues = width * RGBA_CHANNELS;
  const stripRows = Math.max(1, Math.min(height, Math.floor(CONVERSION_STRIP_BYTES / (rowValues * 4))));
  const scratch = new Float32Array(stripRows * rowValues);
  for (let row = 0; row < height; row += stripRows) {
    const rows = Math.min(stripRows, height - row);
    const strip = scratch.subarray(0, rows * rowValues);
    gl.readPixels(x, y + row, width, rows, gl.RGBA, gl.FLOAT, strip);
    writeFloat32AsHalfBits(strip, target, row * rowValues);
  }
}

/** Wraps captured data and validates it, so a capture can never return a snapshot restore would refuse. */
function capturedSnapshot(
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  storage: RawStorage,
  data: Float32Array | Uint16Array | Uint8Array,
  maxBytes: number,
): CheckpointTextureSnapshot {
  const snapshot = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role,
    width: texture.width,
    height: texture.height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage,
    data,
  } as CheckpointTextureSnapshot;
  // Checks that `data`'s array type matches `storage`, which is what makes the cast above sound.
  assertValidCheckpointTextureSnapshot(snapshot, role, maxBytes);
  return snapshot;
}

/**
 * Reads the native texture attachment directly. No shader, color conversion,
 * alpha premultiplication, resampling, canvas, or row flip is involved.
 */
export function captureRawTextureSnapshot(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): RawTextureSnapshot {
  // A plain capture never resolves to the checkpoint-only half colour form.
  return captureTextureSnapshot(gl, texture, role, maxBytes, false) as RawTextureSnapshot;
}

/**
 * Context-checkpoint capture: as {@link captureRawTextureSnapshot}, except an
 * RGBA16F colour texture is kept as its native half bits (8 B/px, exact), or as
 * 8-bit codes (4 B/px, `rgba16f-u8`) when every half value is exactly one, and
 * an RGBA8 mask as its gray values (1 B/px, `rgba8-gray`) when it holds nothing else.
 */
export function captureCheckpointTextureSnapshot(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): CheckpointTextureSnapshot {
  return captureTextureSnapshot(gl, texture, role, maxBytes, true);
}

function captureTextureSnapshot(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes: number,
  checkpoint: boolean,
): CheckpointTextureSnapshot {
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  const storage = captureStorageFor(gl, texture, role, checkpoint);
  const transfer = transferStorageFor(gl, texture, storage);
  checkedRawTextureSnapshotByteLength(texture.width, texture.height, storage, maxBytes);
  const data = allocateRawStorage(storage, texture.width * texture.height * rawStorageChannels(storage));
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const separateBindings = maybeGl.READ_FRAMEBUFFER !== undefined
    && maybeGl.DRAW_FRAMEBUFFER !== undefined
    && maybeGl.READ_FRAMEBUFFER_BINDING !== undefined;
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousReadFramebuffer = separateBindings
    ? (gl.getParameter(maybeGl.READ_FRAMEBUFFER_BINDING!) as WebGLFramebuffer | null)
    : previousFramebuffer;
  const viewportValue = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const previousViewport: readonly [number, number, number, number] = [
    viewportValue[0] ?? 0,
    viewportValue[1] ?? 0,
    viewportValue[2] ?? 1,
    viewportValue[3] ?? 1,
  ];
  const framebuffer = gl.createFramebuffer();
  const previousPackAlignment = isSingleChannelStorage(storage)
    ? rememberedParameter(gl, gl.PACK_ALIGNMENT) as number
    : null;

  if (!framebuffer) {
    throw new Error('Unable to create a framebuffer for raw texture capture.');
  }

  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture.handle,
      0,
    );

    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Texture is not framebuffer-complete for raw recovery capture.');
    }

    gl.viewport(0, 0, texture.width, texture.height);
    if (previousPackAlignment !== null) gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    throwOnGlCallError(gl, 'Preparing raw texture capture');
    readRectInto(gl, texture, 0, 0, texture.width, texture.height, storage, transfer, data);
    throwOnGlBatchError(gl, 'Raw texture readback');
  } finally {
    if (separateBindings) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousReadFramebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    }
    if (previousPackAlignment !== null) gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
    gl.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
    gl.deleteFramebuffer(framebuffer);
  }

  const gray = checkpoint && storage === 'rgba8' ? exactGray(data as Uint8Array) : null;
  if (gray) return capturedSnapshot(texture, role, 'rgba8-gray', gray, maxBytes);
  const bytes = storage === 'rgba16f-half' ? exactHalfColorAsBytes(data as Uint16Array) : null;
  return bytes
    ? capturedSnapshot(texture, role, 'rgba16f-u8', bytes, maxBytes)
    : capturedSnapshot(texture, role, storage, data, maxBytes);
}

/**
 * Asynchronous PBO + fenceSync sibling of {@link captureRawTextureSnapshot}.
 * Submits bounded-height strips into PIXEL_PACK_BUFFERs under a single GPU fence
 * and copies completed strips in short slices so multi-hundred-megabyte float32
 * autosave checkpoints never block typing on the main thread.
 */
export async function captureRawTextureSnapshotAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  signal?: AbortSignal,
): Promise<RawTextureSnapshot> {
  return await captureTextureSnapshotAsync(gl, texture, role, maxBytes, signal, false) as RawTextureSnapshot;
}

/** Asynchronous sibling of {@link captureCheckpointTextureSnapshot}. */
export function captureCheckpointTextureSnapshotAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  signal?: AbortSignal,
): Promise<CheckpointTextureSnapshot> {
  return captureTextureSnapshotAsync(gl, texture, role, maxBytes, signal, true);
}

async function captureTextureSnapshotAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  maxBytes: number,
  signal: AbortSignal | undefined,
  checkpoint: boolean,
): Promise<CheckpointTextureSnapshot> {
  if (signal?.aborted) {
    throw new Error('Raw texture capture aborted.');
  }
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
    return captureTextureSnapshot(gl, texture, role, maxBytes, checkpoint);
  }
  const storage = captureStorageFor(gl, texture, role, checkpoint);
  checkedRawTextureSnapshotByteLength(texture.width, texture.height, storage, maxBytes);
  const transfer = transferStorageFor(gl, texture, storage);
  const data = await readRawTextureRectAsync(gl, texture, storage, transfer, 0, 0, texture.width, texture.height, signal);
  // The scan runs on bytes already read: the texture may change meanwhile without affecting what was captured.
  const gray = checkpoint && storage === 'rgba8' ? await exactGrayAsync(data as Uint8Array, signal) : null;
  if (gray) return capturedSnapshot(texture, role, 'rgba8-gray', gray, maxBytes);
  const bytes = storage === 'rgba16f-half' ? await exactHalfColorAsBytesAsync(data as Uint16Array, signal) : null;
  return bytes
    ? capturedSnapshot(texture, role, 'rgba16f-u8', bytes, maxBytes)
    : capturedSnapshot(texture, role, storage, data, maxBytes);
}

/**
 * Re-reads one rectangle of `texture` into a snapshot captured from it earlier,
 * so the snapshot again equals what a full capture would return when nothing
 * outside the rectangle changed. `rect` is in top-down source pixels (the space
 * of the compositor's region edits); snapshot rows are WebGL lower-left, hence
 * the flip. The snapshot is written only after the whole rectangle was read, so
 * a failed or invalidated read leaves it untouched. Returns the bytes read.
 */
export async function refreshRawTextureSnapshotRegionAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  snapshot: CheckpointTextureSnapshot,
  role: RawTextureSnapshotRole,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  signal?: AbortSignal,
): Promise<number> {
  const staged = await stageRawTextureSnapshotRegionAsync(gl, texture, snapshot, role, rect, signal);
  staged?.apply();
  return staged?.readBytes ?? 0;
}

/** A region read back for a snapshot but not yet written into it. */
export interface StagedSnapshotRegion {
  /** Bytes read back from the GPU. */
  readonly readBytes: number;
  /** The snapshot's `data.byteLength` once applied (its storage may change). */
  readonly byteLength: number;
  /** Writes the region into the snapshot. Synchronous; cannot fail. */
  apply(): void;
}

/**
 * The read half of {@link refreshRawTextureSnapshotRegionAsync}: every check,
 * the GPU read and the 8-bit rescan run here, and the snapshot is not touched
 * until `apply()`. Null when the clipped rectangle is empty (nothing to write).
 */
export async function stageRawTextureSnapshotRegionAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  snapshot: CheckpointTextureSnapshot,
  role: RawTextureSnapshotRole,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  signal?: AbortSignal,
): Promise<StagedSnapshotRegion | null> {
  if (signal?.aborted) {
    throw new Error('Raw texture capture aborted.');
  }
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  const heldAsBytes = snapshot.storage === 'rgba16f-u8', heldAsGray = snapshot.storage === 'rgba8-gray';
  const storage = captureStorageFor(gl, texture, role, snapshot.storage === 'rgba16f-half' || heldAsBytes);
  if (snapshot.role !== role || (heldAsBytes ? storage !== 'rgba16f-half' : heldAsGray ? storage !== 'rgba8' : snapshot.storage !== storage)
    || snapshot.width !== texture.width || snapshot.height !== texture.height) {
    throw new Error('Raw texture snapshot does not match the texture being refreshed.');
  }
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(texture.width, Math.ceil(rect.x + rect.w));
  const bottom = Math.min(texture.height, Math.ceil(rect.y + rect.h));
  if (!(right > left) || !(bottom > top)) return null;
  const width = right - left;
  const height = bottom - top;
  const glY = texture.height - bottom;
  const transfer = transferStorageFor(gl, texture, storage);
  let region: Float32Array | Uint16Array | Uint8Array;
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
    region = readRawTextureRect(gl, texture, storage, transfer, left, glY, width, height);
  } else {
    region = await readRawTextureRectAsync(gl, texture, storage, transfer, left, glY, width, height, signal);
  }
  const readBytes = region.byteLength;
  const regionGray = heldAsGray ? exactGray(region as Uint8Array) : null;
  const channels = regionGray ? 1 : rawStorageChannels(storage);
  const rowValues = width * channels;
  const writeRegion = (target: Float32Array | Uint16Array | Uint8Array, values: Float32Array | Uint16Array | Uint8Array) => {
    for (let row = 0; row < height; row += 1) {
      (target as Uint8Array).set(
        values.subarray(row * rowValues, (row + 1) * rowValues) as Uint8Array,
        ((glY + row) * texture.width + left) * channels,
      );
    }
  };
  const replaceData = (data: Uint8Array | Uint16Array, nextStorage: CheckpointTextureStorage): StagedSnapshotRegion => ({
    readBytes,
    byteLength: data.byteLength,
    apply: () => {
      const replaced = snapshot as unknown as { storage: CheckpointTextureStorage; data: Uint8Array | Uint16Array };
      replaced.data = data;
      replaced.storage = nextStorage;
    },
  });
  if (heldAsGray && !regionGray) {
    const upgraded = expandGrayToRgba(snapshot.data as Uint8Array);
    writeRegion(upgraded, region);
    return replaceData(upgraded, 'rgba8');
  }
  const regionBytes = heldAsBytes || (snapshot.storage === 'rgba16f-half' && role === 'resource-color')
    ? exactHalfColorAsBytes(region as Uint16Array)
    : null;
  if (heldAsBytes && !regionBytes) {
    // The edit left a value no 8-bit code holds: the snapshot goes back to half bits, exactly.
    const upgraded = expandBytesToHalfBits(snapshot.data as Uint8Array);
    writeRegion(upgraded, region);
    return replaceData(upgraded, 'rgba16f-half');
  }
  if (snapshot.storage === 'rgba16f-half' && regionBytes) {
    // A half snapshot whose edit left only 8-bit codes may now be exact as a whole (paint, then
    // undo by region): scanned as patched, so it stays equal to a full capture.
    const bytes = await exactPatchedHalfAsBytesAsync(snapshot.data as Uint16Array, regionBytes,
      { left, glY, width, height, rowValues: texture.width * channels, channels }, signal);
    if (bytes) return replaceData(bytes, 'rgba16f-u8');
  }
  const values = regionGray ?? (heldAsBytes ? regionBytes! : region);
  return { readBytes, byteLength: snapshot.data.byteLength, apply: () => writeRegion(snapshot.data, values) };
}

/**
 * The 8-bit codes of `halfBits` with `regionBytes` written over the rectangle,
 * when every value is exactly a code's half; otherwise null. `halfBits` is read only.
 */
async function exactPatchedHalfAsBytesAsync(
  halfBits: Uint16Array,
  regionBytes: Uint8Array,
  at: { left: number; glY: number; width: number; height: number; rowValues: number; channels: number },
  signal?: AbortSignal,
): Promise<Uint8Array | null> {
  const bytes = new Uint8Array(halfBits.length);
  const rows = halfBits.length / at.rowValues;
  const regionRowValues = at.width * at.channels;
  const regionStart = at.left * at.channels;
  const regionEnd = regionStart + regionRowValues;
  let sliceStart = performance.now();
  let sinceCheck = 0;
  for (let row = 0; row < rows; row += 1) {
    const rowStart = row * at.rowValues;
    if (row >= at.glY && row < at.glY + at.height) {
      if (!writeExactHalfAsBytes(halfBits, bytes, rowStart, rowStart + regionStart)) return null;
      const regionRow = row - at.glY;
      bytes.set(regionBytes.subarray(regionRow * regionRowValues, (regionRow + 1) * regionRowValues), rowStart + regionStart);
      if (!writeExactHalfAsBytes(halfBits, bytes, rowStart + regionEnd, rowStart + at.rowValues)) return null;
    } else if (!writeExactHalfAsBytes(halfBits, bytes, rowStart, rowStart + at.rowValues)) {
      return null;
    }
    sinceCheck += at.rowValues;
    if (sinceCheck >= DOWNGRADE_CHUNK_VALUES && row + 1 < rows) {
      sinceCheck = 0;
      if (performance.now() - sliceStart >= 3.5) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (signal?.aborted) throw new Error('Raw texture capture aborted.');
        sliceStart = performance.now();
      }
    }
  }
  return bytes;
}

/** Blocking rectangle read for contexts without fence sync; `y` is WebGL lower-left. */
function readRawTextureRect(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  storage: RawStorage,
  transfer: RawStorage,
  x: number,
  y: number,
  width: number,
  height: number,
): Float32Array | Uint16Array | Uint8Array {
  const data = allocateRawStorage(storage, width * height * rawStorageChannels(storage));
  const maybeGl = gl as Partial<WebGL2RenderingContext>;
  const separateBindings = maybeGl.READ_FRAMEBUFFER !== undefined
    && maybeGl.DRAW_FRAMEBUFFER !== undefined
    && maybeGl.READ_FRAMEBUFFER_BINDING !== undefined;
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousReadFramebuffer = separateBindings
    ? (gl.getParameter(maybeGl.READ_FRAMEBUFFER_BINDING!) as WebGLFramebuffer | null)
    : previousFramebuffer;
  const previousPackAlignment = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) {
    throw new Error('Unable to create a framebuffer for raw texture capture.');
  }
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Texture is not framebuffer-complete for raw recovery capture.');
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
    throwOnGlCallError(gl, 'Preparing raw texture capture');
    readRectInto(gl, texture, x, y, width, height, storage, transfer, data);
    throwOnGlBatchError(gl, 'Raw texture readback');
  } finally {
    if (separateBindings) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousReadFramebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    }
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
    gl.deleteFramebuffer(framebuffer);
  }
  return data;
}

/**
 * GPU half-packed PBO strip reader for `rgba16f-half` when `HALF_FLOAT` reads
 * are not native: packs 2 RGBA16F pixels per `RGBA32UI` texel into a bounded
 * <= 8 MiB strip FBO, halving DMA and eliminating main-thread float->half work.
 */
async function readHalfPackedRectAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  x: number,
  y: number,
  width: number,
  height: number,
  packedWidth: number,
  packedRowBytes: number,
  maxStripRows: number,
  signal?: AbortSignal,
): Promise<Uint16Array> {
  const valueLength = width * height * RGBA_CHANNELS;
  const byteLength = packedRowBytes * height;
  const initialGeneration = texture.storageMutationGeneration;
  const invalidated = () => signal?.aborted
    || gl.isContextLost()
    || (initialGeneration !== undefined && texture.storageMutationGeneration !== initialGeneration);

  const pbos: Array<{ pbo: WebGLBuffer | null; rowStart: number; rows: number; packedUint32Length: number }> = [];
  let sync = null as WebGLSync | null;
  try {
    let submissionSliceStart = performance.now();
    for (let stripY = 0; stripY < height; stripY += maxStripRows) {
      const rows = Math.min(maxStripRows, height - stripY);
      const packer = acquireHalfPackStrip(gl, packedWidth, rows, CONVERSION_STRIP_BYTES);
      if (!packer) {
        throw new Error('Unable to acquire half-pack strip framebuffer for raw texture capture.');
      }
      const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      const previousPackAlignment = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
      const previousPackRowLength = rememberedParameter(gl, gl.PACK_ROW_LENGTH) as number;
      const previousPackSkipRows = rememberedParameter(gl, gl.PACK_SKIP_ROWS) as number;
      const previousPackSkipPixels = rememberedParameter(gl, gl.PACK_SKIP_PIXELS) as number;
      try {
        withHalfPackStripPass(gl, packer, texture.handle, (drawStrip) => {
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          throwOnGlCallError(gl, 'Preparing async raw texture capture');
          drawStrip(x, y + stripY, width, rows, packedWidth);
          const pbo = gl.createBuffer();
          if (!pbo) {
            throw new Error('Unable to create PIXEL_PACK_BUFFER for raw texture capture.');
          }
          pbos.push({
            pbo,
            rowStart: stripY,
            rows,
            packedUint32Length: rows * packedWidth * 4,
          });
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, rows * packedRowBytes, gl.STREAM_READ);
          gl.readPixels(0, 0, packedWidth, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, 0);
          throwOnGlCallError(gl, 'Submitting async raw texture capture strip');
        });
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
        gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
        gl.pixelStorei(gl.PACK_ROW_LENGTH, previousPackRowLength);
        gl.pixelStorei(gl.PACK_SKIP_ROWS, previousPackSkipRows);
        gl.pixelStorei(gl.PACK_SKIP_PIXELS, previousPackSkipPixels);
      }

      if (
        initialGeneration !== undefined
        && stripY + maxStripRows < height
        && performance.now() - submissionSliceStart >= 3.5
      ) {
        if (!glPerCallErrorChecksEnabled()) throwOnGlBatchError(gl, 'Submitting async raw texture capture strip');
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (invalidated()) {
          throw new Error('Raw texture capture invalidated during strip submission.');
        }
        submissionSliceStart = performance.now();
      }
    }

    sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) {
      throw new Error('Unable to create GPU fence for raw texture capture.');
    }
    gl.flush();
    throwOnGlBatchError(gl, 'Submitting async raw texture capture');

    const signaled = await waitGpuFenceAsync(gl, sync, signal);
    if (!signaled || invalidated()) {
      throw new Error('Raw texture capture invalidated while awaiting GPU fence.');
    }

    const data = new Uint16Array(valueLength);
    if (byteLength >= 16_777_216) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (invalidated()) {
        throw new Error('Raw texture capture invalidated after buffer allocation.');
      }
    }
    let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
    const rowValues = width * RGBA_CHANNELS;
    const needsRowUnpack = (width & 1) !== 0 || (data.byteOffset & 3) !== 0;
    const packedScratch = needsRowUnpack ? new Uint32Array(maxStripRows * packedWidth * 4) : null;
    const packedScratchU16 = packedScratch ? new Uint16Array(packedScratch.buffer) : null;

    for (let index = 0; index < pbos.length; index += 1) {
      const entry = pbos[index]!;
      if (!entry.pbo) continue;
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, entry.pbo);
        if (packedScratch) {
          const stripU32 = packedScratch.subarray(0, entry.packedUint32Length);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, stripU32);
          unpackHalfPackedRows(packedScratchU16!, data, entry.rowStart, entry.rows, width, packedWidth);
        } else {
          const dstU32 = new Uint32Array(
            data.buffer,
            data.byteOffset + entry.rowStart * rowValues * 2,
            entry.packedUint32Length,
          );
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, dstU32);
        }
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
        try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
        entry.pbo = null;
      }

      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (index + 1 < pbos.length && now - sliceStart >= 3.5) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (invalidated()) {
          throw new Error('Raw texture capture invalidated during strip readback.');
        }
        sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
      }
    }

    throwOnGlBatchError(gl, 'Raw texture async readback');
    return data;
  } finally {
    if (sync) {
      try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
    }
    for (const entry of pbos) {
      if (entry.pbo) {
        try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
        entry.pbo = null;
      }
    }
  }
}

/**
 * The strip reader behind both async captures: reads the WebGL lower-left
 * rectangle `(x, y, width, height)` and returns it tightly packed, first row
 * first. Throws when the texture's storage changes or the context is lost
 * between slices, so a caller never receives rows from two texture versions.
 */
async function readRawTextureRectAsync(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  storage: RawStorage,
  transfer: RawStorage,
  x: number,
  y: number,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Float32Array | Uint16Array | Uint8Array> {
  if (storage === 'rgba16f-half' && transfer !== storage) {
    const packedWidth = (width + 1) >>> 1;
    const packedRowBytes = packedWidth * 16;
    const maxStripRows = Math.max(1, Math.min(height, Math.floor(CONVERSION_STRIP_BYTES / Math.max(1, packedRowBytes))));
    if (acquireHalfPackStrip(gl, packedWidth, maxStripRows, CONVERSION_STRIP_BYTES)) {
      return readHalfPackedRectAsync(gl, texture, x, y, width, height, packedWidth, packedRowBytes, maxStripRows, signal);
    }
  }
  // `transfer` sizes the PBOs; `storage` is what the caller receives. They differ only
  // for half colour read as Float32, which converts strip by strip on the way out.
  const valueLength = width * height * rawStorageChannels(storage);
  const bytesPerElement = rawStorageBytesPerValue(transfer);
  const rowBytes = width * rawStorageChannels(transfer) * bytesPerElement;
  const byteLength = rowBytes * height;
  const maxStripRows = Math.max(1, Math.min(height, Math.floor(8_388_608 / Math.max(1, rowBytes))));
  const initialGeneration = texture.storageMutationGeneration;
  const invalidated = () => signal?.aborted
    || gl.isContextLost()
    || (initialGeneration !== undefined && texture.storageMutationGeneration !== initialGeneration);

  const pbos: Array<{ pbo: WebGLBuffer | null; elementOffset: number; elementLength: number }> = [];
  let sync: WebGLSync | null = null;
  try {
    const framebuffer = gl.createFramebuffer();
    if (!framebuffer) {
      throw new Error('Unable to create a framebuffer for raw texture capture.');
    }
    let submissionSliceStart = performance.now();
    try {
      for (let stripY = 0; stripY < height; stripY += maxStripRows) {
        const previousFramebuffer = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const previousReadFramebuffer = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
        const previousPackBuffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
        const previousPackAlignment = rememberedParameter(gl, gl.PACK_ALIGNMENT) as number;
        const previousPackRowLength = rememberedParameter(gl, gl.PACK_ROW_LENGTH) as number;
        const previousPackSkipRows = rememberedParameter(gl, gl.PACK_SKIP_ROWS) as number;
        const previousPackSkipPixels = rememberedParameter(gl, gl.PACK_SKIP_PIXELS) as number;
        const viewportValue = gl.getParameter(gl.VIEWPORT) as Int32Array;
        const previousViewport: readonly [number, number, number, number] = [
          viewportValue[0] ?? 0,
          viewportValue[1] ?? 0,
          viewportValue[2] ?? 1,
          viewportValue[3] ?? 1,
        ];
        try {
          gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
          gl.framebufferTexture2D(
            gl.FRAMEBUFFER,
            gl.COLOR_ATTACHMENT0,
            gl.TEXTURE_2D,
            texture.handle,
            0,
          );
          // The same texture every time, so the first answer holds for all strips.
          if (stripY === 0 && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('Texture is not framebuffer-complete for raw recovery capture.');
          }
          gl.viewport(0, 0, texture.width, texture.height);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          throwOnGlCallError(gl, 'Preparing async raw texture capture');
          const rows = Math.min(maxStripRows, height - stripY);
          const pbo = gl.createBuffer();
          if (!pbo) {
            throw new Error('Unable to create PIXEL_PACK_BUFFER for raw texture capture.');
          }
          pbos.push({
            pbo,
            elementOffset: (stripY * rowBytes) / bytesPerElement,
            elementLength: (rows * rowBytes) / bytesPerElement,
          });
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, rows * rowBytes, gl.STREAM_READ);
          gl.readPixels(x, y + stripY, width, rows, rawStorageReadFormat(gl, transfer), rawStoragePixelType(gl, transfer), 0);
          throwOnGlCallError(gl, 'Submitting async raw texture capture strip');
        } finally {
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, previousPackBuffer);
          gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, previousPackRowLength);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, previousPackSkipRows);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, previousPackSkipPixels);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousReadFramebuffer);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousFramebuffer);
          gl.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
        }
        // Without a mutation witness submission remains atomic; yielding could otherwise mix two texture versions.
        if (
          initialGeneration !== undefined
          && stripY + maxStripRows < height
          && performance.now() - submissionSliceStart >= 3.5
        ) {
          // Error queries wait for GPU work. Drain once before yielding so no other caller consumes this batch's error
          // (with per-call checks on, the strip check above already ran).
          if (!glPerCallErrorChecksEnabled()) throwOnGlBatchError(gl, 'Submitting async raw texture capture strip');
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (invalidated()) {
            throw new Error('Raw texture capture invalidated during strip submission.');
          }
          submissionSliceStart = performance.now();
        }
      }
      sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        throw new Error('Unable to create GPU fence for raw texture capture.');
      }
      gl.flush();
      throwOnGlBatchError(gl, 'Submitting async raw texture capture');
    } finally {
      gl.deleteFramebuffer(framebuffer);
    }

    const signaled = await waitGpuFenceAsync(gl, sync, signal);
    if (!signaled || invalidated()) {
      throw new Error('Raw texture capture invalidated while awaiting GPU fence.');
    }

    const data = allocateRawStorage(storage, valueLength);
    if (byteLength >= 16_777_216) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (invalidated()) {
        throw new Error('Raw texture capture invalidated after buffer allocation.');
      }
    }
    let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
    const conversion = transfer === storage ? null : new Float32Array(maxStripRows * width * RGBA_CHANNELS);

    for (let index = 0; index < pbos.length; index += 1) {
      const entry = pbos[index]!;
      if (!entry.pbo) continue;
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, entry.pbo);
        if (conversion) {
          const strip = conversion.subarray(0, entry.elementLength);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, strip);
          writeFloat32AsHalfBits(strip, data as Uint16Array, entry.elementOffset);
        } else {
          gl.getBufferSubData(
            gl.PIXEL_PACK_BUFFER,
            0,
            data.subarray(entry.elementOffset, entry.elementOffset + entry.elementLength),
          );
        }
      } finally {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, prevPack);
        try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
        entry.pbo = null;
      }

      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      if (index + 1 < pbos.length && now - sliceStart >= 3.5) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (invalidated()) {
          throw new Error('Raw texture capture invalidated during strip readback.');
        }
        sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;
      }
    }

    const errorsBefore = glErrorsSeen(gl);
    await whenGpuCaughtUp(gl, signal);
    if (signal?.aborted || gl.isContextLost() || glErrorsSeen(gl) !== errorsBefore) throw new Error('Raw texture capture invalidated after strip readback.');
    throwOnGlBatchError(gl, 'Raw texture async readback');
    return data;
  } finally {
    if (sync) {
      try { gl.deleteSync(sync); } catch { /* Ignore cleanup on lost context. */ }
    }
    for (const entry of pbos) {
      if (entry.pbo) {
        try { gl.deleteBuffer(entry.pbo); } catch { /* Ignore cleanup on lost context. */ }
        entry.pbo = null;
      }
    }
  }
}

/**
 * Uploads a snapshot only into the same native storage class. Recovery never
 * silently converts RGBA16F to RGBA8 (or vice versa), because doing so would
 * violate the exact-source guarantee.
 */
export function restoreRawTextureSnapshot(
  gl: WebGL2RenderingContext,
  texture: SnapshotUploadTarget,
  snapshot: CheckpointTextureSnapshot,
  expectedRole: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  throwIfContextLost(gl, 'restore a raw texture snapshot');
  // Half-bit colour only ever comes from a context checkpoint; uploading it as HALF_FLOAT is the identity.
  assertValidCheckpointTextureSnapshot(snapshot, expectedRole, maxBytes);

  if (texture.width !== snapshot.width || texture.height !== snapshot.height) {
    throw new Error('Raw texture snapshot dimensions do not match the restore target.');
  }

  const targetStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);

  if (!snapshotStorageFitsTarget(snapshot.storage, targetStorage)) {
    throw new Error(
      'Raw texture snapshot precision is incompatible with this WebGL context; refusing a lossy restore.',
    );
  }

  const previousActiveTexture = gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  gl.activeTexture(gl.TEXTURE0);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
  const previousUnpackAlignment = isSingleChannelStorage(snapshot.storage)
    ? gl.getParameter(gl.UNPACK_ALIGNMENT) as number
    : null;

  try {
    throwOnGlCallError(gl, 'Preparing raw texture restore');
    if (previousUnpackAlignment !== null) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (snapshot.storage === 'rgba16f-u8') {
      // RGBA16F cannot take UNSIGNED_BYTE uploads; the codes expand to the texture's exact half bits.
      texture.uploadPixels(expandBytesToHalfBits(snapshot.data), gl.RGBA, gl.HALF_FLOAT);
    } else if (snapshot.storage === 'rgba8-gray') {
      texture.uploadPixels(expandGrayToRgba(snapshot.data), gl.RGBA, gl.UNSIGNED_BYTE);
    } else {
      texture.uploadPixels(snapshot.data, rawStorageReadFormat(gl, snapshot.storage), rawStoragePixelType(gl, snapshot.storage));
    }
    throwOnGlBatchError(gl, 'Raw texture upload');
  } finally {
    if (previousUnpackAlignment !== null) gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousUnpackAlignment);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(previousActiveTexture);
  }
}

/** A snapshot restores only into its own native class; half-bit colour is RGBA16F's native class. */
export function snapshotStorageFitsTarget(snapshot: CheckpointTextureStorage, target: RawTextureSnapshotStorage): boolean {
  return snapshot === target
    || (snapshot === 'rgba8-gray' && target === 'rgba8')
    || ((snapshot === 'rgba16f-half' || snapshot === 'rgba16f-u8') && target === 'rgba16f-float32');
}

/** Compare every native texel using one bounded readback buffer. */
export function rawTextureMatchesSnapshot(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  snapshot: RawTextureSnapshot,
  role: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): boolean {
  assertValidRawTextureSnapshot(snapshot, role, maxBytes);
  throwIfContextLost(gl, 'compare a raw texture snapshot');
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);
  if (texture.width !== snapshot.width || texture.height !== snapshot.height || storage !== snapshot.storage
    || texture.format !== rawStorageReadFormat(gl, storage)) return false;
  throwOnGlCallError(gl, 'Preparing raw texture comparison');
  const channels = rawStorageChannels(storage);
  const scratch = allocateRawStorage(storage, Math.min(texture.width, 256) * Math.min(texture.height, 64) * channels);
  const expected = new Uint8Array(snapshot.data.buffer, snapshot.data.byteOffset, snapshot.data.byteLength);
  const bytesPerPixel = channels * scratch.BYTES_PER_ELEMENT;
  const previousRead = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousDraw = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const pack = [gl.PACK_ALIGNMENT, gl.PACK_ROW_LENGTH, gl.PACK_SKIP_ROWS, gl.PACK_SKIP_PIXELS].map(key => gl.getParameter(key) as number);
  const buffer = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
  const framebuffer = gl.createFramebuffer();
  if (!framebuffer) throw new Error('Unable to create a framebuffer for raw texture comparison.');
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture.handle, 0);
    if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Texture is not framebuffer-complete for raw texture comparison.');
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1); gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.PACK_SKIP_ROWS, 0); gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
    throwOnGlCallError(gl, 'Preparing raw texture comparison');
    for (let y = 0; y < texture.height; y += 64) {
      const height = Math.min(64, texture.height - y);
      for (let x = 0; x < texture.width; x += 256) {
        const width = Math.min(256, texture.width - x);
        throwIfContextLost(gl, 'compare a raw texture snapshot');
        gl.readPixels(x, y, width, height, rawStorageReadFormat(gl, storage), rawStoragePixelType(gl, storage), scratch);
        throwOnGlCallError(gl, 'Raw texture comparison readback');
        throwIfContextLost(gl, 'compare a raw texture snapshot');
        const actual = new Uint8Array(scratch.buffer, scratch.byteOffset, width * height * bytesPerPixel);
        for (let row = 0; row < height; row++) {
          const expectedOffset = ((y + row) * texture.width + x) * bytesPerPixel;
          const actualOffset = row * width * bytesPerPixel;
          for (let i = 0; i < width * bytesPerPixel; i++) {
            if (actual[actualOffset + i] !== expected[expectedOffset + i]) return false;
          }
        }
      }
    }
    throwIfContextLost(gl, 'compare a raw texture snapshot');
    return true;
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
    gl.pixelStorei(gl.PACK_ALIGNMENT, pack[0]!); gl.pixelStorei(gl.PACK_ROW_LENGTH, pack[1]!);
    gl.pixelStorei(gl.PACK_SKIP_ROWS, pack[2]!); gl.pixelStorei(gl.PACK_SKIP_PIXELS, pack[3]!);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer); gl.deleteFramebuffer(framebuffer);
    throwOnGlBatchError(gl, 'Restoring raw texture comparison state');
  }
}
