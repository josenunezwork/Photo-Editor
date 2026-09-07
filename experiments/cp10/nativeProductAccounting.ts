/** Pass-through observation of actual calls. Format estimates are not driver VRAM or RSS. */
export function observeNativeProductAllocations(gl: WebGL2RenderingContext) {
  const allocated = new Map<WebGLTexture, number>();
  const formats = new Map<number, number>([[gl.RGBA8, 4], [gl.RGBA16F, 8], [gl.RGBA32F, 16], [gl.R8, 1], [gl.R16F, 2], [gl.R32F, 4], [gl.RGB32F, 12], [gl.RG8, 2], [gl.RGBA, 4]]);
  let phase = 'setup', liveBytes = 0, peakBytes = 0, peakTextures = 0;
  const phases: Record<string, { readCalls: number; readBytes: number; maxReadBytes: number; maxReadBufferBytes: number; shaCalls: number; shaInputBytes: number; maxShaInputBytes: number }> = {};
  const current = () => phases[phase] ??= { readCalls: 0, readBytes: 0, maxReadBytes: 0, maxReadBufferBytes: 0, shaCalls: 0, shaInputBytes: 0, maxShaInputBytes: 0 };
  const create = gl.createTexture.bind(gl), remove = gl.deleteTexture.bind(gl), image2d = gl.texImage2D.bind(gl), image3d = gl.texImage3D.bind(gl), read = gl.readPixels.bind(gl), digest = crypto.subtle.digest.bind(crypto.subtle);
  gl.createTexture = () => { const texture = create(); if (texture) { allocated.set(texture, 0); peakTextures = Math.max(peakTextures, allocated.size); } return texture; };
  gl.deleteTexture = texture => { remove(texture); if (texture) { liveBytes -= allocated.get(texture) ?? 0; allocated.delete(texture); } };
  const account = (args: unknown[], depth: boolean) => {
    const texture = gl.getParameter(depth ? gl.TEXTURE_BINDING_3D : gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const bytesPerPixel = formats.get(args[2] as number), w = args[3], h = args[4], d = depth ? args[5] : 1;
    if (!texture || !allocated.has(texture) || args[1] !== 0 || !bytesPerPixel || typeof w !== 'number' || typeof h !== 'number' || typeof d !== 'number') throw new Error('Unaccounted native allocation shape');
    const bytes = w * h * d * bytesPerPixel; liveBytes += bytes - allocated.get(texture)!; allocated.set(texture, bytes); peakBytes = Math.max(peakBytes, liveBytes);
  };
  gl.texImage2D = ((...args: unknown[]) => { Reflect.apply(image2d, gl, args); account(args, false); }) as typeof gl.texImage2D;
  gl.texImage3D = ((...args: unknown[]) => { Reflect.apply(image3d, gl, args); account(args, true); }) as typeof gl.texImage3D;
  gl.readPixels = ((...args: unknown[]) => {
    const values = current(), width = args[2] as number, height = args[3] as number;
    const channels = args[4] === gl.RED ? 1 : args[4] === gl.RG ? 2 : 4;
    const bytes = width * height * channels * (args[5] === gl.FLOAT ? 4 : args[5] === gl.HALF_FLOAT ? 2 : 1);
    values.readCalls++; values.readBytes += bytes; values.maxReadBytes = Math.max(values.maxReadBytes, bytes);
    if (ArrayBuffer.isView(args[6])) values.maxReadBufferBytes = Math.max(values.maxReadBufferBytes, args[6].buffer.byteLength);
    Reflect.apply(read, gl, args);
  }) as typeof gl.readPixels;
  crypto.subtle.digest = (algorithm, data) => { const values = current(); values.shaCalls++; values.shaInputBytes += data.byteLength; values.maxShaInputBytes = Math.max(values.maxShaInputBytes, data.byteLength); return digest(algorithm, data); };
  return {
    phase(value: string) { phase = value; },
    snapshot() { return { liveBytes, peakBytes, textures: allocated.size, peakTextures, phases: structuredClone(phases) }; },
    restore() { gl.createTexture = create; gl.deleteTexture = remove; gl.texImage2D = image2d; gl.texImage3D = image3d; gl.readPixels = read; crypto.subtle.digest = digest; },
  };
}

/** One settled liveness sample: what is still reachable after a forced collection. */
export interface CreativeCarrierSampleV1 {
  readonly label: string;
  readonly liveBytes: number;
  readonly liveCarriers: number;
  readonly allocatedBytes: number;
  readonly heapBytes: number;
}
export interface CreativeCarrierCensusV1 {
  phase(label: string): void;
  /** Forces collection, then reports what survives. Approximate upward: a surviving buffer is never undercounted. */
  settle(label: string): Promise<CreativeCarrierSampleV1>;
  autoSample(enabled: boolean): void;
  snapshot(): Readonly<{
    collectable: boolean; samples: readonly CreativeCarrierSampleV1[];
    peakLiveBytes: number; peakLiveCarriers: number; allocatedBytes: number; allocations: number;
    byPhase: Readonly<Record<string, Readonly<{ allocatedBytes: number; allocations: number; peakLiveBytes: number }>>>;
  }>;
  restore(): void;
}
interface CarrierRecordV1 { readonly bytes: number; readonly phase: string; readonly kind: string; readonly ref: { deref(): object | undefined } }
type WeakRefCtor = new (target: object) => { deref(): object | undefined };
type TypedCtor = typeof Uint8Array | typeof Float32Array | typeof Uint16Array | typeof Uint8ClampedArray;

/**
 * CPU proof-carrier census for `creativePreservationAllocationBudgetV1`.
 *
 * The budget it measures is a CPU carrier envelope, so this counts the byte buffers the proof paths
 * actually allocate — `readPixels` destinations, `.slice()` detachments and large typed-array
 * allocations — and reports how many of them are simultaneously reachable. Liveness comes from
 * `WeakRef` plus an explicitly exposed collector (`--js-flags=--expose-gc`); without that collector
 * `collectable` is false and every sample is an allocation upper bound rather than a liveness fact.
 * `deref` keeps an object alive for the rest of its job, so a sample can only over-report — which is
 * the safe direction for a budget. These are accounting bytes, never process RSS or driver VRAM.
 */
export function observeCreativeProofCarriersV1(gl: WebGL2RenderingContext, minCarrierBytes = 1024 * 1024): CreativeCarrierCensusV1 {
  const scope = globalThis as unknown as { WeakRef?: WeakRefCtor; gc?: () => void; performance?: { memory?: { usedJSHeapSize?: number } } };
  const Weak = scope.WeakRef;
  const collect = typeof scope.gc === 'function' ? scope.gc.bind(scope) : null;
  const records: CarrierRecordV1[] = [];
  const samples: CreativeCarrierSampleV1[] = [];
  const byPhase: Record<string, { allocatedBytes: number; allocations: number; peakLiveBytes: number }> = {};
  let phase = 'setup', allocatedBytes = 0, allocations = 0, peakLiveBytes = 0, peakLiveCarriers = 0, sampling = false, restored = false;
  const bucket = () => byPhase[phase] ??= { allocatedBytes: 0, allocations: 0, peakLiveBytes: 0 };
  // One buffer is one carrier however many seams observe it: a `.slice()` that is then handed to
  // `crypto.subtle.digest` must not be counted twice, or every hashed frame doubles the peak.
  const seen = new WeakSet<ArrayBuffer>();
  const record = (buffer: unknown, bytes: number, kind: string) => {
    if (!Weak || restored || !(buffer instanceof ArrayBuffer) || !Number.isFinite(bytes) || bytes < minCarrierBytes) return;
    if (seen.has(buffer)) return;
    seen.add(buffer);
    const entry = bucket();
    records.push({ bytes, phase, kind, ref: new Weak(buffer) });
    allocatedBytes += bytes; allocations++; entry.allocatedBytes += bytes; entry.allocations++;
  };
  // Mask planes and owned copies are plain constructor allocations, and the blanket budget term's
  // per-pixel byte planes are exactly those. A construct trap keeps `prototype`, `instanceof` and the
  // intrinsic getter checks in `proofBufferPool` intact, so instrumented arrays stay indistinguishable.
  const constructed = new Map<string, TypedCtor>();
  for (const name of ['Uint8Array', 'Float32Array', 'Uint16Array', 'Uint8ClampedArray'] as const) {
    const target = (globalThis as unknown as Record<string, TypedCtor>)[name]!;
    constructed.set(name, target);
    (globalThis as unknown as Record<string, unknown>)[name] = new Proxy(target, {
      construct(inner, args: unknown[], newTarget: TypedCtor) {
        const value = Reflect.construct(inner as unknown as new () => object, args, newTarget) as ArrayBufferView;
        try { if (typeof args[0] === 'number') record(value.buffer, value.byteLength, 'construct'); } catch { /* census must never break the path */ }
        return value;
      },
    });
  }
  const read = gl.readPixels.bind(gl);
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  const slices = new Map<TypedCtor, (this: unknown, ...args: number[]) => unknown>();
  for (const ctor of [Uint8Array, Float32Array, Uint16Array] as TypedCtor[]) {
    const original = ctor.prototype.slice as unknown as (this: unknown, ...args: number[]) => unknown;
    slices.set(ctor, original);
    (ctor.prototype as unknown as { slice: unknown }).slice = function patched(this: unknown, ...args: number[]) {
      const value = Reflect.apply(original, this, args) as ArrayBufferView;
      try { record(value.buffer, value.byteLength, 'slice'); } catch { /* census must never break the path */ }
      return value;
    };
  }
  gl.readPixels = ((...args: unknown[]) => {
    Reflect.apply(read, gl, args);
    if (ArrayBuffer.isView(args[6])) record(args[6].buffer, args[6].buffer.byteLength, 'readback');
  }) as typeof gl.readPixels;
  crypto.subtle.digest = (async (algorithm: AlgorithmIdentifier, data: BufferSource) => {
    if (ArrayBuffer.isView(data)) record(data.buffer, data.buffer.byteLength, 'digest-input');
    // Hashing is where the most carriers are simultaneously held, and it is already an async
    // boundary in every caller, so it is the cheapest honest place to force a liveness sample.
    if (sampling) await settle(`digest:${phase}`);
    return digest(algorithm, data as BufferSource);
  }) as typeof crypto.subtle.digest;
  const macrotask = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  async function settle(label: string): Promise<CreativeCarrierSampleV1> {
    for (let pass = 0; pass < 2; pass++) { await macrotask(); collect?.(); }
    let liveBytes = 0, liveCarriers = 0;
    const survivors: CarrierRecordV1[] = [];
    for (const entry of records) {
      if (entry.ref.deref() === undefined) continue;
      survivors.push(entry); liveBytes += entry.bytes; liveCarriers++;
    }
    records.length = 0; records.push(...survivors);
    peakLiveBytes = Math.max(peakLiveBytes, liveBytes); peakLiveCarriers = Math.max(peakLiveCarriers, liveCarriers);
    const entry = bucket(); entry.peakLiveBytes = Math.max(entry.peakLiveBytes, liveBytes);
    const sample = Object.freeze({ label, liveBytes, liveCarriers, allocatedBytes, heapBytes: scope.performance?.memory?.usedJSHeapSize ?? 0 });
    samples.push(sample);
    return sample;
  }
  return {
    phase(value: string) { phase = value; bucket(); },
    settle,
    autoSample(enabled: boolean) { sampling = enabled; },
    snapshot: () => Object.freeze({ collectable: !!collect && !!Weak, samples: Object.freeze([...samples]),
      peakLiveBytes, peakLiveCarriers, allocatedBytes, allocations, byPhase: structuredClone(byPhase) }),
    restore() {
      restored = true; gl.readPixels = read; crypto.subtle.digest = digest;
      for (const [ctor, original] of slices) (ctor.prototype as unknown as { slice: unknown }).slice = original;
      for (const [name, original] of constructed) (globalThis as unknown as Record<string, unknown>)[name] = original;
    },
  };
}
