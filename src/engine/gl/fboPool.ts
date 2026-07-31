import type { GLTextureFormats } from './context';
import { Framebuffer } from './framebuffer';
import { assertValidTextureDimensions } from './texture';

export class FboPool {
  private static readonly MAX_POOL_SIZE_PER_BUCKET = 10;
  /** Bounds retained idle GPU allocations when document dimensions churn. */
  private static readonly MAX_IDLE_FRAMEBUFFERS = 32;

  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool = new Map<string, Framebuffer[]>();
  private readonly available = new Set<Framebuffer>();
  private readonly inUse = new Set<Framebuffer>();
  private disposed = false;

  constructor(gl: WebGL2RenderingContext, formats: GLTextureFormats) {
    this.gl = gl;
    this.formats = formats;
  }

  acquire(width: number, height: number): Framebuffer {
    if (this.disposed) {
      throw new Error('Cannot acquire a framebuffer from a disposed pool.');
    }
    assertValidTextureDimensions(width, height, 'framebuffer pool');

    const key = this.key(width, height);
    const list = this.pool.get(key);
    const framebuffer = list?.pop();

    if (framebuffer) {
      this.available.delete(framebuffer);
      this.inUse.add(framebuffer);
      return framebuffer;
    }

    const created = Framebuffer.create(this.gl, {
      width,
      height,
      internalFormat: this.formats.internalFormat,
      format: this.formats.format,
      type: this.formats.type,
      filter: this.gl.NEAREST,
      wrap: this.gl.CLAMP_TO_EDGE,
    });
    this.inUse.add(created);
    return created;
  }

  release(framebuffer: Framebuffer): void {
    // `dispose()` is terminal. A caller may still unwind a lease after engine
    // teardown; it was already destroyed as part of the tracked union.
    if (this.disposed) {
      return;
    }
    if (!this.inUse.delete(framebuffer)) {
      throw new Error('Cannot release a framebuffer that is not currently acquired from this pool.');
    }
    const key = this.key(framebuffer.texture.width, framebuffer.texture.height);
    const list = this.pool.get(key) ?? [];

    if (list.length >= FboPool.MAX_POOL_SIZE_PER_BUCKET) {
      framebuffer.destroy();
      return;
    }

    list.push(framebuffer);
    this.available.add(framebuffer);
    this.pool.set(key, list);
    this.pruneIdle();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const framebuffer of new Set([...this.available, ...this.inUse])) framebuffer.destroy();

    this.pool.clear();
    this.available.clear();
    this.inUse.clear();
  }

  private pruneIdle(): void {
    while (this.available.size > FboPool.MAX_IDLE_FRAMEBUFFERS) {
      const oldest = this.available.values().next().value as Framebuffer | undefined;
      if (!oldest) return;
      this.available.delete(oldest);
      const key = this.key(oldest.texture.width, oldest.texture.height);
      const bucket = this.pool.get(key);
      if (bucket) {
        const index = bucket.indexOf(oldest);
        if (index >= 0) bucket.splice(index, 1);
        if (bucket.length === 0) this.pool.delete(key);
      }
      oldest.destroy();
    }
  }

  private key(width: number, height: number): string {
    return `${width}x${height}`;
  }
}
