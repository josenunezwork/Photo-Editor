/**
 * The large fill model (Big LaMa) on the graphics card, at 512 by 512: a view of a photo with a hole goes in, the whole
 * view without one comes out. Runs in a worker of its own (largeFill.worker.ts). The weights come from bigLamaWeights.ts.
 */
import { BLOCKS, CHANNELS, GLOBAL, LAMA_SIZE, LOCAL, lamaLayerBytes, lamaLayout, type LamaLayer } from './bigLamaWeights';
import { convShader, HALF_WAVE, upShader, WAVE, waveShader, type ConvShape } from './bigLamaShaders';

/** What is used here of WebGPU; the compiler's own library does not know it yet. */
interface GpuBuffer { readonly size: number; mapAsync(mode: number): Promise<void>; getMappedRange(): ArrayBuffer; unmap(): void; destroy(): void }
interface GpuPipeline { getBindGroupLayout(index: number): object }
interface GpuPass { setPipeline(pipeline: GpuPipeline): void; setBindGroup(index: number, group: object): void; dispatchWorkgroups(x: number, y: number, z: number): void; end(): void }
interface GpuEncoder { beginComputePass(): GpuPass; copyBufferToBuffer(from: GpuBuffer, fromOffset: number, to: GpuBuffer, toOffset: number, size: number): void; finish(): object }
interface GpuDevice {
  readonly queue: { writeBuffer(buffer: GpuBuffer, offset: number, data: ArrayBufferView, from?: number, size?: number): void; submit(commands: readonly object[]): void; onSubmittedWorkDone(): Promise<void> };
  readonly lost: Promise<{ readonly message: string }>;
  createBuffer(options: { readonly size: number; readonly usage: number }): GpuBuffer;
  createShaderModule(options: { readonly code: string }): object;
  createComputePipelineAsync(options: { readonly layout: 'auto'; readonly compute: { readonly module: object } }): Promise<GpuPipeline>;
  createBindGroup(options: { readonly layout: object; readonly entries: readonly { readonly binding: number; readonly resource: { readonly buffer: GpuBuffer; readonly offset?: number; readonly size?: number } }[] }): object;
  createCommandEncoder(): GpuEncoder;
  pushErrorScope(filter: 'validation' | 'out-of-memory'): void;
  popErrorScope(): Promise<{ readonly message: string } | null>;
  destroy(): void;
}
interface GpuAdapter {
  readonly features: { has(name: string): boolean };
  readonly info?: { readonly isFallbackAdapter?: boolean };
  readonly limits: { readonly maxStorageBufferBindingSize: number; readonly maxBufferSize: number };
  requestDevice(options: { readonly requiredFeatures: readonly string[]; readonly requiredLimits: Readonly<Record<string, number>> }): Promise<GpuDevice>;
}
interface Gpu { requestAdapter(options: { readonly powerPreference: 'high-performance' }): Promise<GpuAdapter | null> }

const MAP_READ = 1, COPY_SRC = 4, COPY_DST = 8, STORAGE = 128;

/** A card the model can run on, or null. Nothing is loaded to find out. Good for one use: a card gives one device only. */
export async function findLamaCard(): Promise<{ readonly adapter: GpuAdapter; readonly isHalf: boolean; readonly largest: number } | null> {
  const gpu = (navigator as unknown as { readonly gpu?: Gpu }).gpu, adapter = await gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  const isHalf = adapter.features.has('shader-f16'), largest = Math.max(lamaLayout().byteLength, 64 * LAMA_SIZE * LAMA_SIZE * (isHalf ? 2 : 4));
  return adapter.limits.maxStorageBufferBindingSize >= largest && adapter.limits.maxBufferSize >= largest ? { adapter, isHalf, largest } : null;
}

interface Step { readonly pipeline: GpuPipeline; readonly group: object; readonly runs: readonly [number, number, number]; readonly cost: number }

/** In one fill. */
const ALL_MULTIPLICATIONS = 2.2e11;
/** One turn on the card is meant to take so long, so that the screen gets its own in between. */
const TURN_MS = 25;
/** Multiplications in the first turn, before anything is known of the card, and the fewest and most in a later one. */
const FIRST_TURN = 5e9, SHORTEST_TURN = 2e9, LONGEST_TURN = 6e10;

