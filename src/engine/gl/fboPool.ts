import type { GLTextureFormats } from './context';
import { Framebuffer } from './framebuffer';

export class FboPool {
  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool = new Map<string, Framebuffer[]>();

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats) {
    this.gl = gl;
    this.formats = formats;
  }

  acquire(width: number, height: number): Framebuffer {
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
