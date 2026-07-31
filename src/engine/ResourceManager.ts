import { layerSourceSize, type Layer } from '@/model/Layer';

import type { GLTextureFormats } from './gl/context';
import {
  assertValidRawTextureSnapshot,
  captureRawTextureSnapshot,
  checkedRawTextureSnapshotByteLength,
  MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
  rawTextureStorageForInternalFormat,
  restoreRawTextureSnapshot,
  validateRawSnapshotByteLimit,
  type RawTextureSnapshot,
  type RawTextureSnapshotRole,
} from './gl/rawTextureSnapshot';
import { Texture } from './gl/texture';
import {
  agentLayerResourceSnapshotsEqual,
  normalizeAgentLayerResourceSnapshot,
} from './agentResourceSnapshot';

export interface LayerResources {
  texture: Texture;
  mask?: Texture;
}

export const RESOURCE_MANAGER_SNAPSHOT_VERSION = 1 as const;

export interface LayerResourceSnapshot {
  id: string;
  source: RawTextureSnapshot;
  mask: RawTextureSnapshot | null;
}

/**
 * A structured-clone-friendly recovery image of every retained GPU resource.
 * `resources` includes both live layer ids and ephemeral history/undo ids;
 * ResourceManager intentionally does not guess which ids are document layers.
 */
export interface ResourceManagerSnapshot {
  version: typeof RESOURCE_MANAGER_SNAPSHOT_VERSION;
  byteLength: number;
  resources: LayerResourceSnapshot[];
  selection: RawTextureSnapshot | null;
}

