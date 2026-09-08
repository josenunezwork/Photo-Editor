import {
  MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  RAW_TEXTURE_SNAPSHOT_ORIGIN,
  RAW_TEXTURE_SNAPSHOT_VERSION,
  checkedRawTextureSnapshotByteLength,
  type RawTextureSnapshot,
  type RawTextureSnapshotRole,
  type RawTextureSnapshotStorage,
  validateRawSnapshotByteLimit,
} from './gl/rawTextureSnapshot';

/**
 * The deliberately small, structured-clone-safe subset of a layer's GPU
 * resources that an agent resource transaction can reason about. This is kept
 * separate from ResourceManager so a future executor can validate a proposed
 * flip or rotation before it touches a live WebGL texture.
 */
export interface AgentLayerResourceSnapshot {
  id: string;
  source: RawTextureSnapshot;
  mask: RawTextureSnapshot | null;
}

export type AgentResourceTransform =
  | 'flip-horizontal'
  | 'flip-vertical'
  | 'rotate-90-clockwise'
  | 'rotate-90-counterclockwise';

const RGBA_CHANNELS = 4;
const LAYER_SNAPSHOT_KEYS = ['id', 'source', 'mask'] as const;
const RAW_SNAPSHOT_KEYS = ['version', 'role', 'width', 'height', 'origin', 'storage', 'data'] as const;

type SnapshotRecord = Record<string, unknown>;

export function exactOwnDataRecord(value: unknown, keys: readonly string[], label: string): SnapshotRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(label + ' must be an object.');
  }

  try {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      throw new Error(label + ' must have an ordinary or null prototype.');
    }

    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.some((key) => typeof key !== 'string') || ownKeys.length !== keys.length
      || keys.some((key) => !ownKeys.includes(key))) {
      throw new Error(label + ' must contain exactly its supported enumerable data fields.');
    }

    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) {
        throw new Error(label + ' must be an own data property; accessors are not accepted.');
      }
      if (!descriptor.enumerable) {
        throw new Error(label + ' fields must be enumerable.');
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error;
    throw new Error(label + ' cannot be inspected safely.');
  }

  return value as SnapshotRecord;
}

function ownDataValue(object: SnapshotRecord, key: string, label: string): unknown {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);

    if (!descriptor || !('value' in descriptor)) {
      throw new Error(label + ' must be an own data property; accessors are not accepted.');
    }

    return descriptor.value;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error;
    throw new Error(label + ' cannot be inspected safely.');
  }
}

function isSharedArrayBuffer(value: ArrayBufferLike): boolean {
  return typeof SharedArrayBuffer !== 'undefined' && value instanceof SharedArrayBuffer;
}

function assertStandaloneTypedArray(
  data: unknown,
  storage: RawTextureSnapshotStorage,
  label: string,
): asserts data is Float32Array | Uint16Array | Uint8Array {
  const expectedConstructor = storage === 'rgba16f-float32'
    ? Float32Array
    : storage === 'r16f-half'
      ? Uint16Array
      : Uint8Array;

  try {
    if (!(data instanceof expectedConstructor)) {
      throw new Error(label + ' data has an unsupported typed-array shape.');
    }

    if (isSharedArrayBuffer(data.buffer)) {
      throw new Error(label + ' data cannot be backed by SharedArrayBuffer.');
    }

    if (data.byteOffset !== 0 || data.byteLength !== data.buffer.byteLength) {
      throw new Error(label + ' data must own its complete ArrayBuffer.');
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith(label)) throw error;
    throw new Error(label + ' data cannot be inspected safely.');
  }
}

