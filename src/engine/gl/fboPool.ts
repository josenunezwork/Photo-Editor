import type { GLTextureFormats } from './context';
import { Framebuffer } from './framebuffer';
import { assertValidTextureDimensions } from './texture';

export class FboPool {
  private static readonly MAX_POOL_SIZE_PER_BUCKET = 10;
  /** Bounds retained idle GPU allocations when document dimensions churn. */
  private static readonly MAX_IDLE_FRAMEBUFFERS = 32;
  /**
   * Byte bound on the idle set, because the count bound above cannot see size:
   * a 64x64 idle framebuffer and a 4096x3072 RGBA16F one each cost it exactly
   * 1, so the same 32 slots are 12 MiB of one document and 3 GiB of another.
   *
   * Measured on the real `Compositor` against a real WebGL2 context (RGBA16F,
   * 8 bytes/px): a 2048x1536 document with eight layers, nested groups, a
   * clipping run and effects peaks at ten concurrent document-sized targets
   * and leaves all ten idle (240 MiB); at 4096x3072 the same ten are 960 MiB.
   * Rendering one further document size — a crop, a resize, a second tab —
   * adds another ten that nothing will ever ask for again, and the count bound
   * happily retains 32 of them.
   */
  private static readonly MAX_IDLE_BYTES = 256 * 1024 * 1024;
  /**
   * How long a framebuffer must go unused before its bytes are charged against
   * {@link MAX_IDLE_BYTES}, counted in acquisitions. One composite of a heavy
   * document measured 13-25 acquisitions, so this is roughly five composites:
   * long enough that the set a live document reuses every frame is never
   * evicted — re-creating one 4096x3072 target measured 0.63 ms and a frame
   * needs ten of them, so a byte bound that evicted the working set would cost
   * more than the memory it saved — and short enough that the targets a crop,
   * a resize or a closed document left behind are released within a few frames
   * of further interaction.
   */
  private static readonly MIN_IDLE_ACQUISITION_AGE = 128;

  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  private readonly pool = new Map<string, Framebuffer[]>();
  private readonly available = new Set<Framebuffer>();
  private readonly inUse = new Set<Framebuffer>();
  /**
   * Monotonic acquisition clock. Every use — acquire and release alike — stamps
   * the framebuffer with the current value, so `available` (insertion-ordered,
   * and re-entered on every release) is ordered by exactly the same key the
   * age test reads: the front of that set always holds the smallest stamp.
   */
  private acquisitions = 0;
  private readonly lastUsed = new WeakMap<Framebuffer, number>();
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

    this.acquisitions += 1;
    const key = this.key(width, height);
    const list = this.pool.get(key);
    const framebuffer = list?.pop();

    if (framebuffer) {
      this.available.delete(framebuffer);
      this.inUse.add(framebuffer);
      this.lastUsed.set(framebuffer, this.acquisitions);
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
    this.lastUsed.set(created, this.acquisitions);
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
    this.lastUsed.set(framebuffer, this.acquisitions);
    this.pool.set(key, list);
    this.pruneIdle();
  }

  /** On-demand allocation accounting; no handles escape and no per-frame scan is added. */
  allocationStats(): Readonly<{ acquired: number; idle: number; acquiredBytes: number; idleBytes: number; estimatedTextureBytes: number }> {
    let acquiredBytes = 0;
    for (const framebuffer of this.inUse) acquiredBytes += this.bytesOf(framebuffer);
    const idleBytes = this.idleBytes();
    return Object.freeze({ acquired: this.inUse.size, idle: this.available.size, acquiredBytes, idleBytes, estimatedTextureBytes: acquiredBytes + idleBytes });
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
      if (!this.evictOldestIdle(false)) return;
    }

    // The byte bound never takes the working set: the front of `available` is
    // the least recently used framebuffer, so once it is too young to evict,
    // every framebuffer behind it is younger still and the pass is finished.
    while (this.idleBytes() > FboPool.MAX_IDLE_BYTES) {
      if (!this.evictOldestIdle(true)) return;
    }
  }

  /**
   * Destroys the least recently used idle framebuffer. With `respectReuseAge`
   * the eviction is declined — reporting `false` — when that framebuffer is
   * still inside the reuse window, so a document whose every frame needs its
   * whole idle set keeps it instead of re-creating it.
   */
  private evictOldestIdle(respectReuseAge: boolean): boolean {
    const oldest = this.available.values().next().value as Framebuffer | undefined;
    if (!oldest) return false;
    if (respectReuseAge && this.acquisitions - (this.lastUsed.get(oldest) ?? 0) < FboPool.MIN_IDLE_ACQUISITION_AGE) {
      return false;
    }

    this.available.delete(oldest);
    const key = this.key(oldest.texture.width, oldest.texture.height);
    const bucket = this.pool.get(key);
    if (bucket) {
      const index = bucket.indexOf(oldest);
      if (index >= 0) bucket.splice(index, 1);
      if (bucket.length === 0) this.pool.delete(key);
    }
    oldest.destroy();
    return true;
  }

  private idleBytes(): number {
    let bytes = 0;
    for (const framebuffer of this.available) bytes += this.bytesOf(framebuffer);
    return bytes;
  }

  private bytesOf(framebuffer: Framebuffer): number {
    const pixelBytes = this.formats.type === this.gl.UNSIGNED_BYTE ? 4 : 8;
    return framebuffer.texture.width * framebuffer.texture.height * pixelBytes;
  }

  private key(width: number, height: number): string {
    return `${width}x${height}`;
  }
}
