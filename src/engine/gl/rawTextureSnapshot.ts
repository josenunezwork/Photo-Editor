import type { Texture } from './texture';
import { waitGpuFenceAsync } from './waitGpuFence';

/**
 * CPU recovery snapshots are deliberately capped independently of the GPU.
 * Float readback uses four Float32 values per pixel even though the source is
 * RGBA16F, so a seemingly modest texture can otherwise trigger a multi-GB
 * allocation during an autosave checkpoint.
 */
export const MAX_RAW_TEXTURE_SNAPSHOT_BYTES = 512 * 1024 * 1024;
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

/** The mutation witness is optional so plain test doubles stay valid; without it async capture never yields mid-submission. */
type SnapshotTexture = Pick<Texture, 'format' | 'handle' | 'height' | 'internalFormat' | 'type' | 'width'>
  & Partial<Pick<Texture, 'storageMutationGeneration'>>;
type SnapshotUploadTarget = Pick<Texture, 'height' | 'internalFormat' | 'uploadPixels' | 'width'>;

const RGBA_CHANNELS = 4;

/** Every native layout a snapshot or a history tile holds; 'rgba16f-half' is tile-only. */
type RawStorage = RawTextureSnapshotStorage | 'rgba16f-half';

export function isSingleChannelStorage(storage: RawStorage): storage is 'r16f-half' | 'r8' {
  return storage === 'r16f-half' || storage === 'r8';
}

