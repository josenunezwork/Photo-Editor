import { useEffect, useMemo, useRef, useState } from 'react';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { jpegPlanNeedsOrigin } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerProtocol';
import { BeforePill, COMPARE_PILL_CLASS } from '@/ui/primitives/beforeCompare';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import {
  containsRect, cropPixels, loupeCropIsRefused, LOUPE_FILTERS, loupeKernelInput, loupeRegion, loupeResult, LOUPE_WIDTH,
  planLoupe, type PixelRect, type PixelSize,
} from './filterDialogLoupePlan';
import { paintPreviewPixels } from './filterDialogPreviewParams';

const VALUES_DEBOUNCE_MS = 80;
/** How long the shown pixels may lag before the loupe says it is working. */
const BUSY_NOTICE_DELAY_MS = 400;
const UNAVAILABLE_NOTICE = 'Can’t show this area at 100%. Applying the filter still works.';

export type ReadLayerPixels = NonNullable<CanvasActions['readActiveLayerPixels']>;

interface LoupeJob { readonly region: PixelRect; readonly values: EditorCommandParameters }
interface LoupeFrame {
  readonly region: PixelRect;
  readonly original: Uint8ClampedArray;
  /** Null until the filter has run once; then the original is what shows. */
  readonly filtered: Uint8ClampedArray | null;
}

interface LoupeSessionPorts {
  readonly coverage: () => WholeLayerFilterCoverage;
  readonly createWorkerHost: () => Promise<WholeLayerFilterWorkerHost>;
  readonly method: string;
  readonly onFailed: (job: LoupeJob) => void;
  readonly onFrame: (frame: LoupeFrame, done: LoupeJob | null) => void;
  readonly photo: PixelSize;
  readonly read: ReadLayerPixels;
}

/**
 * Runs one job at a time and always the newest next, on its own worker so that the small preview's cancels never stop
 * it. A job already running is left to finish: it is short, and stopping it would throw the loaded kernel away.
 */
