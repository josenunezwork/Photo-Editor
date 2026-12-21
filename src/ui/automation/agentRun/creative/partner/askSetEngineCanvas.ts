import { issueGeneralImageFrameKeep, verifyGeneralImageFrameKeep } from '@/lib/automation/generalImage/framing';
import { issueGeneralImageUpscaleKeep, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import type {
  GeneralImageCanvasPort,
  GeneralImageCapture,
  GeneralImageCaptureOptions,
  GeneralImageDeferredResource,
  GeneralImagePixels,
  GeneralImageSourceBinding,
} from '@/lib/automation/generalImage/types';

type SourceTarget = Readonly<Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>>;
type WithSource = <T>(action: (canvas: GeneralImageCanvasPort, target: SourceTarget, isActive: () => boolean) => Promise<T>) => Promise<T | null>;

function samePixels(a: GeneralImagePixels | undefined, b: GeneralImagePixels | undefined): boolean {
  return a === b || Boolean(a && b && a.width === b.width && a.height === b.height && a.rgbaBase64 === b.rgbaBase64);
}

export function createAskSetEngineCanvas(input: {
  readonly captured: GeneralImageCapture;
  readonly captureOptions: GeneralImageCaptureOptions;
  readonly previewSignal: AbortSignal;
  readonly withPreviewSource: WithSource;
  readonly withKeepTarget: WithSource;
  readonly sourceCurrent: () => Promise<boolean>;
}): GeneralImageCanvasPort {
  const { captured, captureOptions, previewSignal, withPreviewSource, withKeepTarget, sourceCurrent } = input;
  const regions = new Map<string, GeneralImageDeferredResource>();
  const stages = new Map<string, GeneralImageDeferredResource>();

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
        || !samePixels(current.asset, captured.asset) || !samePixels(current.selectionMask, captured.selectionMask)
        || current.canonicalRegion?.sha256 !== captured.canonicalRegion?.sha256
        || current.areaOrigin !== captured.areaOrigin
        || Boolean(current.canonicalRegionKey) !== Boolean(captured.canonicalRegionKey)) return null;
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

  return {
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
            if (publication.status === 'published' || publication.status === 'uncertain') stages.delete(stagedId);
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
          // Both Keep receipts are bound to the capture the draft was made from, and the host checks them against the
          // binding it is handed. A closed project photo reopens as a new document, so its fresh capture has a new
          // binding: forwarding a receipt unchanged makes the host refuse every framed or upscaled Keep as invalid.
          // Each is checked against the presented capture first, then reissued for the byte-identical fresh one.
          const receipt = request.upscaleKeep;
          if (receipt && !verifyGeneralImageUpscaleKeep(receipt, captured.binding, captured.asset, request.pixels)) return { status: 'invalid' as const };
          const frame = request.frameKeep;
          if (frame && !verifyGeneralImageFrameKeep(frame, captured.binding, captured.asset, request.pixels)) return { status: 'invalid' as const };
          // The frame receipt's generative scope names its region by the Run's key, and the host applies the scope
          // only to the key it is handed. Keep restores the region under a new key, so the scope moves with it; a
          // scope naming any other region is dropped, never moved, and the host then measures the region itself.
          const rebindFrame = (keep: NonNullable<typeof frame>) => {
            const { generativeRegionScope: scope, ...unscoped } = keep;
            return issueGeneralImageFrameKeep({
              ...unscoped, binding: current.binding, source: current.asset,
              ...(scope && canonicalRegionKey && scope.canonicalRegionKey === request.canonicalRegionKey
                ? { generativeRegionScope: Object.freeze({ canonicalRegionKey, requiresWholePhotoGrant: scope.requiresWholePhotoGrant }) } : {}),
            });
          };
          return canvas.publish({
            ...request,
            binding: current.binding,
            ...(request.canonicalRegionKey !== undefined ? { canonicalRegionKey } : {}),
            ...(receipt ? { upscaleKeep: issueGeneralImageUpscaleKeep(current.binding, current.asset, request.pixels) } : {}),
            ...(frame ? { frameKeep: rebindFrame(frame) } : {}),
          });
        });
        return result ?? { status: 'stale' };
      } catch {
        return { status: 'failed' };
      }
    },
  };
}