export interface LamaNet {
  /** `view`: RGBA, clear in the hole. */
  fill(view: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<Uint8ClampedArray<ArrayBuffer>>;
  close(): void;
  /** Resolves when the card is taken away. */
  readonly lost: Promise<unknown>;
  /** Bytes held on the card. */
  readonly byteLength: number;
}

/** Puts the packed weights on the card and makes the steps ready. Throws where it has no room for them. */
export async function openLamaNet(card: NonNullable<Awaited<ReturnType<typeof findLamaCard>>>, weights: Uint8Array<ArrayBuffer>): Promise<LamaNet> {
  const { adapter, isHalf, largest } = card;
  const device = await adapter.requestDevice({ requiredFeatures: isHalf ? ['shader-f16'] : [], requiredLimits: { maxStorageBufferBindingSize: largest, maxBufferSize: largest } });
  let isLost = false;
  const lost = device.lost.then((info) => { isLost = true; return info; });
  try {
    device.pushErrorScope('validation');
    device.pushErrorScope('out-of-memory');
    let byteLength = 0;
    const buffer = (size: number, usage = STORAGE): GpuBuffer => { byteLength += size; return device.createBuffer({ size, usage }); };
    const picture = (channels: number, places: number): GpuBuffer => buffer(channels * places * (isHalf ? 2 : 4));
    const { layers } = lamaLayout(), all = LAMA_SIZE * LAMA_SIZE, small = WAVE * WAVE, halfWave = WAVE * HALF_WAVE;
    const held = buffer(weights.byteLength, STORAGE | COPY_DST);
    for (let at = 0; at < weights.byteLength; at += 16 << 20) {
      device.queue.writeBuffer(held, at, weights, at, Math.min(16 << 20, weights.byteLength - at));
      await device.queue.onSubmittedWorkDone();
    }
    const view = buffer(all * 4, STORAGE | COPY_DST), made = buffer(all * 4, STORAGE | COPY_SRC), out = buffer(all * 4, MAP_READ | COPY_DST);
    // The way down and the way up are never needed at once.
    const large = picture(64, all), middle = picture(128, all / 4), less = picture(256, all / 16);
    const state = picture(CHANNELS, small), next = picture(CHANNELS, small);
    const before = picture(GLOBAL / 2, small), after = picture(GLOBAL / 2, small), waves = picture(GLOBAL, halfWave), others = picture(GLOBAL, halfWave), second = picture(GLOBAL, small);

    const pipelines = new Map<string, Promise<GpuPipeline>>(), steps: (() => Promise<Step>)[] = [];
    const add = ({ code, runs }: { readonly code: string; readonly runs: readonly [number, number, number] }, cost: number, layer: LamaLayer | null, ...buffers: GpuBuffer[]): void => {
      if (!pipelines.has(code)) pipelines.set(code, device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }) } }));
      steps.push(async () => {
        const pipeline = await pipelines.get(code)!, entries = buffers.map((one, n) => ({ binding: n + 1, resource: { buffer: one } as { buffer: GpuBuffer; offset?: number; size?: number } }));
        if (layer) entries.unshift({ binding: 0, resource: { buffer: held, offset: layer.offset, size: lamaLayerBytes(layer) } });
        return { pipeline, group: device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries }), runs, cost };
      });
    };
    const conv = (name: string, shape: Pick<ConvShape, 'width'> & Partial<ConvShape>, ...buffers: GpuBuffer[]): void => {
      const layer = layers.get(name)!, { height = shape.width, stride = 1 } = shape;
      add(convShader({ ...shape, height, inputs: layer.inputs, outputs: layer.outputs, kernel: layer.kernel }, isHalf), (layer.inputs * layer.outputs * layer.kernel ** 2 * shape.width * height) / stride ** 2, layer, ...buffers);
    };
    const wave = (pass: Parameters<typeof waveShader>[0], ...buffers: GpuBuffer[]): void => { add(waveShader(pass, GLOBAL / 2, isHalf), 3e8, null, ...buffers); };
    const up = (name: string, size: number, from: GpuBuffer, to: GpuBuffer): void => {
      const layer = layers.get(name)!;
      add(upShader({ size, inputs: layer.inputs, outputs: layer.outputs }, isHalf), layer.inputs * layer.outputs * 9 * size * size, layer, from, to);
    };

    conv('in', { width: LAMA_SIZE, bytes: 'view' }, view, large);
    conv('down1', { width: LAMA_SIZE, stride: 2 }, large, middle);
    conv('down2', { width: 256, stride: 2 }, middle, less);
    conv('down3', { width: 128, stride: 2 }, less, state);
    for (let block = 0; block < BLOCKS; block += 1) for (const [half, from, to] of [[1, state, next], [2, next, state]] as const) {
      const name = `${String(block)}.${String(half)}`, onto = half === 2 ? { onto: true as const } : {};
      conv(`${name}.before`, { width: WAVE, from: LOCAL }, from, before);
      wave('rows', before, waves);
      wave('columns', waves, others);
      conv(`${name}.waves`, { width: HALF_WAVE, height: WAVE }, others, waves);
      wave('columns back', waves, others);
      wave('rows back', others, after, before);
      conv(`${name}.after`, { width: WAVE, bare: true }, after, second);
      conv(`${name}.local`, { width: WAVE, ...onto }, from, to);
      conv(`${name}.global`, { width: WAVE, to: LOCAL, plus: true, ...onto }, from, to, second);
    }
    up('up1', 64, state, less);
    up('up2', 128, less, middle);
    up('up3', 256, middle, large);
    conv('out', { width: LAMA_SIZE, bytes: 'picture' }, large, made);
    const ready = await Promise.all(steps.map((step) => step()));
    const wrong = await device.popErrorScope() ?? await device.popErrorScope();
    if (wrong) throw new Error(wrong.message);

    let turn = FIRST_TURN;
    return {
      lost, byteLength,
      close: () => { device.destroy(); },
      async fill(pixels, signal) {
        device.pushErrorScope('validation');
        device.pushErrorScope('out-of-memory');
        device.queue.writeBuffer(view, 0, pixels);
        for (let n = 0; n < ready.length;) {
          signal?.throwIfAborted();
          const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(), began = performance.now();
          let cost = 0;
          for (; n < ready.length && (cost === 0 || cost + ready[n]!.cost <= turn); n += 1) {
            const { pipeline, group, runs } = ready[n]!;
            pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...runs);
            cost += ready[n]!.cost;
          }
          pass.end();
          if (n === ready.length) encoder.copyBufferToBuffer(made, 0, out, 0, all * 4);
          device.queue.submit([encoder.finish()]);
          await device.queue.onSubmittedWorkDone();
          turn = Math.min(LONGEST_TURN, Math.max(SHORTEST_TURN, cost * TURN_MS / Math.max(1, performance.now() - began)));
        }
        const wrongNow = await device.popErrorScope() ?? await device.popErrorScope();
        if (wrongNow || isLost) throw new Error(wrongNow?.message ?? 'The graphics card was taken away.');
        await out.mapAsync(MAP_READ);
        const answer = new Uint8ClampedArray(out.getMappedRange().slice(0));
        out.unmap();
        return answer;
      },
    };
  } catch (error) {
    device.destroy();
    throw error;
  }
}

