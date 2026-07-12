import type { Texture } from './texture';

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
export type RawTextureSnapshotStorage = 'rgba16f-float32' | 'rgba8';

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

export interface RawByteTextureSnapshot extends RawTextureSnapshotBase {
  storage: 'rgba8';
  data: Uint8Array;
}

export type RawTextureSnapshot = RawFloatTextureSnapshot | RawByteTextureSnapshot;

type SnapshotTexture = Pick<Texture, 'format' | 'handle' | 'height' | 'internalFormat' | 'type' | 'width'>;
type SnapshotUploadTarget = Pick<Texture, 'height' | 'internalFormat' | 'uploadPixels' | 'width'>;

const RGBA_CHANNELS = 4;
const RGBA8_BYTES_PER_VALUE = 1;
const FLOAT32_BYTES_PER_VALUE = 4;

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
  const bytesPerValue = storage === 'rgba16f-float32' ? FLOAT32_BYTES_PER_VALUE : RGBA8_BYTES_PER_VALUE;
  const byteLength = checkedWidth * checkedHeight * RGBA_CHANNELS * bytesPerValue;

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

export function rawTextureSnapshotByteLength(snapshot: RawTextureSnapshot): number {
  return checkedRawTextureSnapshotByteLength(
    snapshot.width,
    snapshot.height,
    snapshot.storage,
    MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  );
}

export function rawTextureStorageForInternalFormat(
  gl: Pick<WebGL2RenderingContext, 'RGBA16F' | 'RGBA8'>,
  internalFormat: number,
): RawTextureSnapshotStorage {
  if (internalFormat === gl.RGBA16F) {
    return 'rgba16f-float32';
  }

  if (internalFormat === gl.RGBA8) {
    return 'rgba8';
  }

  throw new Error('Raw recovery snapshots only support RGBA16F and RGBA8 textures.');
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

  if ((snapshot.role === 'resource-mask' || snapshot.role === 'selection-mask') && snapshot.storage !== 'rgba8') {
    throw new Error('Mask recovery snapshots must use exact RGBA8 storage.');
  }

  const byteLength = checkedRawTextureSnapshotByteLength(
    snapshot.width,
    snapshot.height,
    snapshot.storage,
    maxBytes,
  );
  const expectedValues = snapshot.width * snapshot.height * RGBA_CHANNELS;

  if (snapshot.storage === 'rgba16f-float32') {
    if (!(snapshot.data instanceof Float32Array)) {
      throw new Error('RGBA16F recovery snapshots require Float32Array data.');
    }
  } else if (!(snapshot.data instanceof Uint8Array)) {
    throw new Error('RGBA8 recovery snapshots require Uint8Array data.');
  }

  if (snapshot.data.length !== expectedValues || snapshot.data.byteLength !== byteLength) {
    throw new Error(
      'Raw texture snapshot data length does not match '
        + snapshot.width.toString()
        + 'x'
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
  const storage = rawTextureStorageForInternalFormat(gl, texture.internalFormat);

  if ((role === 'resource-mask' || role === 'selection-mask') && storage !== 'rgba8') {
    throw new Error('Masks and selections must be backed by RGBA8 textures for exact recovery.');
  }

  if (texture.format !== gl.RGBA) {
    throw new Error('Raw recovery snapshots require RGBA texture data.');
  }

  const byteLength = checkedRawTextureSnapshotByteLength(
    texture.width,
    texture.height,
    storage,
    maxBytes,
  );
  const valueLength = texture.width * texture.height * RGBA_CHANNELS;
  const data = storage === 'rgba16f-float32'
    ? new Float32Array(valueLength)
    : new Uint8Array(byteLength);
  const previousFramebuffer = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
  const viewportValue = gl.getParameter(gl.VIEWPORT) as Int32Array;
  const previousViewport: readonly [number, number, number, number] = [
    viewportValue[0] ?? 0,
    viewportValue[1] ?? 0,
    viewportValue[2] ?? 1,
    viewportValue[3] ?? 1,
  ];
  const framebuffer = gl.createFramebuffer();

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
    throwOnGlError(gl, 'Preparing raw texture capture');
    gl.readPixels(
      0,
      0,
      texture.width,
      texture.height,
      gl.RGBA,
      storage === 'rgba16f-float32' ? gl.FLOAT : gl.UNSIGNED_BYTE,
      data,
    );
    throwOnGlError(gl, 'Raw texture readback');
  } finally {
    gl.bindFramebuffer(gl.FRAMEBUFFER, previousFramebuffer);
    gl.viewport(previousViewport[0], previousViewport[1], previousViewport[2], previousViewport[3]);
    gl.deleteFramebuffer(framebuffer);
  }

  let snapshot: RawTextureSnapshot;

  if (storage === 'rgba16f-float32') {
    if (!(data instanceof Float32Array)) {
      throw new Error('Internal error while capturing RGBA16F texture data.');
    }

    snapshot = {
        version: RAW_TEXTURE_SNAPSHOT_VERSION,
        role,
        width: texture.width,
        height: texture.height,
        origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
        storage,
        data,
      };
  } else {
    if (!(data instanceof Uint8Array)) {
      throw new Error('Internal error while capturing RGBA8 texture data.');
    }

    snapshot = {
        version: RAW_TEXTURE_SNAPSHOT_VERSION,
        role,
        width: texture.width,
        height: texture.height,
        origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
        storage,
        data,
      };
  }

  assertValidRawTextureSnapshot(snapshot, role, maxBytes);
  return snapshot;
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

  try {
    throwOnGlError(gl, 'Preparing raw texture restore');
    texture.uploadPixels(
      snapshot.data,
      gl.RGBA,
      snapshot.storage === 'rgba16f-float32' ? gl.FLOAT : gl.UNSIGNED_BYTE,
    );
    throwOnGlError(gl, 'Raw texture upload');
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(previousActiveTexture);
  }
}
