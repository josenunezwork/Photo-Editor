import {
  buildColoringPageFromCacheSteps,
  prepareColoringPageSourceSteps,
  type ColoringPageAnalysisCache,
} from './coloringPagePipeline';
import {
  ColoringPageCancelledError,
  type ColoringPageOptions,
  type ColoringPageResult,
  type ColoringPageSubjectGuide,
} from './coloringPageTypes';

export type ColoringPageWorkerRequest =
  | {
    readonly id: number;
    readonly kind: 'prepare';
    readonly rgba: Uint8Array;
    readonly width: number;
    readonly height: number;
    readonly guide: ColoringPageSubjectGuide | null;
  }
  | {
    readonly id: number;
    readonly kind: 'update-guide';
    readonly guide: ColoringPageSubjectGuide | null;
  }
  | {
    readonly id: number;
    readonly kind: 'generate';
    readonly options: ColoringPageOptions;
  }
  | {
    readonly id: number;
    readonly kind: 'cancel';
  };

export type ColoringPageWorkerResponse =
  | { readonly id: number; readonly kind: 'progress'; readonly progress: number }
  | { readonly id: number; readonly kind: 'prepared'; readonly hasSubject: boolean; readonly workWidth: number; readonly workHeight: number }
  | { readonly id: number; readonly kind: 'result'; readonly result: ColoringPageResult }
  | { readonly id: number; readonly kind: 'cancelled' }
  | { readonly id: number; readonly kind: 'error'; readonly message: string };

type WorkRequest = Exclude<ColoringPageWorkerRequest, { readonly kind: 'cancel' }>;
type ControlRequest = Extract<WorkRequest, { readonly kind: 'prepare' | 'update-guide' }>;
type GenerateRequest = Extract<WorkRequest, { readonly kind: 'generate' }>;

let cachedSource: ColoringPageAnalysisCache | null = null;
let cachedRawRgba: Uint8Array | null = null;
let cachedRawWidth = 0;
let cachedRawHeight = 0;

let activeJob: { readonly id: number; readonly kind: WorkRequest['kind']; readonly controller: AbortController } | null = null;
const queuedControls: ControlRequest[] = [];
let queuedGenerate: GenerateRequest | null = null;
let pumping = false;

/** Zero-clamp macrotask yield so incoming `{ kind: 'cancel' }` / newer `generate` messages dequeue between slices. */
const yieldToEventLoop: () => Promise<void> = typeof MessageChannel !== 'undefined'
  ? (() => {
    const channel = new MessageChannel();
    const waiters: Array<() => void> = [];
    channel.port1.onmessage = () => {
      const next = waiters.shift();
      next?.();
    };
    return () => new Promise<void>((resolve) => {
      waiters.push(resolve);
      channel.port2.postMessage(null);
    });
  })()
  : () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

function post(msg: ColoringPageWorkerResponse, transfer: Transferable[] = []): void {
  self.postMessage(msg, { transfer });
}

async function runGenerator<T>(
  gen: Generator<number, T, void>,
  signal: AbortSignal,
  onProgress?: (p: number) => void,
): Promise<T> {
  while (true) {
    if (signal.aborted) throw new ColoringPageCancelledError();
    const step = gen.next();
    if (step.done) return step.value;
    onProgress?.(step.value);
    await yieldToEventLoop();
    if (signal.aborted) throw new ColoringPageCancelledError();
  }
}

async function executeRequest(data: WorkRequest, controller: AbortController): Promise<void> {
  try {
    if (data.kind === 'prepare') {
      cachedRawRgba = data.rgba;
      cachedRawWidth = data.width;
      cachedRawHeight = data.height;
      cachedSource = await runGenerator(
        prepareColoringPageSourceSteps(data.rgba, data.width, data.height, data.guide, controller.signal),
        controller.signal,
      );
      post({
        id: data.id,
        kind: 'prepared',
        hasSubject: cachedSource.hasSubject,
        workWidth: cachedSource.original.width,
        workHeight: cachedSource.original.height,
      });
      return;
    }

    if (data.kind === 'update-guide') {
      if (!cachedRawRgba || cachedRawWidth <= 0 || cachedRawHeight <= 0) {
        post({ id: data.id, kind: 'error', message: 'No photo is prepared in the coloring page worker.' });
        return;
      }
      cachedSource = await runGenerator(
        prepareColoringPageSourceSteps(cachedRawRgba, cachedRawWidth, cachedRawHeight, data.guide, controller.signal),
        controller.signal,
      );
      post({
        id: data.id,
        kind: 'prepared',
        hasSubject: cachedSource.hasSubject,
        workWidth: cachedSource.original.width,
        workHeight: cachedSource.original.height,
      });
      return;
    }

    if (data.kind === 'generate') {
      if (!cachedSource) {
        post({ id: data.id, kind: 'error', message: 'No photo is prepared in the coloring page worker.' });
        return;
      }
      const result = await runGenerator(
        buildColoringPageFromCacheSteps(cachedSource, data.options, { signal: controller.signal }),
        controller.signal,
        (progress) => { post({ id: data.id, kind: 'progress', progress }); },
      );
      const transfer: Transferable[] = [];
      if (result.referenceImage && result.referenceImage.rgba.buffer instanceof ArrayBuffer) {
        transfer.push(result.referenceImage.rgba.buffer);
      }
      post({ id: data.id, kind: 'result', result }, transfer);
    }
  } catch (error) {
    if (error instanceof ColoringPageCancelledError || controller.signal.aborted) {
      post({ id: data.id, kind: 'cancelled' });
    } else {
      post({
        id: data.id,
        kind: 'error',
        message: error instanceof Error ? error.message : 'Could not build the coloring page.',
      });
    }
  }
}

async function pumpQueue(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (queuedControls.length > 0 || queuedGenerate !== null) {
      const next: WorkRequest = queuedControls.length > 0
        ? queuedControls.shift()!
        : (() => {
          const g = queuedGenerate!;
          queuedGenerate = null;
          return g;
        })();

      const controller = new AbortController();
      activeJob = { id: next.id, kind: next.kind, controller };
      await executeRequest(next, controller);
      activeJob = null;
    }
  } finally {
    pumping = false;
    if (queuedControls.length > 0 || queuedGenerate !== null) {
      void pumpQueue();
    }
  }
}

self.onmessage = (event: MessageEvent<ColoringPageWorkerRequest>) => {
  const data = event.data;
  if (data.kind === 'cancel') {
    if (activeJob?.id === data.id) {
      activeJob.controller.abort();
      return;
    }
    if (queuedGenerate?.id === data.id) {
      queuedGenerate = null;
      post({ id: data.id, kind: 'cancelled' });
      return;
    }
    const ctrlIdx = queuedControls.findIndex((item) => item.id === data.id);
    if (ctrlIdx >= 0) {
      queuedControls.splice(ctrlIdx, 1);
      post({ id: data.id, kind: 'cancelled' });
    }
    return;
  }

  if (data.kind === 'generate') {
    // Coalesce rapid slider drags: supersede any older queued or in-flight `generate` immediately.
    if (queuedGenerate) {
      const dropped = queuedGenerate;
      queuedGenerate = null;
      post({ id: dropped.id, kind: 'cancelled' });
    }
    if (activeJob?.kind === 'generate') {
      activeJob.controller.abort();
    }
    queuedGenerate = data;
  } else {
    // New `prepare` or `update-guide` supersedes any in-flight `generate` targeting the old guide/photo.
    if (activeJob?.kind === 'generate') {
      activeJob.controller.abort();
    }
    queuedControls.push(data);
  }

  void pumpQueue();
};
