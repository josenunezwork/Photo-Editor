import { useEffect, useId, useRef, useState } from 'react';

import { DEFAULT_EXPOSURE_FUSION_STRENGTH } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { MultiLayerMergeWorkerHost } from '@/ui/canvas/pixelOps/multiLayerMergeWorkerHost';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { Slider } from '@/ui/primitives/Slider';

import { LAYER_PHOTOGRAPHIC_MERGE_REVIEW_COPY as COPY } from './layerPhotographicMergeReviewCopy';

const PREVIEW_MAX_EDGE = 540;

interface PreviewCache {
  readonly aligned: readonly RgbaImage[];
  readonly reference: RgbaImage;
  readonly unmatched: boolean;
  readonly notice: string | null;
}

export interface ExposureFusionPreviewProps {
  readonly memberIds: readonly string[];
  readonly strengthPct: number;
  readonly disabled: boolean;
  /** True while Keep is running so any in-flight preview readback aborts instead of contending on the compositor. */
  readonly paused?: boolean;
  readonly onStrengthChange: (nextPct: number) => void;
  readonly onMatchStatusChange?: (unmatched: boolean) => void;
}

/**
 * Downsampled live preview and Natural-to-Strong slider for Exposure Fusion.
 * Reads GPU-downsampled 540 px frames and aligns them off the main thread once per layer set
 * so moving the slider updates immediately without re-reading pixels or writing History.
 */
