/**
 * What a small model (MI-GAN 512) makes of a hole in a photo. A fill only starts from its picture and copies none
 * of it (startFromIdea.ts), so the picture may be soft and wrong in its details. Where somebody who stays in the photo
 * touches the hole it is never asked: it draws people badly.
 *
 * Runs in the object finder's worker, which has the runtime and the bundled people model already.
 */
import { VIEW_SIZE } from '@/lib/fill/holeView';
import { FILL_MODEL_FILE } from '@/lib/segmentation/fillModel';
import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { PEOPLE_LOOK } from './photoPeople';
import type { PromptDownloadProgress } from './promptSegmentationProtocol';
import { PromptSegmentationUnavailableError, loadModelFiles } from './promptSegmentationRuntime';

interface Disposable { delete(): void }
interface Tensor extends Disposable { data(): Promise<Float32Array | Uint8Array | Int32Array> }
interface Model { run(input: Disposable): Promise<Tensor[]> }
interface LiteRt {
  loadAndCompile(model: Uint8Array, options: { accelerator: 'webgpu' }): Promise<unknown>;
  Tensor: new (data: Float32Array, shape: number[]) => Disposable;
}

/** Cells of the people model's look around the hole that are its edge, and the share of them somebody has to reach. */
const EDGE = 6;
const SOMEBODY = 0.03;
const CLASSES = 6;

/** Whether the hair, skin or clothes of somebody outside the hole reach its edge. `view` is clear where the hole is. */
export function somebodyAtEdge(view: Uint8Array, scores: Float32Array): boolean {
  const half = VIEW_SIZE / PEOPLE_LOOK, hole = new Uint8Array(PEOPLE_LOOK ** 2), edge = new Uint8Array(PEOPLE_LOOK ** 2);
  for (let p = 0; p < VIEW_SIZE ** 2; p += 1) {
    if (view[p * 4 + 3] === 0) hole[Math.floor(p / VIEW_SIZE / half) * PEOPLE_LOOK + Math.floor((p % VIEW_SIZE) / half)] = 1;
  }
  for (let p = hole.indexOf(1); p >= 0; p = hole.indexOf(1, p + 1)) {
    const x = p % PEOPLE_LOOK, y = Math.floor(p / PEOPLE_LOOK), from = Math.max(0, x - EDGE), to = Math.min(PEOPLE_LOOK, x + EDGE + 1);
    for (let v = Math.max(0, y - EDGE); v <= Math.min(PEOPLE_LOOK - 1, y + EDGE); v += 1) edge.fill(1, v * PEOPLE_LOOK + from, v * PEOPLE_LOOK + to);
  }
  let cells = 0, reached = 0;
  for (let p = edge.indexOf(1); p >= 0; p = edge.indexOf(1, p + 1)) {
    if (hole[p]) continue;
    // Background, hair, body, face, clothes, other.
    const [none, hair, body, face, clothes, other] = Array.from(scores.subarray(p * CLASSES, (p + 1) * CLASSES), Math.exp) as [number, number, number, number, number, number];
    cells += 1;
    if (hair + body + face + clothes > none + other) reached += 1;
  }
  return reached > SOMEBODY * cells;
}

/** The view at the people model's size, with what stands in the hole now. */
function halved(view: Uint8Array): Uint8Array {
  const out = new Uint8Array(PEOPLE_LOOK ** 2 * 4), row = VIEW_SIZE * 4;
  for (let y = 0, k = 0; y < PEOPLE_LOOK; y += 1) for (let x = 0; x < PEOPLE_LOOK; x += 1, k += 4) {
    const at = 2 * y * row + 8 * x;
    for (let c = 0; c < 3; c += 1) out[k + c] = (view[at + c]! + view[at + 4 + c]! + view[at + row + c]! + view[at + row + 4 + c]!) / 4;
    out[k + 3] = 255;
  }
  return out;
}

/** Four planes: 0.5 where the photo is known and -0.5 in the hole, then the photo from -1 to 1, nothing of it in the hole. */
export function fillModelInput(view: Uint8Array): Float32Array {
  const plane = VIEW_SIZE ** 2, out = new Float32Array(4 * plane);
  for (let p = 0; p < plane; p += 1) {
    const known = view[p * 4 + 3] === 255;
    out[p] = known ? 0.5 : -0.5;
    if (known) for (let c = 0; c < 3; c += 1) out[(c + 1) * plane + p] = view[p * 4 + c]! / 127.5 - 1;
  }
  return out;
}

function pictureFrom(planes: ArrayLike<number>): Uint8ClampedArray<ArrayBuffer> {
  const plane = VIEW_SIZE ** 2, out = new Uint8ClampedArray(plane * 4).fill(255);
  for (let p = 0; p < plane; p += 1) for (let c = 0; c < 3; c += 1) out[p * 4 + c] = planes[c * plane + p]! * 127.5 + 127.5;
  return out;
}

export interface BehindHoleOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (progress: PromptDownloadProgress) => void;
  /** The person's yes to the download is on record. */
  readonly mayDownload: boolean;
}

export class BehindHole {
  private ready: Promise<{ readonly module: LiteRt; readonly model: Model }> | null = null;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly people: LocalSegmentationRuntime) {}

  /** The picture for the whole of `view` (`VIEW_SIZE` square, RGBA, clear in the hole), or null where somebody stands at the hole. */
  look(view: Uint8Array, options: BehindHoleOptions): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
    // A brush stroke fills several pieces side by side, and the models take one picture at a time.
    const next = this.last.then(() => this.lookNow(view, options));
    this.last = next.catch(() => undefined);
    return next;
  }

  /** Downloads (with `mayDownload`) and compiles the fill model on WebGPU without reading a photo. */
  prepare(options: BehindHoleOptions): Promise<void> {
    const next = this.last.then(async () => {
      if ((await this.people.initialize(options.signal)).backend !== 'webgpu') throw new PromptSegmentationUnavailableError('cpu-only');
      await this.ensureReady(options);
    });
    this.last = next.catch(() => undefined);
    return next;
  }

  private async ensureReady({ signal, onProgress, mayDownload }: BehindHoleOptions): Promise<{ readonly module: LiteRt; readonly model: Model }> {
    if (!this.ready) {
      const { fill: file } = await loadModelFiles({ fill: FILL_MODEL_FILE }, { signal, onProgress, mayDownload });
      this.ready = (async () => {
        const module = (await import('@litertjs/core')) as unknown as LiteRt;
        return { module, model: await module.loadAndCompile(file, { accelerator: 'webgpu' }) as Model };
      })();
      this.ready.catch(() => { this.ready = null; });
    }
    return this.ready;
  }

  private async lookNow(view: Uint8Array, options: BehindHoleOptions): Promise<Uint8ClampedArray<ArrayBuffer> | null> {
    const { signal } = options;
    // The people model is part of the app: that it runs here on the graphics card says the other will, before anything is downloaded.
    if ((await this.people.initialize(signal)).backend !== 'webgpu') throw new PromptSegmentationUnavailableError('cpu-only');
    if (somebodyAtEdge(view, await this.people.classScores(halved(view), signal))) return null;
    const { module, model } = await this.ensureReady(options);
    signal.throwIfAborted();
    const tensor = new module.Tensor(fillModelInput(view), [1, 4, VIEW_SIZE, VIEW_SIZE]);
    const outputs = await model.run(tensor).finally(() => { tensor.delete(); });
    try { return pictureFrom(await outputs[0]!.data()); } finally { outputs.forEach((output) => { output.delete(); }); }
  }
}
