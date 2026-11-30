// The on-device object model for command-line method runs: the same pinned LiteRT file the browser uses, cached once
// under ~/.cache/gimpshop/models/ and checked against its SHA-256 on every load, run on the same LiteRT WASM runtime.
// The only network request is the first download of the model itself, which carries no photograph and no account.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalObjectModelPorts } from '@/lib/segmentation/localObjectSubject';
import { LOCAL_SEGMENTATION_MODEL, createLocalSegmentationSelectionCandidate, preprocessRgba8ForLocalSegmentation, readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { SALIENT_OBJECT_MODEL, preprocessForSalientObject, salientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import { loadLiteRtInNode, type LiteRtNodeCompiledModel, type LiteRtNodeModule } from './liteRtNode';

export class LocalObjectModelCorruptError extends Error {
  constructor(message = 'The local object segmentation model failed its integrity check.') { super(message); this.name = 'LocalObjectModelCorruptError'; }
}

/** `GIMPSHOP_MODEL_CACHE` moves the cache; otherwise it sits beside other per-user caches. */
export function localModelCacheDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return env.GIMPSHOP_MODEL_CACHE ? resolve(env.GIMPSHOP_MODEL_CACHE) : join(homedir(), '.cache', 'gimpshop', 'models');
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

/**
 * Object and person models for one command-line run. Both load on first use, so a batch whose photos all pass the
 * classical routes never downloads or compiles anything. Calls run one at a time on the shared runtime.
 */
export function openLocalObjectModel(options: EnsureModelOptions = {}): LocalObjectModelPorts & { close(): void } {
  let state: Promise<{ module: LiteRtNodeModule; object: LiteRtNodeCompiledModel; person: LiteRtNodeCompiledModel }> | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const ready = () => (state ??= (async () => {
    const module = await loadLiteRtInNode();
    const [objectBytes, personBytes] = await Promise.all([ensureSalientObjectModel(options), readPersonModel()]);
    const object = await module.loadAndCompile(objectBytes, { accelerator: 'wasm' });
    const person = await module.loadAndCompile(personBytes, { accelerator: 'wasm' });
    return { module, object, person };
  })().catch((error: unknown) => { state = null; throw error; }));
  const serial = <T>(work: () => Promise<T>): Promise<T> => { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; };
  return {
    segmentObject: source => serial(async () => {
      const { module, object } = await ready();
      const size = SALIENT_OBJECT_MODEL.size;
      return salientObjectProbability(await runOnce(module, object, preprocessForSalientObject(source.rgba, source.width, source.height), [1, 3, size, size]));
    }),
    segmentPeople: working => serial(async () => {
      const { module, person } = await ready();
      return segmentLocalPeople(module, person, working);
    }),
    close: () => {
      const pending = state; state = null;
      void pending?.then(({ object, person }) => { object.delete(); person.delete(); }, () => undefined);
    },
  };
}

async function segmentLocalPeople(module: LiteRtNodeModule, person: LiteRtNodeCompiledModel, working: Parameters<LocalObjectModelPorts['segmentPeople']>[0]) {
  const { input, preprocess } = preprocessRgba8ForLocalSegmentation(working.rgba, working.width, working.height);
  const logits = await runOnce(module, person, input, [1, 256, 256, 3]);
  const binding = { source: working, document: working, documentId: 'command-line', revision: 0, generation: 0, sourceDigest: await sha256Bytes(working.rgba), width: working.width, height: working.height };
  try {
    const candidate = await createLocalSegmentationSelectionCandidate({ binding, kind: 'subject', threshold: 0.55, backend: 'wasm', preprocess, logits, rgba: working.rgba });
    return readLocalSegmentationSelectionCandidateAlpha8(candidate);
  } catch (error) {
    // An empty person mask is the ordinary answer for a product photograph, not a failure.
    if (error instanceof Error && error.message === 'The local segmentation selection candidate is empty.') return null;
    throw error;
  }
}

/** Run only the bundled person model for a local method. Opening it never loads the optional object model. */
export function openLocalPersonModel() {
  let state: Promise<{ module: LiteRtNodeModule; person: LiteRtNodeCompiledModel }> | undefined;
  return {
    async segmentPeople(working: Parameters<LocalObjectModelPorts['segmentPeople']>[0]) {
      const { module, person } = await (state ??= (async () => {
        const [runtime, bytes] = await Promise.all([loadLiteRtInNode(), readPersonModel()]);
        return { module: runtime, person: await runtime.loadAndCompile(bytes, { accelerator: 'wasm' }) };
      })());
      return segmentLocalPeople(module, person, working);
    },
    async close() {
      const active = await state?.catch(() => undefined);
      active?.person.delete();
      state = undefined;
    },
  };
}