export function ExposureFusionPreview({
  memberIds,
  strengthPct,
  disabled,
  paused = false,
  onStrengthChange,
  onMatchStatusChange,
}: ExposureFusionPreviewProps) {
  const sliderId = useId();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cacheRef = useRef<PreviewCache | null>(null);
  const memberIdsRef = useRef(memberIds);
  memberIdsRef.current = memberIds;
  const onMatchStatusChangeRef = useRef(onMatchStatusChange);
  onMatchStatusChangeRef.current = onMatchStatusChange;
  const activeAbortRef = useRef<(() => void) | null>(null);

  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [notice, setNotice] = useState<string | null>(null);
  const [unmatched, setUnmatched] = useState(false);
  const [showOriginal, setShowOriginal] = useState(false);

  const memberKey = memberIds.join('\0');

  useEffect(() => {
    if (paused && !cacheRef.current) {
      activeAbortRef.current?.();
    }
  }, [paused]);

  useEffect(() => {
    cacheRef.current = null;
    setNotice(null);
    setUnmatched(false);
    setShowOriginal(false);
    onMatchStatusChangeRef.current?.(false);

    const ids = memberIdsRef.current;
    const comp = shopReadyPort()?.renderer() ?? null;
    const doc = useEditorStore.getState().document;
    if (!comp || comp.isContextLost() || !doc || ids.length < 2) {
      setStatus('unavailable');
      return undefined;
    }

    let cancelled = false;
    const controller = new AbortController();
    let workerHost: MultiLayerMergeWorkerHost | null = null;
    const abortNow = () => {
      cancelled = true;
      controller.abort();
      workerHost?.dispose();
      workerHost = null;
    };
    activeAbortRef.current = abortNow;
    setStatus('loading');

    void (async () => {
      try {
        const smalls: RgbaImage[] = [];
        const names: string[] = [];
        const hasAsyncSample = typeof comp.captureCompositeSampleAsync === 'function';
        const hasSyncSample = typeof comp.captureCompositeSample === 'function';
        let downsample: typeof import('@/lib/align/exposureBracketAlign').downsampleForExposureAlign | null = null;

        for (let i = 0; i < ids.length; i += 1) {
          if (cancelled) return;
          const layer = findLayerById(doc.layers, ids[i]!);
          if (!layer || layer.type !== 'raster' || !layer.visible) continue;
          names.push(layer.name);
          const isolated: Document = {
            ...doc,
            layers: [{ ...layer, parentId: null, clipToBelow: false }],
            activeLayerId: layer.id,
            selection: null,
            revision: doc.revision + 2_000_503 + i,
          };

          let sample: RgbaImage | null = null;
          if (hasAsyncSample) {
            const readback = await readPixelOnlyDocumentOutput(
              'flatten',
              isolated,
              (t) => comp.captureCompositeSampleAsync(t, PREVIEW_MAX_EDGE, controller.signal, undefined, true),
            );
            if (!readback || cancelled) return;
            sample = {
              width: readback.width,
              height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
            };
          } else if (hasSyncSample) {
            const readback = readPixelOnlyDocumentOutput(
              'flatten',
              isolated,
              (t) => comp.captureCompositeSample(t, PREVIEW_MAX_EDGE, true),
            );
            if (!readback || cancelled) return;
            sample = {
              width: readback.width,
              height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
            };
          } else {
            const readback = readPixelOnlyDocumentOutput('flatten', isolated, (t) => comp.readCompositePixelsSrgb(t));
            if (!readback || cancelled) return;
            if (!downsample) {
              downsample = (await import('@/lib/align/exposureBracketAlign')).downsampleForExposureAlign;
              if (cancelled) return;
            }
            const full: RgbaImage = {
              width: readback.width,
              height: readback.height,
              data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
            };
            sample = downsample(full, PREVIEW_MAX_EDGE);
          }
          smalls.push(sample);
        }

        if (cancelled || smalls.length < 2) {
          if (!cancelled) setStatus('unavailable');
          return;
        }

        let alignedImages: readonly RgbaImage[];
        let referenceIndex: number;
        let alignedNotice: string | null = null;

        const { createMultiLayerMergeWorkerHost } = await import('@/ui/canvas/pixelOps/multiLayerMergeWorkerHost');
        if (cancelled) return;
        const createdHost = await createMultiLayerMergeWorkerHost();
        if (cancelled) {
          createdHost?.dispose();
          return;
        }

        if (createdHost) {
          workerHost = createdHost;
          const identity = createdHost.nextIdentity(doc.id, doc.revision);
          const { width, height } = smalls[0]!;
          const outcome = await createdHost.runExposurePreviewAlign({
            identity,
            width,
            height,
            layerNames: names,
            inputs: smalls.map((s) => s.data),
          }, controller.signal);
          createdHost.dispose();
          if (workerHost === createdHost) workerHost = null;
          if (cancelled || outcome.kind === 'cancelled') return;
          if (outcome.kind !== 'exposure-preview-aligned') {
            setStatus('unavailable');
            return;
          }
          alignedImages = outcome.frames.map((data) => ({ width: outcome.width, height: outcome.height, data }));
          referenceIndex = outcome.referenceIndex;
          alignedNotice = outcome.notice ?? null;
        } else {
          const { alignForPhotographicMerge } = await import('@/lib/align/photoAlign');
          if (cancelled) return;
          const aligned = alignForPhotographicMerge('exposure-fusion', smalls, { layerNames: names });
          if (cancelled) return;
          alignedImages = aligned.images;
          referenceIndex = aligned.referenceIndex;
          alignedNotice = aligned.notice ?? null;
        }

        const isUnmatched = alignedImages.length < 2;
        const reference = alignedImages[referenceIndex] ?? alignedImages[0]!;
        cacheRef.current = { aligned: alignedImages, reference, unmatched: isUnmatched, notice: alignedNotice };
        setUnmatched(isUnmatched);
        setNotice(alignedNotice);
        onMatchStatusChangeRef.current?.(isUnmatched);
        setStatus('ready');
      } catch {
        if (!cancelled) setStatus('unavailable');
      } finally {
        if (activeAbortRef.current === abortNow) activeAbortRef.current = null;
        workerHost?.dispose();
        workerHost = null;
      }
    })();

    return () => {
      abortNow();
      if (activeAbortRef.current === abortNow) activeAbortRef.current = null;
    };
  }, [memberKey]);

  useEffect(() => {
    if (status !== 'ready') return undefined;
    const cache = cacheRef.current;
    const canvas = canvasRef.current;
    if (!cache || !canvas) return undefined;

    let cancelled = false;
    void (async () => {
      const target = showOriginal || cache.unmatched || cache.aligned.length < 2
        ? cache.reference
        : (await import('@/lib/pixelOps/exposureFusion')).fuseExposures(cache.aligned, {
          strength: strengthPct / 100,
        });
      if (cancelled) return;
      if (canvas.width !== target.width) canvas.width = target.width;
      if (canvas.height !== target.height) canvas.height = target.height;
      const ctx = canvas.getContext('2d');
      if (!ctx || typeof ImageData === 'undefined') return;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(target.data), target.width, target.height), 0, 0);
    })();

    return () => { cancelled = true; };
  }, [showOriginal, status, strengthPct]);

  const sliderDisabled = disabled || unmatched;
  const pctText = `${strengthPct}%`;

  return (
    <section aria-label={COPY.exposurePreviewHeading} className="space-y-2 rounded-floating border border-hairline bg-control-fill p-2.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[186px_minmax(0,1fr)] sm:items-center [@media(max-height:779px)]:sm:grid-cols-[156px_minmax(0,1fr)]">
        <div className="relative flex h-[124px] w-full items-center justify-center overflow-hidden rounded bg-canvas [@media(max-height:779px)]:h-[104px]">
          {status === 'unavailable' ? (
            <p className="px-3 text-center text-[12px] leading-5 text-secondary" data-exposure-fusion-preview-unavailable="true">
              {COPY.exposurePreviewUnavailable}
            </p>
          ) : (
            <>
              <canvas
                aria-label={showOriginal || unmatched ? COPY.exposureOriginalAlt : COPY.exposureResultAlt}
                className="max-h-full max-w-full object-contain"
                data-exposure-fusion-preview-canvas="true"
                ref={canvasRef}
              />
              {status === 'loading' ? (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-canvas text-[12px] text-secondary">
                  <BusyMark size={14} />
                  <span>{COPY.exposurePreviewLoading}</span>
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="flex flex-col justify-center gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-primary" id={sliderId + '-heading'}>{COPY.exposureStrengthLabel}</span>
            {status === 'ready' && !unmatched ? (
              <button
                aria-pressed={showOriginal}
                className={
                  'focus-ring mo-press rounded border px-2 py-0.5 text-[11px] font-medium transition-colors duration-150 ease-pro '
                  + (showOriginal
                    ? 'border-strong bg-button-fill text-primary'
                    : 'border-hairline bg-elevated text-secondary hover:bg-button-fill hover:text-primary')
                }
                disabled={disabled}
                onClick={() => setShowOriginal((v) => !v)}
                type="button"
              >
                {showOriginal ? COPY.exposureShowingOriginal : COPY.exposureCompareOriginal}
              </button>
            ) : null}
          </div>

          <div className="space-y-1">
            <Slider
              ariaLabel={COPY.exposureStrengthLabel}
              defaultValue={Math.round(DEFAULT_EXPOSURE_FUSION_STRENGTH * 100)}
              disabled={sliderDisabled}
              label={COPY.exposureStrengthLabel}
              max={100}
              min={0}
              onChange={onStrengthChange}
              step={1}
              value={strengthPct}
              valueText={pctText}
            />
            <div className="grid grid-cols-3 items-center text-[11px] text-muted">
              <span>{COPY.exposureNatural}</span>
              <span className="text-center tabular-nums text-secondary">{pctText}</span>
              <span className="text-right">{COPY.exposureStrong}</span>
            </div>
          </div>
        </div>
      </div>

      {notice ? (
        <p className="rounded bg-warn-surface px-2.5 py-1.5 text-[12px] leading-4 text-primary" data-exposure-fusion-preview-notice="true" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
