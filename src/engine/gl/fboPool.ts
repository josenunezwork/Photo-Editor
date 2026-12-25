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
   * Below this many bytes (8 MiB) a framebuffer counts toward {@link MAX_IDLE_FRAMEBUFFERS} by its share of them, though
   * never less than 1/8: a plain count destroyed and re-created the small ones of twenty styled layers every frame.
   * Small ones alone then stop at the byte bound, which 32 of this size reach too.
   */
  private static readonly SMALL_BYTES = FboPool.MAX_IDLE_BYTES / FboPool.MAX_IDLE_FRAMEBUFFERS;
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
  /**
   * The other half of {@link MIN_IDLE_ACQUISITION_AGE}, and the only half that
   * can expire when work stops. That window is counted in *acquisitions*, and
   * acquisitions only happen while something is compositing — so closing every
   * document and sitting in the Project Hub freezes the clock with the window
   * still open, and the idle set of a document that no longer exists is
   * retained until the compositor itself is disposed. {@link retireIdle}
   * measures *time* instead and charges {@link MAX_IDLE_BYTES} without the
   * reuse exemption once the pool has been completely quiet this long.
   *
   * 15 s is chosen to clear a human pause, not a frame pause: the render loop
   * is "not dirty" between brush strokes, and re-creating a working set costs
   * ~0.63 ms per 4096x3072 target (≈6 ms for the ten a frame needs), so a
   * one-second deadline would pay that between every stroke. It is far below
   * any walked-away window.
   */
  static readonly IDLE_RETIREMENT_MS = 15_000;

  private readonly gl: WebGL2RenderingContext;
  private readonly formats: GLTextureFormats;
  /** Instance mirror of {@link IDLE_RETIREMENT_MS} so callers holding a live compositor avoid importing FboPool at boot. */
  readonly idleRetirementMs = FboPool.IDLE_RETIREMENT_MS;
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
  /**
   * {@link retireIdle}'s arming state: the caller's clock reading when the pool
   * was first seen completely idle, and the acquisition count it held then. The
   * pool reads no clock of its own — the render loop passes the one it already
   * has — and a changed acquisition count is exactly what "work happened since"
   * means, so no stamping is added to the `acquire`/`release` hot path.
   */
  private idleSinceMs: number | null = null;
  private idleSinceAcquisitions = 0;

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

  /**
   * An idle picture with room for this one, up to four times its size, or a new one of exactly this size: for passes
   * that read and write by pixel, and draw no further than `width` x `height`. The largest that fits is taken, so layers
   * of many sizes, drawn one after another, share a few pictures instead of keeping a set each.
   */
  acquireRoomy(width: number, height: number): Framebuffer {
    let roomy = null as Framebuffer | null;
    for (const { texture } of this.disposed ? [] : this.available) {
      const area = texture.width * texture.height;
      if (texture.width >= width && texture.height >= height && area <= 4 * width * height
        && (!roomy || area > roomy.texture.width * roomy.texture.height)) roomy = this.pool.get(this.key(texture.width, texture.height))!.at(-1)!;
    }
    return this.acquire(roomy?.texture.width ?? width, roomy?.texture.height ?? height);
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

  /**
   * Hands a leased framebuffer to the caller for good: the pool forgets it and
   * the caller must destroy it. Lets a cache keep a finished pass result as its
   * retained texture instead of copying it into a second one of the same shape.
   */
  detach(framebuffer: Framebuffer): void {
    // `dispose()` already destroyed every lease; there is nothing left to hand over.
    if (this.disposed) {
      return;
    }
    if (!this.inUse.delete(framebuffer)) {
      throw new Error('Cannot detach a framebuffer that is not currently acquired from this pool.');
    }
  }

  /**
   * Takes ownership of a framebuffer this pool did not lease, as if it had just
   * been released. The caller guarantees it was created with this pool's
   * formats, filter and wrap, and keeps no reference to it.
   */
  adopt(framebuffer: Framebuffer): void {
    if (this.disposed) {
      framebuffer.destroy();
      return;
    }
    if (this.inUse.has(framebuffer) || this.available.has(framebuffer)) {
      throw new Error('Cannot adopt a framebuffer this pool already owns.');
    }
    this.inUse.add(framebuffer);
    this.release(framebuffer);
  }

  /**
   * Retires an idle set that has stopped being reused, charging it
   * {@link MAX_IDLE_BYTES} with the reuse exemption bypassed. `nowMs` is the
   * caller's monotonic clock — in production driven by a single idle timer
   * armed after each composite render completes (rather than polling on every
   * animation frame).
   *
   * Safe to call on any tick: it returns before any scan of `available`
   * unless the pool has held zero leases *and* made zero acquisitions for
   * {@link IDLE_RETIREMENT_MS}. Both conditions matter. A frame in flight holds
   * up to three document-sized targets across a clipping run and re-acquires
   * the rest immediately, so a lease outstanding means "do not touch"; and an
   * acquisition since the last observation means the set is a live working set,
   * which must be kept however long the session has run.
   */
  retireIdle(nowMs: number): void {
    // Only the lease test is load-bearing here, and it is the one this method
    // must not get wrong. The other two are deliberate belt and braces, each a
    // single comparison: `dispose()` has already cleared both sets, and the
    // reset is subsumed by the re-arm below, because `available` only ever
    // grows through `release` — which always follows an `acquire` that moved
    // `acquisitions`.
    if (this.disposed || this.inUse.size > 0 || this.available.size === 0) {
      this.idleSinceMs = null;
      return;
    }

    if (this.idleSinceMs === null || this.idleSinceAcquisitions !== this.acquisitions) {
      this.idleSinceMs = nowMs;
      this.idleSinceAcquisitions = this.acquisitions;
      return;
    }

    if (nowMs - this.idleSinceMs < FboPool.IDLE_RETIREMENT_MS) return;

    while (this.idleBytes() > FboPool.MAX_IDLE_BYTES) {
      if (!this.evictOldestIdle(false)) break;
    }

    // Re-arm instead of re-scanning `available` if called again before any new
    // acquisition: the pass above already brought the set inside the byte bound.
    this.idleSinceMs = nowMs;
  }

  /**
   * Milliseconds until {@link retireIdle} can next evict over-budget idle
   * framebuffers, or `null` when nothing over budget is waiting. Lets a
   * timer-driven caller re-arm once if an out-of-band acquisition or active
   * lease deferred retirement during the previous quiet window, then go silent.
   */
  nextIdleRetirementDelayMs(nowMs: number): number | null {
    if (this.disposed || this.available.size === 0) return null;
    if (this.inUse.size > 0) return FboPool.IDLE_RETIREMENT_MS;
    if (this.idleBytes() <= FboPool.MAX_IDLE_BYTES) return null;
    if (this.idleSinceMs === null || this.idleSinceAcquisitions !== this.acquisitions) {
      return FboPool.IDLE_RETIREMENT_MS;
    }
    return Math.max(0, FboPool.IDLE_RETIREMENT_MS - (nowMs - this.idleSinceMs));
  }

  /**
   * Destroys every idle framebuffer now, whatever its age or size. For an owner
   * that has finished a unit of work and keeps the pool only so its next unit
   * can start without rebuilding the compositor around it: {@link retireIdle}
   * waits for a quiet period on the caller's clock and then only trims to the
   * byte bound, so it frees nothing at the moment such an owner goes idle.
   * Leased framebuffers are untouched.
   */
  releaseIdle(): void {
    if (this.disposed) return;
    for (const framebuffer of this.available) framebuffer.destroy();
    this.available.clear();
    this.pool.clear();
    this.idleSinceMs = null;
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
    while (this.available.size > FboPool.MAX_IDLE_FRAMEBUFFERS && this.idleCount() > FboPool.MAX_IDLE_FRAMEBUFFERS) {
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

  private idleCount(): number {
    let count = 0;
    for (const framebuffer of this.available) count += Math.min(1, Math.max(1 / 8, this.bytesOf(framebuffer) / FboPool.SMALL_BYTES));
    return count;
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