function validatedRawSnapshot(snapshot: unknown, label: string, maxBytes: number): RawTextureSnapshot {
  const value = exactOwnDataRecord(snapshot, RAW_SNAPSHOT_KEYS, label);
  const version = ownDataValue(value, 'version', label);
  const role = ownDataValue(value, 'role', label);
  const width = ownDataValue(value, 'width', label);
  const height = ownDataValue(value, 'height', label);
  const origin = ownDataValue(value, 'origin', label);
  const storage = ownDataValue(value, 'storage', label);
  const data = ownDataValue(value, 'data', label);

  if (version !== RAW_TEXTURE_SNAPSHOT_VERSION || origin !== RAW_TEXTURE_SNAPSHOT_ORIGIN) {
    throw new Error(label + ' has an unsupported raw texture snapshot shape.');
  }

  if (role !== 'resource-color' && role !== 'resource-mask' && role !== 'selection-mask') {
    throw new Error(label + ' has an unsupported raw texture snapshot role.');
  }

  if (storage !== 'rgba16f-float32' && storage !== 'rgba8' && storage !== 'r16f-half' && storage !== 'r8') {
    throw new Error(label + ' has an unsupported raw texture storage.');
  }

  // Validate typed storage before asking the generic byte calculator to avoid
  // a hostile getter or non-typed buffer reaching a transform allocation.
  assertStandaloneTypedArray(data, storage, label);
  const byteLength = checkedRawTextureSnapshotByteLength(
    width as number,
    height as number,
    storage,
    maxBytes,
    label,
  );
  const expectedRole: RawTextureSnapshotRole = role;

  if (expectedRole === 'resource-color' && storage !== 'rgba16f-float32' && storage !== 'rgba8') {
    throw new Error(label + ' resource colors must use exact RGBA storage.');
  }
  if (expectedRole === 'resource-mask' && storage !== 'rgba8') {
    throw new Error(label + ' masks must use exact RGBA8 storage.');
  }
  if (expectedRole === 'selection-mask' && storage !== 'r16f-half' && storage !== 'r8' && storage !== 'rgba8') {
    throw new Error(label + ' selections must use exact R16F/R8 or legacy RGBA8 storage.');
  }

  const channels = storage === 'r16f-half' || storage === 'r8' ? 1 : RGBA_CHANNELS;
  if (data.byteLength !== byteLength || data.length !== (width as number) * (height as number) * channels) {
    throw new Error(label + ' data length does not match its declared storage dimensions.');
  }

  if (storage === 'rgba16f-float32') {
    return {
      version: RAW_TEXTURE_SNAPSHOT_VERSION,
      role: expectedRole,
      width: width as number,
      height: height as number,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
      storage,
      data: data as Float32Array,
    };
  }

  if (storage === 'r16f-half') {
    return {
      version: RAW_TEXTURE_SNAPSHOT_VERSION, role: expectedRole, width: width as number, height: height as number,
      origin: RAW_TEXTURE_SNAPSHOT_ORIGIN, storage, data: data as Uint16Array,
    };
  }

  return {
    version: RAW_TEXTURE_SNAPSHOT_VERSION,
    role: expectedRole,
    width: width as number,
    height: height as number,
    origin: RAW_TEXTURE_SNAPSHOT_ORIGIN,
    storage,
    data: data as Uint8Array,
  };
}

/** Strict descriptor-safe normalization shared by compound Agent resource bundles. */
export function normalizeAgentRawTextureSnapshot(
  snapshot: RawTextureSnapshot,
  label: string,
  maxBytes: number,
): RawTextureSnapshot {
  return validatedRawSnapshot(snapshot, label, maxBytes);
}

function cloneRawMetadata(
  snapshot: RawTextureSnapshot,
  width: number,
  height: number,
  data: Float32Array | Uint16Array | Uint8Array,
): RawTextureSnapshot {
  if (snapshot.storage === 'rgba16f-float32') {
    if (!(data instanceof Float32Array)) throw new Error('Expected Float32Array transform output.');
    return { ...snapshot, width, height, data };
  }

  if (snapshot.storage === 'r16f-half') {
    if (!(data instanceof Uint16Array)) throw new Error('Expected Uint16Array transform output.');
    return { ...snapshot, width, height, data };
  }

  if (!(data instanceof Uint8Array)) throw new Error('Expected Uint8Array transform output.');
  return {
    ...snapshot,
    storage: snapshot.storage as 'rgba8' | 'r8',
    width,
    height,
    data,
  };
}

