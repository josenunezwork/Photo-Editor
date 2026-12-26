import { useCallback, useEffect, useRef, useState } from 'react';

import { downloadBlob } from '@/lib/export/exportFormats';
import type { FocalPoint, MovingPictureDimensions } from '@/lib/movingPicture/movingPicturePlan';
import { pickAvcConfig } from '@/lib/movingPicture/mp4Support';

import type { CancelWorkFn } from './MotionExportDialogFrame';
import type { MotionPlaybackBarHandle } from './MotionPlaybackBar';

const MEASURE_DEBOUNCE_MS = 250;
/** Cap cached measured blobs per dialog visit so flipping choices stays instant without holding unbounded RAM. */
const MAX_MEASURED_CACHE_BYTES = 24 * 1024 * 1024;
const PROGRESS_DELAY_MS = 1000;
const PLAYBACK_UI_STEP_MS = 80;
const PREVIEW_STAGE_MAX_EDGE = 760;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function hasFocusMoved(a: FocalPoint, b: FocalPoint): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) > 0.015;
}

export function computePreviewStageDisplay(
  outputDims: MovingPictureDimensions,
  stageWidth: number,
  stageHeight: number,
  stagePad: number,
): { readonly cssW: number; readonly cssH: number; readonly pixelW: number; readonly pixelH: number } {
  const availW = stageWidth - stagePad * 2;
  const availH = stageHeight - stagePad * 2;
  const scale = Math.min(availW / outputDims.width, availH / outputDims.height);
  const cssW = Math.max(48, Math.round(outputDims.width * scale));
  const cssH = Math.max(48, Math.round(outputDims.height * scale));
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const renderScale = Math.min(1, PREVIEW_STAGE_MAX_EDGE / Math.max(cssW * dpr, cssH * dpr));
  const pixelW = Math.max(2, Math.round(cssW * dpr * renderScale));
  const pixelH = Math.max(2, Math.round(cssH * dpr * renderScale));
  return { cssW, cssH, pixelW, pixelH };
}

/** Probes WebCodecs H.264 MP4 availability at the target dimensions and notifies when unavailable. */
export function useMp4Support(
  mp4TargetDims: MovingPictureDimensions,
  onUnavailable: () => void,
): boolean | null {
  const [mp4Supported, setMp4Supported] = useState<boolean | null>(null);
  const onUnavailableRef = useRef(onUnavailable);
  onUnavailableRef.current = onUnavailable;

  useEffect(() => {
    let active = true;
    void pickAvcConfig(mp4TargetDims.width, mp4TargetDims.height).then((config) => {
      if (!active) return;
      setMp4Supported(config !== null);
      if (!config) onUnavailableRef.current();
    });
    return () => { active = false; };
  }, [mp4TargetDims.height, mp4TargetDims.width]);

  return mp4Supported;
}