/** How long a whole fill would take on this card, in milliseconds, from a hundredth of its work with nothing in it. */
export async function timeLamaCard({ adapter, isHalf, largest }: NonNullable<Awaited<ReturnType<typeof findLamaCard>>>): Promise<number> {
  const device = await adapter.requestDevice({ requiredFeatures: isHalf ? ['shader-f16'] : [], requiredLimits: { maxStorageBufferBindingSize: largest, maxBufferSize: largest } });
  try {
    const shape = { width: WAVE, height: WAVE, inputs: CHANNELS, outputs: LOCAL, kernel: 3 }, { code, runs } = convShader(shape, isHalf), bytes = isHalf ? 2 : 4;
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }) } });
    const sizes = [lamaLayerBytes(shape), CHANNELS * WAVE * WAVE * bytes, LOCAL * WAVE * WAVE * bytes];
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: sizes.map((size, binding) => ({ binding, resource: { buffer: device.createBuffer({ size, usage: STORAGE }) } })) });
    let best = Infinity;
    for (let round = 0; round < 4; round += 1) {
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(), began = performance.now();
      pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...runs); pass.end();
      device.queue.submit([encoder.finish()]);
      await device.queue.onSubmittedWorkDone();
      best = Math.min(best, performance.now() - began);
    }
    return best * ALL_MULTIPLICATIONS / (CHANNELS * LOCAL * 9 * WAVE * WAVE);
  } finally { device.destroy(); }
}
