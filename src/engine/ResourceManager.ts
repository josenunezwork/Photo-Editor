import type { GLTextureFormats } from './gl/context';
import { Texture } from './gl/texture';

export interface LayerResources {
  texture: Texture;
  mask?: Texture;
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

  ensureLayerTexture(layerId: string, width: number, height: number): Texture {
    const existing = this.getTexture(layerId);

    if (existing && existing.width === width && existing.height === height) {
      return existing;
    }

    return this.createLayerTexture(layerId, width, height);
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