/** Drives imperative RAF playback while throttling scrubber UI updates to ~12 Hz. */
export function useMotionPlaybackLoop(params: {
  readonly enabled: boolean;
  readonly playing: boolean;
  readonly durationSec: number;
  readonly phaseRef: { current: number };
  readonly playbackBarRef: { current: MotionPlaybackBarHandle | null };
  readonly drawPreviewAt: (phase: number) => void;
}): void {
  const { drawPreviewAt, durationSec, enabled, phaseRef, playbackBarRef, playing } = params;

  useEffect(() => {
    if (!enabled) return undefined;
    if (!playing) {
      drawPreviewAt(phaseRef.current);
      return undefined;
    }

    let rafId = 0;
    let lastTime = performance.now();
    let lastBarSync = lastTime;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;
      const nextPhase = (phaseRef.current + dt / durationSec) % 1;
      phaseRef.current = nextPhase;
      drawPreviewAt(nextPhase);
      if (now - lastBarSync >= PLAYBACK_UI_STEP_MS) {
        lastBarSync = now;
        playbackBarRef.current?.setPhase(nextPhase);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [drawPreviewAt, durationSec, enabled, phaseRef, playbackBarRef, playing]);
}

export interface SaveJobProgress<F extends string> {
  readonly format: F;
  readonly showProgress: boolean;
  readonly percent: number | null;
}

interface UseMotionExportJobParams<F extends string> {
  readonly settingsKey: string;
  readonly effectiveFormat: F;
  readonly canSave: boolean;
  readonly autoMeasureReady: boolean;
  readonly encode: (
    onProgress: (fraction: number) => void,
    signal: AbortSignal,
    onEstimate: (bytes: number) => void,
  ) => Promise<Blob>;
  readonly fileName: () => string;
  readonly encodeFailedMessage: string;
  readonly savedNotice: (fileName: string) => string;
  readonly showToast?: (message: string, tone: 'success') => void;
  readonly onBeforeSave?: () => void;
  readonly onClose: () => void;
  readonly cancelWorkRef: { current: CancelWorkFn | null };
}

/**
 * Shared deduplicated background auto-measure + Save/Progress/Cancel job controller
 * for Moving Picture and Before and After export dialogs.
 */
export function useMotionExportJob<F extends string>(params: UseMotionExportJobParams<F>) {
  const {
    autoMeasureReady,
    canSave,
    cancelWorkRef,
    effectiveFormat,
    encode,
    encodeFailedMessage,
    fileName,
    onBeforeSave,
    onClose,
    savedNotice,
    settingsKey,
    showToast,
  } = params;

  const [measured, setMeasured] = useState<{ readonly key: string; readonly file: Blob } | null>(null);
  const [liveEstimate, setLiveEstimate] = useState<{ readonly key: string; readonly bytes: number } | null>(null);
  const [suppressedMeasureKey, setSuppressedMeasureKey] = useState<string | null>(null);
  const [saveJob, setSaveJob] = useState<SaveJobProgress<F> | null>(null);
  const [encodeError, setEncodeError] = useState<string | null>(null);

  const saving = saveJob !== null;
  const showProgressRef = useRef(false);
  const savingRef = useRef(false);
  const savingControllerRef = useRef<AbortController | null>(null);
  const measuredCacheRef = useRef<Map<string, Blob>>(new Map());
  const inFlightRef = useRef<{
    readonly key: string;
    readonly controller: AbortController;
    readonly promise: Promise<Blob>;
    readonly progressListeners: Set<(fraction: number) => void>;
    lastFraction: number;
  } | null>(null);

  showProgressRef.current = saveJob?.showProgress ?? false;

  const runEncode = useCallback((
    key: string,
    onProgress?: (fraction: number) => void,
    externalSignal?: AbortSignal,
  ): Promise<Blob> => {
    const existing = inFlightRef.current;
    if (existing && existing.key === key && !existing.controller.signal.aborted) {
      if (onProgress) {
        existing.progressListeners.add(onProgress);
        if (existing.lastFraction > 0) onProgress(existing.lastFraction);
      }
      const onExternalAbort = () => existing.controller.abort();
      externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
      return existing.promise.finally(() => {
        if (onProgress) existing.progressListeners.delete(onProgress);
        externalSignal?.removeEventListener('abort', onExternalAbort);
      });
    }
    if (existing) {
      existing.controller.abort();
      inFlightRef.current = null;
    }

    const controller = new AbortController();
    const progressListeners = new Set<(fraction: number) => void>();
    if (onProgress) progressListeners.add(onProgress);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const entry = {
      key,
      controller,
      progressListeners,
      lastFraction: 0,
      promise: null as unknown as Promise<Blob>,
    };

    const promise = (async () => {
      const file = await encode(
        (fraction) => {
          entry.lastFraction = fraction;
          for (const listener of entry.progressListeners) listener(fraction);
        },
        controller.signal,
        (bytes) => {
          if (!controller.signal.aborted) setLiveEstimate({ key, bytes });
        },
      );
      const cache = measuredCacheRef.current;
      cache.delete(key);
      cache.set(key, file);
      let cachedBytes = 0;
      for (const blob of cache.values()) cachedBytes += blob.size;
      for (const [oldestKey, oldestBlob] of cache) {
        if (cachedBytes <= MAX_MEASURED_CACHE_BYTES || cache.size <= 1) break;
        cache.delete(oldestKey);
        cachedBytes -= oldestBlob.size;
      }
      setMeasured({ key, file });
      return file;
    })().finally(() => {
      externalSignal?.removeEventListener('abort', onExternalAbort);
      if (inFlightRef.current?.controller === controller) {
        inFlightRef.current = null;
      }
    });

    entry.promise = promise;
    inFlightRef.current = entry;
    return promise;
  }, [encode]);

  // The settings key names the document's revision, so an entry never outlives an edit.
  const activeMeasured = measured?.key === settingsKey
    ? measured.file
    : measuredCacheRef.current.get(settingsKey) ?? null;
  const liveEstimateBytes = liveEstimate?.key === settingsKey ? liveEstimate.bytes : null;

  useEffect(() => {
    if (!autoMeasureReady || saving) return undefined;
    if (activeMeasured || suppressedMeasureKey === settingsKey) return undefined;
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active || savingRef.current) return;
      void runEncode(settingsKey).catch(() => undefined);
    }, MEASURE_DEBOUNCE_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (inFlightRef.current && !savingRef.current) {
        inFlightRef.current.controller.abort();
        inFlightRef.current = null;
      }
    };
  }, [activeMeasured, autoMeasureReady, runEncode, saving, settingsKey, suppressedMeasureKey]);

  useEffect(() => () => {
    inFlightRef.current?.controller.abort();
    inFlightRef.current = null;
    savingControllerRef.current?.abort();
    savingControllerRef.current = null;
    cancelWorkRef.current = null;
  }, [cancelWorkRef]);

  const handleSave = useCallback(async () => {
    if (!canSave || savingRef.current) return;
    setEncodeError(null);
    onBeforeSave?.();

    const jobFormat = effectiveFormat;
    const jobKey = settingsKey;

    if (activeMeasured) {
      const outName = fileName();
      downloadBlob(activeMeasured, outName);
      showToast?.(savedNotice(outName), 'success');
      onClose();
      return;
    }

    const controller = new AbortController();
    savingRef.current = true;
    savingControllerRef.current = controller;
    setSaveJob({ format: jobFormat, showProgress: false, percent: null });

    let progressTimer: number | null = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setSaveJob((current) => (current ? { ...current, showProgress: true } : current));
      }
    }, PROGRESS_DELAY_MS);

    const stopSaving = () => {
      if (progressTimer !== null) {
        window.clearTimeout(progressTimer);
        progressTimer = null;
      }
      savingRef.current = false;
      savingControllerRef.current = null;
      cancelWorkRef.current = null;
      setSaveJob(null);
    };

    cancelWorkRef.current = (options) => {
      const hadVisibleProgress = showProgressRef.current;
      controller.abort();
      inFlightRef.current?.controller.abort();
      inFlightRef.current = null;
      setSuppressedMeasureKey(jobKey);
      stopSaving();
      if (options?.close || !hadVisibleProgress) {
        onClose();
      }
    };

    try {
      const file = await runEncode(
        jobKey,
        (fraction) => {
          if (!controller.signal.aborted) {
            const pct = Math.round(fraction * 100);
            setSaveJob((current) => (current ? { ...current, percent: pct } : current));
          }
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const outName = fileName();
      downloadBlob(file, outName);
      showToast?.(savedNotice(outName), 'success');
      stopSaving();
      onClose();
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        stopSaving();
        return;
      }
      setEncodeError(encodeFailedMessage);
      stopSaving();
    }
  }, [
    activeMeasured, canSave, cancelWorkRef, effectiveFormat, encodeFailedMessage, fileName,
    onBeforeSave, onClose, runEncode, savedNotice, settingsKey, showToast,
  ]);

  return {
    activeMeasured,
    encodeError,
    handleSave,
    liveEstimateBytes,
    saveJob,
    saving,
  };
}