function startLoupeSession(ports: LoupeSessionPorts) {
  const { method, photo } = ports;
  let disposed = false;
  let running = false;
  let wanted: LoupeJob | null = null;
  let host: WholeLayerFilterWorkerHost | null = null;
  let measuredDenoise: { readonly noise: string; readonly jpegRepair: string } | null = null;
  let coverage: WholeLayerFilterCoverage | null = null;
  let filteredOnce = false;
  let cache: { rect: PixelRect; pixels: Uint8ClampedArray } | null = null;

  const bytes = (data: Uint8Array) => new Uint8ClampedArray(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
  const readRect = async (rect: PixelRect) => {
    if (cache && containsRect(cache.rect, rect)) return cropPixels(cache.pixels, cache.rect, rect);
    const pixels = await ports.read(rect);
    if (!pixels || pixels.width !== rect.w || pixels.height !== rect.h) return null;
    cache = { rect, pixels: bytes(pixels.data) };
    return cache.pixels;
  };
  const ensureHost = async () => {
    if (host) return host;
    const created = await ports.createWorkerHost();
    if (disposed) created.dispose();
    else host = created;
    return host;
  };
  /** The same measurement Apply makes: the whole photo, once per opened dialog. */
  const ensureNoise = async (worker: WholeLayerFilterWorkerHost) => {
    if (measuredDenoise !== null) return measuredDenoise;
    const pixels = await ports.read(null);
    if (!pixels || disposed) return null;
    const input = {
      height: pixels.height,
      identity: worker.nextIdentity('photo-action-loupe', method, 0),
      // The worker takes the buffer away, so a view into a larger one is copied first.
      pixels: pixels.data.byteLength === pixels.data.buffer.byteLength ? bytes(pixels.data) : new Uint8ClampedArray(pixels.data),
      width: pixels.width,
    };
    if (typeof worker.measurePhotoDenoise === 'function') {
      const result = await worker.measurePhotoDenoise(input);
      if (result) measuredDenoise = { noise: result.noise, jpegRepair: result.jpegRepair };
    } else {
      const measured = await worker.measureNoise(input);
      if (measured !== null) measuredDenoise = { noise: measured, jpegRepair: '' };
    }
    return measuredDenoise;
  };

  /** False when this area cannot be shown. An overtaken job still paints, so a long drag keeps showing something new. */
  const perform = async (job: LoupeJob): Promise<boolean> => {
    let params = resolveWholeLayerFilterParams(method, job.values);
    if (LOUPE_FILTERS[method]?.needsPhotoNoise && measuredDenoise !== null) {
      params = { ...params, noise: measuredDenoise.noise, jpegRepair: measuredDenoise.jpegRepair };
    }
    let plan = planLoupe(method, params, photo, job.region);
    if (!plan) return false;
    let read = await readRect(plan.read);
    if (disposed) return true;
    if (!read) return false;
    const original = cropPixels(read, plan.read, plan.region);
    if (!filteredOnce) ports.onFrame({ filtered: null, original, region: plan.region }, null);
    if (loupeCropIsRefused(method, read)) {
      ports.onFrame({ filtered: null, original, region: plan.region }, null);
      return false;
    }
    const worker = await ensureHost();
    if (!worker) return false;
    if (LOUPE_FILTERS[method]?.needsPhotoNoise && measuredDenoise === null) {
      const measured = await ensureNoise(worker);
      if (disposed) return true;
      if (measured === null) return false;
      params = { ...params, noise: measured.noise, jpegRepair: measured.jpegRepair };
      const nextPlan = planLoupe(method, params, photo, job.region);
      if (!nextPlan) return false;
      if (nextPlan.read.x !== plan.read.x || nextPlan.read.y !== plan.read.y
        || nextPlan.read.w !== plan.read.w || nextPlan.read.h !== plan.read.h) {
        plan = nextPlan;
        const nextRead = await readRect(plan.read);
        if (disposed) return true;
        if (!nextRead) return false;
        read = nextRead;
      }
    }
    const runParams = jpegPlanNeedsOrigin(params.jpegRepair)
      ? { ...params, jpegOriginX: plan.read.x, jpegOriginY: plan.read.y }
      : params;
    const outcome = await worker.run({
      ...loupeKernelInput(plan, read), identity: worker.nextIdentity('photo-action-loupe', method, 0), method, params: runParams,
    });
    if (disposed) return true;
    if (outcome.kind !== 'ok') return false;
    coverage ??= ports.coverage();
    filteredOnce = true;
    ports.onFrame({ filtered: loupeResult(plan, read, outcome.data, coverage), original, region: plan.region }, job);
    return true;
  };

  const pump = async () => {
    if (running) return;
    running = true;
    while (!disposed && wanted) {
      const job = wanted;
      const shown = await perform(job).catch(() => false);
      if (disposed) break;
      if (wanted !== job) continue;
      wanted = null;
      if (!shown) ports.onFailed(job);
    }
    running = false;
  };

  return {
    dispose: () => {
      disposed = true;
      host?.dispose();
      host = null;
      cache = null;
    },
    show: (job: LoupeJob) => { wanted = job; void pump(); },
  };
}

/** A small window on the photo at 100%: its own pixels, filtered at the real settings, exactly as Apply writes them. */
export function FilterLoupe({ before, center, coverage, createWorkerHost, height, label, method, photo, read, values }: {
  readonly before: boolean;
  readonly center: { readonly x: number; readonly y: number };
  /** The selection's coverage of the full-size layer; asked for once, with the first result. */
  readonly coverage: () => WholeLayerFilterCoverage;
  readonly createWorkerHost: () => Promise<WholeLayerFilterWorkerHost>;
  readonly height: number;
  readonly label: string;
  readonly method: string;
  readonly photo: PixelSize;
  readonly read: ReadLayerPixels;
  readonly values: EditorCommandParameters;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<ReturnType<typeof startLoupeSession> | null>(null);
  const ports = useRef({ coverage, createWorkerHost, read });
  ports.current = { coverage, createWorkerHost, read };
  const [frame, setFrame] = useState<LoupeFrame | null>(null);
  const [done, setDone] = useState<LoupeJob | null>(null);
  const [failed, setFailed] = useState<LoupeJob | null>(null);
  const { x, y } = center;
  const region = useMemo(() => loupeRegion({ x, y }, photo, height), [height, photo, x, y]);

  useEffect(() => {
    const session = startLoupeSession({
      coverage: () => ports.current.coverage(),
      createWorkerHost: () => ports.current.createWorkerHost(),
      method,
      onFailed: setFailed,
      onFrame: (next, job) => {
        setFrame(next);
        if (job) { setDone(job); setFailed(null); }
      },
      photo,
      read: (rect) => ports.current.read(rect),
    });
    sessionRef.current = session;
    setFrame(null);
    setDone(null);
    setFailed(null);
    return () => { session.dispose(); if (sessionRef.current === session) sessionRef.current = null; };
  }, [method, photo]);

  // A move shows at once; settings wait for a short pause in the drag.
  const lastValues = useRef<EditorCommandParameters | null>(null);
  useEffect(() => {
    const delay = lastValues.current === null || lastValues.current === values ? 0 : VALUES_DEBOUNCE_MS;
    const start = () => { lastValues.current = values; sessionRef.current?.show({ region, values }); };
    if (delay === 0) { start(); return; }
    const timer = window.setTimeout(start, delay);
    return () => window.clearTimeout(timer);
  }, [method, photo, region, values]);

  useEffect(() => {
    if (!frame) return;
    paintPreviewPixels(canvasRef.current, frame.region.w, frame.region.h, before ? frame.original : frame.filtered ?? frame.original);
  }, [before, frame]);

  const isCurrent = (job: LoupeJob | null) => job !== null && job.region === region && job.values === values;
  const unavailable = isCurrent(failed);
  const behind = !unavailable && !isCurrent(done);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!behind) return;
    const timer = window.setTimeout(() => setSlow(true), BUSY_NOTICE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [behind, done]);

  return (
    <div
      aria-busy={behind || undefined}
      className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-floating bg-inset ring-1 ring-inset ring-hairline"
      data-photo-action-loupe="true"
      data-photo-action-loupe-shows={!frame ? 'nothing' : before || !frame.filtered ? 'original' : 'filtered'}
      style={{ height, width: LOUPE_WIDTH }}
    >
      <canvas
        aria-label={`${label} at 100%`}
        // One photo pixel per CSS pixel: never let layout scale it.
        className={`checkerboard block max-w-none shrink-0 [image-rendering:pixelated] ${frame ? '' : 'invisible'}`}
        height={region.h}
        ref={canvasRef}
        role="img"
        width={region.w}
      />
      {frame || unavailable ? null : <SkeletonSheen />}
      {before && !unavailable ? <BeforePill className="left-2 top-2" /> : null}
      <span aria-hidden="true" className={`${COMPARE_PILL_CLASS} bottom-2 left-2 tabular-nums`}>100%</span>
      {behind && slow ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-2 right-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--bg-elevated)_88%,transparent)] shadow-sm ring-1 ring-inset ring-hairline"
          data-photo-action-loupe-busy="true"
        >
          <BusyMark size={12} />
        </span>
      ) : null}
      {unavailable ? (
        <p
          className="absolute inset-x-2 top-2 rounded bg-[color-mix(in_srgb,var(--bg-elevated)_92%,transparent)] px-2.5 py-1.5 text-[11px] leading-4 text-primary shadow-sm ring-1 ring-inset ring-hairline"
          role="status"
        >
          {UNAVAILABLE_NOTICE}
        </p>
      ) : null}
    </div>
  );
}