export function rawStorageChannels(storage: RawStorage): number {
  return isSingleChannelStorage(storage) ? 1 : RGBA_CHANNELS;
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
  storage: RawTextureSnapshotStorage,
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

export function assertValidRawTextureSnapshot(
  snapshot: RawTextureSnapshot,
  expectedRole?: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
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

  if (snapshot.role === 'resource-mask' && snapshot.storage !== 'rgba8') {
    throw new Error('Mask recovery snapshots must use exact RGBA8 storage.');
  }
  if (snapshot.role === 'selection-mask' && !isSingleChannelStorage(snapshot.storage) && snapshot.storage !== 'rgba8') {
    throw new Error('Selection recovery snapshots must use exact single-channel R16F/R8 or legacy RGBA8 storage.');
  }

  const byteLength = checkedRawTextureSnapshotByteLength(
    snapshot.width,
    snapshot.height,
    snapshot.storage,
    maxBytes,
  );
  const expectedValues = snapshot.width * snapshot.height * rawStorageChannels(snapshot.storage);

  if (snapshot.storage === 'rgba16f-float32') {
    if (!(snapshot.data instanceof Float32Array)) {
      throw new Error('RGBA16F recovery snapshots require Float32Array data.');
    }
  } else if (snapshot.storage === 'r16f-half') {
    if (!(snapshot.data instanceof Uint16Array)) throw new Error('R16F recovery snapshots require Uint16Array data.');
  } else if (!(snapshot.data instanceof Uint8Array)) {
    throw new Error('RGBA8 recovery snapshots require Uint8Array data.');
  }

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

function throwOnGlError(gl: WebGL2RenderingContext, operation: string): void {
  const error = gl.getError();

  if (error !== gl.NO_ERROR) {
    throw new Error(operation + ' failed with WebGL error 0x' + error.toString(16) + '.');
  }
}

/** Resolves the texture's storage and refuses a texture whose channels or format cannot carry `role`. */
function captureStorageFor(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
): RawTextureSnapshotStorage {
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
  return storage;
}

/** Wraps captured data and validates it, so a capture can never return a snapshot restore would refuse. */
function capturedSnapshot(
  texture: SnapshotTexture,
  role: RawTextureSnapshotRole,
  storage: RawTextureSnapshotStorage,
  data: Float32Array | Uint16Array | Uint8Array,
  maxBytes: number,
): RawTextureSnapshot {
  const snapshot = {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role,
    width: texture.width,
    height: texture.height,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage,
    data,
  } as RawTextureSnapshot;
  // Checks that `data`'s array type matches `storage`, which is what makes the cast above sound.
  assertValidRawTextureSnapshot(snapshot, role, maxBytes);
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
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  const storage = captureStorageFor(gl, texture, role);
  checkedRawTextureSnapshotByteLength(texture.width, texture.height, storage, maxBytes);
  const data = allocateRawStorage(storage, texture.width * texture.height * rawStorageChannels(storage));
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const viewportValue = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const previousViewport: readonly [number, number, number, number] = [
    viewportValue[0] ?? 0,
    viewportValue[1] ?? 0,
    viewportValue[2] ?? 1,
    viewportValue[3] ?? 1,
  ];
  const framebuffer = gl.createFramebuffer();
  const previousPackAlignment = isSingleChannelStorage(storage)
    ? gl.getParameter(gl.PACK_ALIGNMENT) as number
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
    throwOnGlError(gl, 'Preparing raw texture capture');
    gl.readPixels(
      0,
      0,
      texture.width,
      texture.height,
      rawStorageReadFormat(gl, storage),
      rawStoragePixelType(gl, storage),
      data,
    );
    throwOnGlError(gl, 'Raw texture readback');
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    if (previousPackAlignment !== null) gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
    gl.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
    gl.deleteFramebuffer(framebuffer);
  }

  return capturedSnapshot(texture, role, storage, data, maxBytes);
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
  if (signal?.aborted) {
    throw new Error('Raw texture capture aborted.');
  }
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
    return captureRawTextureSnapshot(gl, texture, role, maxBytes);
  }
  const storage = captureStorageFor(gl, texture, role);
  checkedRawTextureSnapshotByteLength(texture.width, texture.height, storage, maxBytes);
  const data = await readRawTextureRectAsync(gl, texture, storage, 0, 0, texture.width, texture.height, signal);
  return capturedSnapshot(texture, role, storage, data, maxBytes);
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
  snapshot: RawTextureSnapshot,
  role: RawTextureSnapshotRole,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  signal?: AbortSignal,
): Promise<number> {
  if (signal?.aborted) {
    throw new Error('Raw texture capture aborted.');
  }
  throwIfContextLost(gl, 'capture a raw texture snapshot');
  const storage = captureStorageFor(gl, texture, role);
  if (snapshot.role !== role || snapshot.storage !== storage
    || snapshot.width !== texture.width || snapshot.height !== texture.height) {
    throw new Error('Raw texture snapshot does not match the texture being refreshed.');
  }
  const left = Math.max(0, Math.floor(rect.x));
  const top = Math.max(0, Math.floor(rect.y));
  const right = Math.min(texture.width, Math.ceil(rect.x + rect.w));
  const bottom = Math.min(texture.height, Math.ceil(rect.y + rect.h));
  if (!(right > left) || !(bottom > top)) return 0;
  const width = right - left;
  const height = bottom - top;
  const glY = texture.height - bottom;
  let region: Float32Array | Uint16Array | Uint8Array;
  if (typeof gl.fenceSync !== 'function' || typeof gl.getBufferSubData !== 'function') {
    region = readRawTextureRect(gl, texture, storage, left, glY, width, height);
  } else {
    region = await readRawTextureRectAsync(gl, texture, storage, left, glY, width, height, signal);
  }
  const channels = rawStorageChannels(storage);
  const rowValues = width * channels;
  const target = snapshot.data as Float32Array | Uint16Array | Uint8Array;
  for (let row = 0; row < height; row += 1) {
    (target as Uint8Array).set(
      region.subarray(row * rowValues, (row + 1) * rowValues) as Uint8Array,
      ((glY + row) * texture.width + left) * channels,
    );
  }
  return region.byteLength;
}