function transformedData(
  snapshot: RawTextureSnapshot,
  transform: AgentResourceTransform,
): Float32Array | Uint16Array | Uint8Array {
  const source = snapshot.data;
  const width = snapshot.width;
  const height = snapshot.height;
  const output = snapshot.storage === 'rgba16f-float32'
    ? new Float32Array(source.length)
    : snapshot.storage === 'r16f-half'
      ? new Uint16Array(source.length)
      : new Uint8Array(source.length);
  const rotated = transform === 'rotate-90-clockwise' || transform === 'rotate-90-counterclockwise';
  const outputWidth = rotated ? height : width;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let targetX = x;
      let targetY = y;

      if (transform === 'flip-horizontal') targetX = width - 1 - x;
      if (transform === 'flip-vertical') targetY = height - 1 - y;
      if (transform === 'rotate-90-clockwise') {
        // Raw texture rows use WebGL's lower-left origin. A visual clockwise
        // turn therefore uses the inverse Y mapping from a top-left image.
        targetX = y;
        targetY = width - 1 - x;
      }
      if (transform === 'rotate-90-counterclockwise') {
        targetX = height - 1 - y;
        targetY = x;
      }

      const channels = snapshot.storage === 'r16f-half' || snapshot.storage === 'r8' ? 1 : RGBA_CHANNELS;
      const sourceOffset = (y * width + x) * channels;
      const targetOffset = (targetY * outputWidth + targetX) * channels;
      for (let channel = 0; channel < channels; channel += 1) {
        output[targetOffset + channel] = source[sourceOffset + channel]!;
      }
    }
  }

  return output;
}

interface ValidatedAgentLayerResourceSnapshot {
  snapshot: AgentLayerResourceSnapshot;
  byteLength: number;
}

function validatedAgentLayerResourceSnapshot(
  snapshot: unknown,
  maxBytes: number,
): ValidatedAgentLayerResourceSnapshot {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
  const value = exactOwnDataRecord(snapshot, LAYER_SNAPSHOT_KEYS, 'Agent layer resource snapshot');
  const id = ownDataValue(value, 'id', 'Agent layer resource snapshot');
  const sourceValue = ownDataValue(value, 'source', 'Agent layer resource snapshot');
  const maskValue = ownDataValue(value, 'mask', 'Agent layer resource snapshot');

  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('Agent layer resource snapshot ids must be non-empty strings.');
  }

  const source = validatedRawSnapshot(sourceValue, 'Agent layer source snapshot', checkedLimit);
  if (source.role !== 'resource-color') {
    throw new Error('Agent layer source snapshots must have the resource-color role.');
  }
  let byteLength = checkedRawTextureSnapshotByteLength(
    source.width,
    source.height,
    source.storage,
    checkedLimit,
    'Agent layer source snapshot',
  );

  let mask: RawTextureSnapshot | null = null;
  if (maskValue !== null) {
    mask = validatedRawSnapshot(maskValue, 'Agent layer mask snapshot', checkedLimit);
    if (mask.role !== 'resource-mask') {
      throw new Error('Agent layer masks must have the resource-mask role.');
    }
    if (mask.width !== source.width || mask.height !== source.height) {
      throw new Error('Agent layer source and mask snapshots must have matching dimensions.');
    }
    const maskBytes = checkedRawTextureSnapshotByteLength(
      mask.width,
      mask.height,
      mask.storage,
      checkedLimit,
      'Agent layer mask snapshot',
    );
    byteLength += maskBytes;
    if (!Number.isSafeInteger(byteLength) || byteLength > checkedLimit) {
      throw new Error('Agent layer resource snapshot exceeds the configured byte limit.');
    }
  }

  return { snapshot: { id, source, mask }, byteLength };
}

/** Checks bytes and shape before any transform allocation. */
export function agentLayerResourceSnapshotByteLength(
  snapshot: AgentLayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  return validatedAgentLayerResourceSnapshot(snapshot, maxBytes).byteLength;
}

export function assertValidAgentLayerResourceSnapshot(
  snapshot: AgentLayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  agentLayerResourceSnapshotByteLength(snapshot, maxBytes);
}

/**
 * Returns a plain, descriptor-derived snapshot after strict validation. Callers
 * that will retain or act on an untrusted snapshot must use this rather than
 * reading fields back from the caller-owned object.
 */
export function normalizeAgentLayerResourceSnapshot(
  snapshot: AgentLayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): AgentLayerResourceSnapshot {
  return validatedAgentLayerResourceSnapshot(snapshot, maxBytes).snapshot;
}

