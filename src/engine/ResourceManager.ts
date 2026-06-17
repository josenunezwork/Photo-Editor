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
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });

    resource.mask = mask;
    return mask;
  }

  getMask(layerId: string): Texture | null {
    return this.resources.get(layerId)?.mask ?? null;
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
  }
}