export class ResourceManager {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly resources = new Map<string, LayerResources>();
  private selection: Texture | null = null;

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats) {
    this.gl = gl;
    this.formats = formats;
  }

  createLayerTexture(layerId: string, width: number, height: number): Texture {
    this.dispose(layerId);

    const texture = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });

    this.resources.set(layerId, { texture });

    return texture;
  }

  createLayerSourceTexture(layer: Layer): Texture {
    const sourceSize = layerSourceSize(layer);
    return this.createLayerTexture(layer.id, sourceSize.w, sourceSize.h);
  }

  ensureLayerTexture(layerId: string, width: number, height: number): Texture {
    const existing = this.getTexture(layerId);

    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    return this.createLayerTexture(layerId, width, height);
  }

  ensureLayerSourceTexture(layer: Layer): Texture {
    const sourceSize = layerSourceSize(layer);
    return this.ensureLayerTexture(layer.id, sourceSize.w, sourceSize.h);
  }

  getTexture(layerId: string): Texture | null {
    return this.resources.get(layerId)?.texture ?? null;
  }

  setMask(layerId: string, mask: Texture | undefined): void {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error(`Cannot set mask for missing layer resource "${layerId}".`);
    }

    if (resource.mask && resource.mask !== mask) {
      resource.mask.destroy();
    }

    if (mask) {
      resource.mask = mask;
    } else {
      delete resource.mask;
    }
  }

  createMaskTexture(layerId: string, width: number, height: number): Texture {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error(`Cannot create mask for missing layer resource "${layerId}".`);
    }

    resource.mask?.destroy();
    const mask = new Texture(this.gl, {
      width,
      height,
      internalFormat: this.gl.RGBA8,
      format: this.gl.RGBA,
      type: this.gl.UNSIGNED_BYTE,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });

    resource.mask = mask;
    return mask;
  }

  getMask(layerId: string): Texture | null {
    return this.resources.get(layerId)?.mask ?? null;
  }

  uploadMaskData(layerId: string, width: number, height: number, data: Float32Array): Texture {
    const resource = this.resources.get(layerId);

    if (!resource) {
      throw new Error('Cannot upload mask for missing layer resource "' + layerId + '".');
    }

    if (!resource.mask || resource.mask.width !== width || resource.mask.height !== height) {
      resource.mask?.destroy();
      resource.mask = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
    }

    resource.mask.uploadPixels(maskToRgba8(data), this.gl.RGBA, this.gl.UNSIGNED_BYTE);
    return resource.mask;
  }

  updateSelectionTexture(width: number, height: number, data: Float32Array | null): void {
    if (!data) {
      this.selection?.destroy();
      this.selection = null;
      return;
    }

    if (!this.selection || this.selection.width !== width || this.selection.height !== height) {
      this.selection?.destroy();
      this.selection = new Texture(this.gl, {
        width,
        height,
        internalFormat: this.gl.RGBA8,
        format: this.gl.RGBA,
        type: this.gl.UNSIGNED_BYTE,
        filter: this.gl.NEAREST,
        wrap: this.gl.CLAMP_TO_EDGE,
      });
    }

    this.selection.uploadPixels(maskToRgba8(data), this.gl.RGBA, this.gl.UNSIGNED_BYTE);
  }

  getSelectionTexture(): Texture | null {
    return this.selection;
  }

  captureLayerResourceSnapshot(layerId: string, maxBytes: number): LayerResourceSnapshot | null {
    const resource = this.resources.get(layerId);

    if (!resource) {
      return null;
    }

    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const byteLength = textureSnapshotByteLength(this.gl, resource.texture, checkedLimit, 'Layer resource');
    const maskByteLength = resource.mask
      ? textureSnapshotByteLength(this.gl, resource.mask, checkedLimit, 'Layer mask')
      : 0;
    assertAggregateSnapshotByteLength(byteLength + maskByteLength, checkedLimit);

    return {
      id: layerId,
      source: captureRawTextureSnapshot(this.gl, resource.texture, 'resource-color', checkedLimit),
      mask: resource.mask
        ? captureRawTextureSnapshot(this.gl, resource.mask, 'resource-mask', checkedLimit)
        : null,
    };
  }

  restoreLayerResourceSnapshot(snapshot: LayerResourceSnapshot, maxBytes: number): void {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    assertValidLayerResourceSnapshot(snapshot, checkedLimit);
    this.assertSnapshotFitsContext(snapshot.source);
    this.assertSnapshotStorageCompatible(snapshot.source, this.formats.internalFormat);

    if (snapshot.mask) {
      this.assertSnapshotFitsContext(snapshot.mask);
      this.assertSnapshotStorageCompatible(snapshot.mask, this.gl.RGBA8);
    }

    const next = this.createRestoredLayerResources(snapshot, checkedLimit);
    const previous = this.resources.get(snapshot.id);
    this.resources.set(snapshot.id, next);
    previous?.texture.destroy();
    previous?.mask?.destroy();
  }

  /**
   * Restores a constrained agent transaction snapshot transactionally, then
   * reads it back again to prove that the WebGL upload preserved every source
   * and mask channel. A failed verification leaves the prior resource intact.
   */
  restoreLayerResourceSnapshotChecked(snapshot: LayerResourceSnapshot, maxBytes: number): string {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    const checkedSnapshot = normalizeAgentLayerResourceSnapshot(snapshot, checkedLimit);
    this.assertSnapshotFitsContext(checkedSnapshot.source);
    this.assertSnapshotStorageCompatible(checkedSnapshot.source, this.formats.internalFormat);

    if (checkedSnapshot.mask) {
      this.assertSnapshotFitsContext(checkedSnapshot.mask);
      this.assertSnapshotStorageCompatible(checkedSnapshot.mask, this.gl.RGBA8);
    }

    const next = this.createRestoredLayerResources(checkedSnapshot, checkedLimit);
    const previous = this.resources.get(checkedSnapshot.id);
    this.resources.set(checkedSnapshot.id, next);

    try {
      const restored = this.captureLayerResourceSnapshot(checkedSnapshot.id, checkedLimit);
      if (!restored || !agentLayerResourceSnapshotsEqual(checkedSnapshot, restored, checkedLimit)) {
        throw new Error('GPU resource restore did not exactly reproduce the requested source and mask snapshot.');
      }
    } catch (error) {
      if (previous) {
        this.resources.set(checkedSnapshot.id, previous);
      } else {
        this.resources.delete(checkedSnapshot.id);
      }
      next.texture.destroy();
      next.mask?.destroy();
      throw error;
    }

    previous?.texture.destroy();
    previous?.mask?.destroy();
    return checkedSnapshot.id;
  }

  /**
   * Captures the complete retained resource map. The aggregate byte budget is
   * calculated before the first typed array is allocated, so an oversized
   * document/history checkpoint fails without temporarily retaining a partial
   * multi-hundred-megabyte snapshot.
   */
  captureSnapshot(maxBytes: number): ResourceManagerSnapshot {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    let byteLength = 0;

    for (const resource of this.resources.values()) {
      byteLength = addSnapshotByteLength(
        byteLength,
        textureSnapshotByteLength(this.gl, resource.texture, checkedLimit, 'Layer resource'),
        checkedLimit,
      );

      if (resource.mask) {
        byteLength = addSnapshotByteLength(
          byteLength,
          textureSnapshotByteLength(this.gl, resource.mask, checkedLimit, 'Layer mask'),
          checkedLimit,
        );
      }
    }

    if (this.selection) {
      byteLength = addSnapshotByteLength(
        byteLength,
        textureSnapshotByteLength(this.gl, this.selection, checkedLimit, 'Selection mask'),
        checkedLimit,
      );
    }

    const resources: LayerResourceSnapshot[] = [];

    for (const [id, resource] of this.resources) {
      resources.push({
        id,
        source: captureRawTextureSnapshot(this.gl, resource.texture, 'resource-color', checkedLimit),
        mask: resource.mask
          ? captureRawTextureSnapshot(this.gl, resource.mask, 'resource-mask', checkedLimit)
          : null,
      });
    }

    const selection = this.selection
      ? captureRawTextureSnapshot(this.gl, this.selection, 'selection-mask', checkedLimit)
      : null;

    return {
      version: RESOURCE_MANAGER_SNAPSHOT_VERSION,
      byteLength,
      resources,
      selection,
    };
  }

  /**
   * Rebuilds all resources transactionally. Existing textures are retained
   * until every snapshot has validated and uploaded successfully.
   */
  restoreSnapshot(snapshot: ResourceManagerSnapshot, maxBytes: number): void {
    const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
    assertValidResourceManagerSnapshot(snapshot, checkedLimit);

    for (const resource of snapshot.resources) {
      this.assertSnapshotFitsContext(resource.source);
      this.assertSnapshotStorageCompatible(resource.source, this.formats.internalFormat);

      if (resource.mask) {
        this.assertSnapshotFitsContext(resource.mask);
        this.assertSnapshotStorageCompatible(resource.mask, this.gl.RGBA8);
      }
    }

    if (snapshot.selection) {
      this.assertSnapshotFitsContext(snapshot.selection);
      this.assertSnapshotStorageCompatible(snapshot.selection, this.gl.RGBA8);
    }

    const nextResources = new Map<string, LayerResources>();
    let nextSelection: Texture | null = null;

    try {
      for (const resource of snapshot.resources) {
        nextResources.set(resource.id, this.createRestoredLayerResources(resource, checkedLimit));
      }

      if (snapshot.selection) {
        nextSelection = this.createRestoredTexture(snapshot.selection, this.gl.RGBA8, this.gl.UNSIGNED_BYTE);
        restoreRawTextureSnapshot(
          this.gl,
          nextSelection,
          snapshot.selection,
          'selection-mask',
          checkedLimit,
        );
      }
    } catch (error) {
      for (const resource of nextResources.values()) {
        resource.texture.destroy();
        resource.mask?.destroy();
      }

      nextSelection?.destroy();
      throw error;
    }

    this.disposeAll();

    for (const [id, resource] of nextResources) {
      this.resources.set(id, resource);
    }

    this.selection = nextSelection;
  }

  dispose(layerId: string): void {
    const resource = this.resources.get(layerId);

    if (!resource) {
      return;
    }

    resource.texture.destroy();
    resource.mask?.destroy();
    this.resources.delete(layerId);
  }

  disposeAll(): void {
    for (const layerId of this.resources.keys()) {
      this.dispose(layerId);
    }

    this.selection?.destroy();
    this.selection = null;
  }

  private assertSnapshotFitsContext(snapshot: RawTextureSnapshot): void {
    const maxTextureSize = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number;

    if (
      !Number.isFinite(maxTextureSize)
      || snapshot.width > maxTextureSize
      || snapshot.height > maxTextureSize
    ) {
      throw new Error(
        'Raw texture snapshot dimensions exceed this WebGL context\'s maximum texture size.',
      );
    }
  }

  private assertSnapshotStorageCompatible(snapshot: RawTextureSnapshot, internalFormat: number): void {
    const storage = rawTextureStorageForInternalFormat(this.gl, internalFormat);

    if (storage !== snapshot.storage) {
      throw new Error(
        'Raw texture snapshot precision is incompatible with this WebGL context; refusing a lossy restore.',
      );
    }
  }

  private createRestoredLayerResources(snapshot: LayerResourceSnapshot, maxBytes: number): LayerResources {
    const texture = this.createRestoredTexture(snapshot.source, this.formats.internalFormat, this.formats.type);
    let mask: Texture | undefined;

    try {
      restoreRawTextureSnapshot(this.gl, texture, snapshot.source, 'resource-color', maxBytes);

      if (snapshot.mask) {
        mask = this.createRestoredTexture(snapshot.mask, this.gl.RGBA8, this.gl.UNSIGNED_BYTE);
        restoreRawTextureSnapshot(this.gl, mask, snapshot.mask, 'resource-mask', maxBytes);
      }

      return mask ? { texture, mask } : { texture };
    } catch (error) {
      texture.destroy();
      mask?.destroy();
      throw error;
    }
  }

  private createRestoredTexture(snapshot: RawTextureSnapshot, internalFormat: number, type: number): Texture {
    return new Texture(this.gl, {
      width: snapshot.width,
      height: snapshot.height,
      internalFormat,
      format: this.gl.RGBA,
      type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }
}

function textureSnapshotRoleForResource(isMask: boolean): RawTextureSnapshotRole {
  return isMask ? 'resource-mask' : 'resource-color';
}

function textureSnapshotByteLength(
  gl: Pick<WebGL2RenderingContext, 'RGBA16F' | 'RGBA8'>,
  texture: Pick<Texture, 'height' | 'internalFormat' | 'width'>,
  maxBytes: number,
  label: string,
): number {
  return checkedRawTextureSnapshotByteLength(
    texture.width,
    texture.height,
    rawTextureStorageForInternalFormat(gl, texture.internalFormat),
    maxBytes,
    label,
  );
}

function assertAggregateSnapshotByteLength(byteLength: number, maxBytes: number): void {
  if (!Number.isSafeInteger(byteLength) || byteLength < 0 || byteLength > maxBytes) {
    throw new Error(
      'GPU resource snapshot requires '
        + byteLength.toLocaleString('en-US')
        + ' bytes; the configured limit is '
        + maxBytes.toLocaleString('en-US')
        + ' bytes.',
    );
  }
}

function addSnapshotByteLength(current: number, additional: number, maxBytes: number): number {
  const next = current + additional;
  assertAggregateSnapshotByteLength(next, maxBytes);
  return next;
}

function validateResourceId(id: string): void {
  if (typeof id !== 'string' || id.length === 0) {
    throw new Error('GPU resource snapshot ids must be non-empty strings.');
  }
}

export function layerResourceSnapshotByteLength(
  snapshot: LayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);
  validateResourceId(snapshot.id);
  assertValidRawTextureSnapshot(snapshot.source, textureSnapshotRoleForResource(false), checkedLimit);
  let byteLength = snapshot.source.data.byteLength;

  if (snapshot.mask) {
    assertValidRawTextureSnapshot(snapshot.mask, textureSnapshotRoleForResource(true), checkedLimit);
    byteLength = addSnapshotByteLength(byteLength, snapshot.mask.data.byteLength, checkedLimit);
  }

  assertAggregateSnapshotByteLength(byteLength, checkedLimit);
  return byteLength;
}