export function rawTextureSnapshotsEqual(left: RawTextureSnapshot, right: RawTextureSnapshot): boolean {
  const checkedLeft = validatedRawSnapshot(left, 'Left agent raw texture snapshot', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
  const checkedRight = validatedRawSnapshot(right, 'Right agent raw texture snapshot', MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
  if (
    checkedLeft.version !== checkedRight.version
    || checkedLeft.role !== checkedRight.role
    || checkedLeft.width !== checkedRight.width
    || checkedLeft.height !== checkedRight.height
    || checkedLeft.origin !== checkedRight.origin
    || checkedLeft.storage !== checkedRight.storage
    || checkedLeft.data.length !== checkedRight.data.length
  ) return false;

  const leftBytes = new Uint8Array(checkedLeft.data.buffer, checkedLeft.data.byteOffset, checkedLeft.data.byteLength);
  const rightBytes = new Uint8Array(checkedRight.data.buffer, checkedRight.data.byteOffset, checkedRight.data.byteLength);
  for (let index = 0; index < leftBytes.length; index += 1) {
    if (leftBytes[index] !== rightBytes[index]) return false;
  }

  return true;
}

export function agentLayerResourceSnapshotsEqual(
  left: AgentLayerResourceSnapshot,
  right: AgentLayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): boolean {
  const checkedLeft = validatedAgentLayerResourceSnapshot(left, maxBytes).snapshot;
  const checkedRight = validatedAgentLayerResourceSnapshot(right, maxBytes).snapshot;
  return checkedLeft.id === checkedRight.id
    && rawTextureSnapshotsEqual(checkedLeft.source, checkedRight.source)
    && ((checkedLeft.mask === null && checkedRight.mask === null)
      || (checkedLeft.mask !== null && checkedRight.mask !== null
        && rawTextureSnapshotsEqual(checkedLeft.mask, checkedRight.mask)));
}

export function transformRawTextureSnapshot(
  snapshot: RawTextureSnapshot,
  transform: AgentResourceTransform,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): RawTextureSnapshot {
  const checked = validatedRawSnapshot(
    snapshot,
    'Agent raw texture snapshot',
    validateRawSnapshotByteLimit(maxBytes),
  );
  const rotated = transform === 'rotate-90-clockwise' || transform === 'rotate-90-counterclockwise';
  const width = rotated ? checked.height : checked.width;
  const height = rotated ? checked.width : checked.height;
  return cloneRawMetadata(checked, width, height, transformedData(checked, transform));
}

export function flipRawTextureSnapshotHorizontally(snapshot: RawTextureSnapshot, maxBytes?: number): RawTextureSnapshot {
  return transformRawTextureSnapshot(snapshot, 'flip-horizontal', maxBytes);
}

export function flipRawTextureSnapshotVertically(snapshot: RawTextureSnapshot, maxBytes?: number): RawTextureSnapshot {
  return transformRawTextureSnapshot(snapshot, 'flip-vertical', maxBytes);
}

export function rotateRawTextureSnapshot90Clockwise(snapshot: RawTextureSnapshot, maxBytes?: number): RawTextureSnapshot {
  return transformRawTextureSnapshot(snapshot, 'rotate-90-clockwise', maxBytes);
}

export function rotateRawTextureSnapshot90Counterclockwise(snapshot: RawTextureSnapshot, maxBytes?: number): RawTextureSnapshot {
  return transformRawTextureSnapshot(snapshot, 'rotate-90-counterclockwise', maxBytes);
}

export function transformAgentLayerResourceSnapshot(
  snapshot: AgentLayerResourceSnapshot,
  transform: AgentResourceTransform,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): AgentLayerResourceSnapshot {
  // This preflight deliberately happens before either output typed array is allocated.
  const checked = validatedAgentLayerResourceSnapshot(snapshot, maxBytes).snapshot;
  return {
    id: checked.id,
    source: transformRawTextureSnapshot(checked.source, transform, maxBytes),
    mask: checked.mask ? transformRawTextureSnapshot(checked.mask, transform, maxBytes) : null,
  };
}
