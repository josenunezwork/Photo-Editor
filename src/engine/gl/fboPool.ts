import type { GLTextureFormats } from './context';
import { Framebuffer } from './framebuffer';
import { assertValidTextureDimensions } from './texture';

export class FboPool {
  private static readonly MAX_POOL_SIZE_PER_BUCKET = 10;

  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool = new Map<string, Framebuffer[]>();

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats) {
    this.gl = gl;
    this.formats = formats;
  }

  acquire(width: number, height: number): Framebuffer {
    assertValidTextureDimensions(width, height, 'framebuffer pool');

    const key = this.key(width, height);
    const list = this.pool.get(key);
    const framebuffer = list?.pop();

    if (framebuffer) {
      return framebuffer;
    }

    return Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
  }

  release(framebuffer: Framebuffer): void {
    const key = this.key(framebuffer.texture.width, framebuffer.texture.height);
    const list = this.pool.get(key) ?? [];

    if (list.length >= FboPool.MAX_POOL_SIZE_PER_BUCKET) {
      framebuffer.destroy();
      return;
    }

    list.push(framebuffer);
    this.pool.set(key, list);
  }

  dispose(): void {
    for (const framebuffers of this.pool.values()) {
      for (const framebuffer of framebuffers) {
        framebuffer.destroy();
      }
    }

    this.pool.clear();
  }

  private key(width: number, height: number): string {
    return `${width}x${height}`;
  }
}