export function assertValidLayerResourceSnapshot(
  snapshot: LayerResourceSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  layerResourceSnapshotByteLength(snapshot, maxBytes);
}

export function resourceManagerSnapshotByteLength(
  snapshot: ResourceManagerSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): number {
  const checkedLimit = validateRawSnapshotByteLimit(maxBytes);

  if (snapshot.version !== RESOURCE_MANAGER_SNAPSHOT_VERSION) {
    throw new Error('Unsupported GPU resource snapshot version.');
  }

  const ids = new Set<string>();
  let byteLength = 0;

  for (const resource of snapshot.resources) {
    if (ids.has(resource.id)) {
      throw new Error('GPU resource snapshot contains duplicate resource id "' + resource.id + '".');
    }

    ids.add(resource.id);
    byteLength = addSnapshotByteLength(
      byteLength,
      layerResourceSnapshotByteLength(resource, checkedLimit),
      checkedLimit,
    );
  }

  if (snapshot.selection) {
    assertValidRawTextureSnapshot(snapshot.selection, 'selection-mask', checkedLimit);
    byteLength = addSnapshotByteLength(byteLength, snapshot.selection.data.byteLength, checkedLimit);
  }

  if (snapshot.byteLength !== byteLength) {
    throw new Error('GPU resource snapshot byteLength does not match its retained pixel data.');
  }

  return byteLength;
}

export function assertValidResourceManagerSnapshot(
  snapshot: ResourceManagerSnapshot,
  maxBytes = MAX_RAW_TEXTURE_SNAPSHOT_BYTES,
): void {
  resourceManagerSnapshotByteLength(snapshot, maxBytes);
}

function maskToRgba8(data: Float32Array): Uint8Array {
  const pixels = new Uint8Array(data.length * 4);

  for (let index = 0; index < data.length; index += 1) {
    const value = Math.round(Math.min(1, Math.max(0, data[index] ?? 0)) * 255);
    const offset = index * 4;
    pixels[offset] = value;
    pixels[offset + 1] = value;
    pixels[offset + 2] = value;
    pixels[offset + 3] = 255;
  }

  return pixels;
}
