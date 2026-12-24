import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { rebindGeneralImageKeep, sameGeneralImageCapture, type GeneralImageKeepRequest } from '@/lib/automation/generalImage/keepAgain';
import type {
  GeneralImageCanvasPort,
  GeneralImageCapture,
  GeneralImageCaptureOptions,
  GeneralImageDeferredResource,
  GeneralImagePublication,
  GeneralImageSourceBinding,
  GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';

type SourceTarget = Readonly<Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>>;
type WithSource = <T>(action: (canvas: GeneralImageCanvasPort, target: SourceTarget, isActive: () => boolean) => Promise<T>) => Promise<T | null>;

export interface AskSetEngineCanvas extends GeneralImageCanvasPort {
  /** Whether the last Keep this canvas published can be published again after its Undo. */
  readonly canPublishAgain: () => boolean;
  /**
   * Publishes the last kept result again, from the pixels already received, as one new History command. Refused as
   * `stale` unless the photo is byte for byte the one the result was made from. No worker is reached.
   */
  readonly publishAgain: (signal: AbortSignal) => Promise<GeneralImagePublication>;
}

/**
 * One photo's worker in a set: a model or image call goes out only while the photo is still the one the run was started
 * on, and never on an allowance the set has moved on from (`allowanceClosed`).
 */
export function askSetEngineWorker<Worker extends GeneralImageWorkerPort>(worker: Worker, sourceCurrent: () => Promise<boolean>,
  allowanceClosed: () => boolean = () => false): Worker {
  const requireCurrent = async (signal: AbortSignal) => {
    if (!await sourceCurrent() || signal.aborted) throw new DOMException('Source changed.', 'AbortError');
    if (allowanceClosed()) throw new GeneralImageModelTurnError('model-allowance-unconfirmed');
  };
  return {
    ...worker,
    async propose(...args: Parameters<GeneralImageWorkerPort['propose']>) {
      await requireCurrent(args[1]);
      return await worker.propose(...args);
    },
    // Every argument is passed on: the last one asks the engine to refuse a repeated second try.
    async imageEdit(...args: Parameters<GeneralImageWorkerPort['imageEdit']>) {
      await requireCurrent(args[1]);
      return await worker.imageEdit(...args);
    },
  };
}

export function createAskSetEngineCanvas(input: {
  readonly captured: GeneralImageCapture;
  readonly captureOptions: GeneralImageCaptureOptions;
  readonly previewSignal: AbortSignal;
  readonly withPreviewSource: WithSource;
  readonly withKeepTarget: WithSource;
  readonly sourceCurrent: () => Promise<boolean>;
}): AskSetEngineCanvas {
  const { captured, captureOptions, previewSignal, withPreviewSource, withKeepTarget, sourceCurrent } = input;
  const regions = new Map<string, GeneralImageDeferredResource>();
  const stages = new Map<string, GeneralImageDeferredResource>();
  /** The last Keep that landed, as the task asked for it; Keep again publishes it anew once its Undo put the photo back. */
  let kept: GeneralImageKeepRequest | null = null;

  const withCapture = async <T,>(
    visit: WithSource,
    signal: AbortSignal,
    work: (canvas: GeneralImageCanvasPort, current: GeneralImageCapture, isActive: () => boolean) => Promise<T>,
  ): Promise<T | null> => {
    if (signal.aborted || !await sourceCurrent()) return null;
    return visit(async (canvas, target, isActive) => {
      if (signal.aborted || !isActive()) return null;
      const current = await canvas.capture(signal, captureOptions);
      if (!current || signal.aborted || !await sourceCurrent() || !isActive()
        || current.binding.documentId !== target.documentId || current.binding.revision !== target.revision
        || !sameGeneralImageCapture(current, captured)) return null;
      return work(canvas, current, isActive);
    });
  };

  const restoreRegion = (key: string, current: GeneralImageCapture, signal: AbortSignal) =>
    key === captured.canonicalRegionKey
      ? Promise.resolve(current.canonicalRegionKey ?? null)
      : regions.get(key)?.(current.binding, signal) ?? Promise.resolve(null);

  type StageRequest = { readonly binding: GeneralImageSourceBinding; readonly canonicalRegionKey?: string | null; readonly signal: AbortSignal };
  type StageResult = { readonly stagedId: string; readonly canonicalRegionKey?: string | null } | { readonly kind: 'refused' };
  const stage = <T extends StageRequest, R extends StageResult>(request: T, render: (canvas: GeneralImageCanvasPort, input: T) => Promise<R | null>) => {
    if (request.binding !== captured.binding) return Promise.resolve(null);
    return withCapture(withPreviewSource, request.signal, async (canvas, current, isActive) => {
      const canonicalRegionKey = request.canonicalRegionKey
        ? await restoreRegion(request.canonicalRegionKey, current, request.signal) : null;
      if ((request.canonicalRegionKey && !canonicalRegionKey) || !isActive() || request.signal.aborted) return null;
      const draft = await render(canvas, { ...request, binding: current.binding, canonicalRegionKey });
      if (!draft || 'kind' in draft) return draft;
      let parked = false;
      try {
        if (!isActive() || request.signal.aborted) return null;
        const key = draft.canonicalRegionKey;
        const region = key ? await canvas.deferCanonicalRegion?.(current.binding, key) : null;
        if ((key && !region) || !isActive() || request.signal.aborted) return null;
        const restore = await canvas.deferComposition?.(draft.stagedId, request.signal);
        if (!restore) return null;
        parked = true;
        if (!isActive() || request.signal.aborted) return null;
        if (key && region) regions.set(key, region);
        stages.set(draft.stagedId, restore);
        return draft;
      } finally {
        if (!parked) await canvas.releaseComposition?.(draft.stagedId);
      }
    });
  };

  const canvas: AskSetEngineCanvas = {
    capture: async () => null,
    readOperationCrop: (binding, crop, signal) => binding !== captured.binding ? Promise.resolve(null)
      : withCapture(withPreviewSource, signal, async (canvas, current, isActive) => {
        const pixels = await canvas.readOperationCrop?.(current.binding, crop, signal);
        return isActive() && !signal.aborted ? pixels ?? null : null;
      }),
    registerCanonicalRegion: async request => {
      if (request.binding !== captured.binding) return null;
      return withCapture(withPreviewSource, previewSignal, async (canvas, current, isActive) => {
        const baseRegionKey = request.baseRegionKey ? await restoreRegion(request.baseRegionKey, current, previewSignal) : null;
        const isCurrent = () => isActive() && !previewSignal.aborted && request.isCurrent?.() !== false;
        if ((request.baseRegionKey && !baseRegionKey) || !isCurrent()) return null;
        const key = await canvas.registerCanonicalRegion?.({
          ...request, binding: current.binding, baseRegionKey,
          workingCoordinates: request.workingCoordinates ?? Boolean(current.scaledPhoto || current.areaEdit), isCurrent,
        });
        if (!key || !isCurrent()) return null;
        const restore = await canvas.deferCanonicalRegion?.(current.binding, key);
        if (!restore || !isCurrent()) return null;
        regions.set(key, restore);
        return key;
      });
    },
    stageComposition: request => stage(request, (canvas, input) => canvas.stageComposition?.(input) ?? Promise.resolve(null)),
    stageNativeAdjustmentStep: request => stage(request, (canvas, input) => canvas.stageNativeAdjustmentStep?.(input) ?? Promise.resolve(null)),
    releaseComposition: async stagedId => { stages.delete(stagedId); },
    publishComposition: async ({ stagedId, signal }) => {
      const restore = stages.get(stagedId);
      if (!restore) return { status: 'stale' };
      try {
        const result = await withCapture(withKeepTarget, signal, async (canvas, current, isActive) => {
          const liveStage = await restore(current.binding, signal);
          if (!liveStage) return { status: 'stale' as const };
          try {
            if (!await sourceCurrent() || !isActive() || signal.aborted || stages.get(stagedId) !== restore) return { status: 'stale' as const };
            const publication = await canvas.publishComposition?.({ stagedId: liveStage, signal }) ?? { status: 'unavailable' as const };
            if (publication.status === 'published' || publication.status === 'uncertain') {
              stages.delete(stagedId);
              // The newest Keep is this layered one, which cannot be repeated: an older result must not stand in for it.
              kept = null;
            }
            return publication;
          } finally {
            await canvas.releaseComposition?.(liveStage);
          }
        });
        return result ?? { status: 'stale' };
      } catch {
        return { status: 'failed' };
      }
    },
    publish: async request => {
      if (request.binding !== captured.binding) return { status: 'stale' };
      try {
        const result = await withCapture(withKeepTarget, request.signal, async (canvas, current, isActive) => {
          const canonicalRegionKey = request.canonicalRegionKey
            ? await restoreRegion(request.canonicalRegionKey, current, request.signal) : null;
          if ((request.canonicalRegionKey && !canonicalRegionKey) || !await sourceCurrent() || !isActive() || request.signal.aborted) {
            return { status: 'stale' as const };
          }
          const live = rebindGeneralImageKeep(request, captured, current, canonicalRegionKey);
          if (!live) return { status: 'invalid' as const };
          const publication = await canvas.publish(live);
          if (publication.status === 'published') kept = request;
          else if (publication.status === 'uncertain') kept = null;
          return publication;
        });
        return result ?? { status: 'stale' };
      } catch {
        return { status: 'failed' };
      }
    },
    canPublishAgain: () => kept !== null,
    publishAgain: signal => kept ? canvas.publish({ ...kept, signal }) : Promise.resolve({ status: 'stale' as const }),
  };
  return canvas;
}