/** Blocking rectangle read for contexts without fence sync; `y` is WebGL lower-left. */
function readRawTextureRect(
  gl: WebGL2RenderingContext,
  texture: SnapshotTexture,
  storage: RawTextureSnapshotStorage,
  x: number,
  y: number,
  width: number,
  height: number,
): Float32Array | Uint16Array | Uint8Array {
  const data = allocateRawStorage(storage, width * height * rawStorageChannels(storage));
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const previousPackAlignment = gl.getParameter(gl.PACK_ALIGNMENT) as number;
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
    throwOnGlError(gl, 'Preparing raw texture capture');
    gl.readPixels(x, y, width, height, rawStorageReadFormat(gl, storage), rawStoragePixelType(gl, storage), data);
    throwOnGlError(gl, 'Raw texture readback');
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    gl.pixelStorei(gl.PACK_ALIGNMENT, previousPackAlignment);
    gl.deleteFramebuffer(framebuffer);
  }
  return data;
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
  storage: RawTextureSnapshotStorage,
  x: number,
  y: number,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<Float32Array | Uint16Array | Uint8Array> {
  const valueLength = width * height * rawStorageChannels(storage);
  const bytesPerElement = rawStorageBytesPerValue(storage);
  const rowBytes = width * rawStorageChannels(storage) * bytesPerElement;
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
        const previousPackAlignment = gl.getParameter(gl.PACK_ALIGNMENT) as number;
        const previousPackRowLength = gl.getParameter(gl.PACK_ROW_LENGTH) as number;
        const previousPackSkipRows = gl.getParameter(gl.PACK_SKIP_ROWS) as number;
        const previousPackSkipPixels = gl.getParameter(gl.PACK_SKIP_PIXELS) as number;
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
          if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
            throw new Error('Texture is not framebuffer-complete for raw recovery capture.');
          }
          gl.viewport(0, 0, texture.width, texture.height);
          gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
          gl.pixelStorei(gl.PACK_ROW_LENGTH, 0);
          gl.pixelStorei(gl.PACK_SKIP_ROWS, 0);
          gl.pixelStorei(gl.PACK_SKIP_PIXELS, 0);
          throwOnGlError(gl, 'Preparing async raw texture capture');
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
          gl.readPixels(x, y + stripY, width, rows, rawStorageReadFormat(gl, storage), rawStoragePixelType(gl, storage), 0);
          // Error queries can wait for GPU work. Check one bounded strip before yielding so no other caller consumes its error.
          throwOnGlError(gl, 'Submitting async raw texture capture strip');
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
      throwOnGlError(gl, 'Submitting async raw texture capture');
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

    for (let index = 0; index < pbos.length; index += 1) {
      const entry = pbos[index]!;
      if (!entry.pbo) continue;
      const prevPack = gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) as WebGLBuffer | null;
      try {
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, entry.pbo);
        gl.getBufferSubData(
          gl.PIXEL_PACK_BUFFER,
          0,
          data.subarray(entry.elementOffset, entry.elementOffset + entry.elementLength),
        );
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

    throwOnGlError(gl, 'Raw texture async readback');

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
  snapshot: RawTextureSnapshot,
  expectedRole: RawTextureSnapshotRole,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  throwIfContextLost(gl, 'restore a raw texture snapshot');
  assertValidRawTextureSnapshot(snapshot, expectedRole, maxBytes);

  if (texture.width !== snapshot.width || texture.height !== snapshot.height) {
    throw new Error('Raw texture snapshot dimensions do not match the restore target.');
  }

  const targetStorage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);

  if (targetStorage !== snapshot.storage) {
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
    throwOnGlError(gl, 'Preparing raw texture restore');
    if (previousUnpackAlignment !== null) gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    texture.uploadPixels(snapshot.data, rawStorageReadFormat(gl, snapshot.storage), rawStoragePixelType(gl, snapshot.storage));
    throwOnGlError(gl, 'Raw texture upload');
  } finally {
    if (previousUnpackAlignment !== null) gl.pixelStorei(gl.UNPACK_ALIGNMENT, previousUnpackAlignment);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(previousActiveTexture);
  }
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
  throwOnGlError(gl, 'Preparing raw texture comparison');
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
    throwOnGlError(gl, 'Preparing raw texture comparison');
    for (let y = 0; y < texture.height; y += 64) {
      const height = Math.min(64, texture.height - y);
      for (let x = 0; x < texture.width; x += 256) {
        const width = Math.min(256, texture.width - x);
        throwIfContextLost(gl, 'compare a raw texture snapshot');
        gl.readPixels(x, y, width, height, rawStorageReadFormat(gl, storage), rawStoragePixelType(gl, storage), scratch);
        throwOnGlError(gl, 'Raw texture comparison readback');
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
    throwOnGlError(gl, 'Restoring raw texture comparison state');
  }
}
