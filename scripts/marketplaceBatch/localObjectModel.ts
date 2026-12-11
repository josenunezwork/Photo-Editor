// The on-device object model for command-line method runs: the same pinned LiteRT file the browser uses, cached once
// under ~/.cache/gimpshop/models/ and checked against its SHA-256 on every load, run on the same LiteRT WASM runtime.
// The only network request is the first download of the model itself, which carries no photograph and no account.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { LOCAL_SEGMENTATION_MODEL, createLocalSegmentationSelectionCandidate, preprocessRgba8ForLocalSegmentation, readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { liteRtNodeThreads, loadLiteRtInNode, localModelCacheDirectory, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from './liteRtNode';

export { localModelCacheDirectory };

export class LocalObjectModelCorruptError extends Error {
  constructor(message = 'The local object segmentation model failed its integrity check.') { super(message); this.name = 'LocalObjectModelCorruptError'; }
}

function digestOf(bytes: Uint8Array): string { return createHash('sha256').update(bytes).digest('hex'); }

export interface EnsureModelOptions {
  readonly directory?: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

/**
 * The model bytes, from the cache when they are intact, otherwise downloaded once from the pinned URL. A cached file
 * that fails its hash is deleted and fetched again; downloaded bytes that fail it are never written to the cache.
 */
export async function ensureSalientObjectModel(options: EnsureModelOptions = {}): Promise<Uint8Array> {
  const directory = options.directory ?? localModelCacheDirectory();
  const path = join(directory, SALIENT_OBJECT_MODEL.fileName);
  const intact = (bytes: Uint8Array) => bytes.byteLength === SALIENT_OBJECT_MODEL.byteLength && digestOf(bytes) === SALIENT_OBJECT_MODEL.sha256;
  try {
    const cached = new Uint8Array(await readFile(path));
    if (intact(cached)) return cached;
    await rm(path, { force: true });
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const response = await (options.fetch ?? fetch)(SALIENT_OBJECT_MODEL.url, { method: 'GET', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', ...(options.signal ? { signal: options.signal } : {}) });
  if (!response.ok) throw new Error(`The local object segmentation model could not be downloaded (${response.status}).`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!intact(bytes)) throw new LocalObjectModelCorruptError();
  await mkdir(directory, { recursive: true });
  const part = path + '.' + process.pid + '.part';
  await writeFile(part, bytes);
  await rename(part, path);
  return bytes;
}

/** The person model ships in the repository with the editor; its identity is the browser's own pinned descriptor. */
async function readPersonModel(): Promise<Uint8Array> {
  const path = join(dirname(fileURLToPath(import.meta.url)), '../../src/assets/models/selfie_multiclass_256x256.tflite');
  const bytes = new Uint8Array(await readFile(path));
  if (bytes.byteLength !== LOCAL_SEGMENTATION_MODEL.byteLength || digestOf(bytes) !== LOCAL_SEGMENTATION_MODEL.sha256) throw new LocalObjectModelCorruptError('The bundled person model failed its integrity check.');
  return bytes;
}

async function runOnce(module: LiteRtNodeModule, model: LiteRtNodeCompiledModel, input: Float32Array, shape: number[]): Promise<Float32Array> {
  const tensor = new module.Tensor(input, shape);
  let outputs: Awaited<ReturnType<LiteRtNodeCompiledModel['run']>> | null = null;
  try {
    outputs = await model.run(tensor);
    if (outputs.length !== 1) throw new Error('The local model returned an unexpected output count.');
    const values = await outputs[0]!.data();
    if (!(values instanceof Float32Array)) throw new Error('The local model returned an unexpected output type.');
    return values;
  } finally { outputs?.forEach(output => output.delete()); tensor.delete(); }
}

type Compiled = { module: LiteRtNodeModule; model: LiteRtNodeCompiledModel };
// The model bytes are copied into the runtime's memory by the compile; nothing here keeps the JS copy alive.
const compile = (bytes: () => Promise<Uint8Array>, threads: () => number) => async (): Promise<Compiled> => {
  const module = await loadLiteRtInNode();
  return { module, model: await module.loadAndCompile(await bytes(), { accelerator: 'wasm', cpuOptions: { numThreads: threads() } }) };
};

/** The two local models a command-line run uses: the object model (IS-Net) and the bundled person model. */
export type LocalModelName = 'object' | 'people';
/** Runs one preprocessed input through a local model and answers its raw output plane. */
export type LocalModelRun = (model: LocalModelName, input: Float32Array) => Promise<Float32Array>;

/**
 * The local models, raw: a preprocessed input in, the model's output plane out. Each compiles on its first run: the
 * object model on the runtime's threads (`liteRtNodeThreadCount`), the person model, as before, on one. The caller runs
 * one input at a time. A Method run's shared object-model child (`scripts/catalogue/sharedObjectModel.ts`) serves its
 * workers from one of these.
 */
export function openLocalModelRunner(options: EnsureModelOptions = {}): { run: LocalModelRun; close(): void } {
  let object = null as Promise<Compiled> | null;
  let person = null as Promise<Compiled> | null;
  const objectReady = () => (object ??= compile(() => ensureSalientObjectModel(options), liteRtNodeThreads)().catch((error: unknown) => { object = null; throw error; }));
  const personReady = () => (person ??= compile(readPersonModel, () => 1)().catch((error: unknown) => { person = null; throw error; }));
  return {
    run: async (name, input) => {
      if (name === 'object') {
        const { module, model } = await objectReady();
        const size = SALIENT_OBJECT_MODEL.size;
        return runOnce(module, model, input, [1, 3, size, size]);
      }
      const { module, model } = await personReady();
      return runOnce(module, model, input, [1, 256, 256, 3]);
    },
    close: () => {
      const pending = [object, person]; object = null; person = null;
      for (const compiled of pending) void compiled?.then(({ model }) => model.delete(), () => undefined);
    },
  };
}

export interface LocalObjectModelOptions extends EnsureModelOptions {
  /**
   * Runs each model's preprocessed input somewhere else (a Method run's shared object-model child) and answers its
   * raw output. Without it this process compiles its own models. Preprocessing and everything computed from the
   * outputs (the probability plane, the person mask) happen here either way.
   */
  readonly runModel?: LocalModelRun;
}

/**
 * Object and person models for one command-line run. Each loads on first use, so a batch whose photos all pass the
 * classical routes never downloads or compiles anything, and a batch that only needs the object model never
 * compiles the person model. The object model runs on the runtime's threads (`liteRtNodeThreadCount`); the person
 * model, as before, on one. Calls run one at a time on the shared runtime.
 */
export function openLocalObjectModel(options: LocalObjectModelOptions = {}): LocalObjectModelPorts & { close(): void } {
  const own = options.runModel ? null : openLocalModelRunner(options);
  const runModel = options.runModel ?? own!.run;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; };
  return {
    segmentObject: source => serial(async () => salientObjectProbability(await runModel('object', preprocessForSalientObject(source.rgba, source.width, source.height)))),
    segmentPeople: working => serial(async () => {
      const { input, preprocess } = preprocessRgba8ForLocalSegmentation(working.rgba, working.width, working.height);
      const logits = await runModel('people', input);
      const binding = { source: working, document: working, documentId: 'command-line', revision: 0, generation: 0, sourceDigest: await sha256Bytes(working.rgba), width: working.width, height: working.height };
      try {
        const candidate = await createLocalSegmentationSelectionCandidate({ binding, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits, rgba: working.rgba });
        return readLocalSegmentationSelectionCandidateAlpha8(candidate);
      } catch (error) {
        // An empty person mask is the ordinary answer for a product photograph, not a failure.
        if (error instanceof Error && /is empty/.test(error.message)) return null;
        throw error;
      }
    }),
    close: () => { own?.close(); },
  };
}
