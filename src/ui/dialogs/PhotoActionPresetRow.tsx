import { useEffect, useRef, useState } from 'react';

import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { useOptionalCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { choiceCard } from '@/ui/primitives/choiceCard';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';

import { cropPixels, mostDetailedPoint } from './photoActionLoupePlan';
import { downsamplePreviewRgba, paintPreviewPixels, scalePhotoActionPreviewParams, type PreviewFrame } from './photoActionPreviewParams';
import { photoActionPresetValues, WHOLE_PICTURE_PRESETS, type PhotoActionPreset } from './photoActionPresets';

/** The reduced photo a detail is cut from. */
const SAMPLE_EDGE = 640;
/** Twice a tile's size on screen, for a 2x display. */
const TILE = { w: 144, h: 104 } as const;

interface TileSource { readonly frame: PreviewFrame; readonly longEdge: number; readonly sourceLongEdge: number }

/** The most telling part of the photo for a detail filter, all of it for one that reads the whole picture. */
function tileSource(method: string, sampled: { pixels: { width: number; height: number; data: Uint8Array }; sourceWidth: number; sourceHeight: number }): TileSource {
  const { pixels } = sampled;
  const sourceLongEdge = Math.max(sampled.sourceWidth, sampled.sourceHeight);
  if (WHOLE_PICTURE_PRESETS.has(method)) {
    const frame = downsamplePreviewRgba(pixels, 256);
    return { frame, longEdge: Math.max(frame.width, frame.height), sourceLongEdge };
  }
  const w = Math.min(TILE.w, pixels.width), h = Math.min(TILE.h, pixels.height);
  const at = mostDetailedPoint(pixels, pixels, null);
  const rect = {
    h, w,
    x: Math.round(Math.max(0, Math.min(pixels.width - w, at.x - w / 2))),
    y: Math.round(Math.max(0, Math.min(pixels.height - h, at.y - h / 2))),
  };
  const bytes = new Uint8ClampedArray(pixels.data.buffer as ArrayBuffer, pixels.data.byteOffset, pixels.data.byteLength);
  return {
    frame: { data: cropPixels(bytes, { h: pixels.height, w: pixels.width, x: 0, y: 0 }, rect), height: h, width: w },
    longEdge: Math.max(pixels.width, pixels.height),
    sourceLongEdge,
  };
}

/** The filter's starting points as small pictures of this photo. Under the pointer one shows on the photo; a click keeps it. */
export function PhotoActionPresetRow({ createWorkerHost, method, onHover, onPick, presets, ready, values }: {
  readonly createWorkerHost: () => Promise<WholeLayerFilterWorkerHost>;
  readonly method: string;
  readonly onHover: (values: EditorCommandParameters | null) => void;
  readonly onPick: (values: EditorCommandParameters) => void;
  readonly presets: readonly PhotoActionPreset[];
  /** The main preview has its first frame, so the pictures no longer hold it up. */
  readonly ready: boolean;
  readonly values: EditorCommandParameters;
}) {
  const sample = useOptionalCanvasActions()?.sampleActiveLayerPixels;
  const sampleRef = useRef(sample);
  sampleRef.current = sample;
  const createRef = useRef(createWorkerHost);
  createRef.current = createWorkerHost;
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const [drawn, setDrawn] = useState(0);

  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let host: WholeLayerFilterWorkerHost | null = null;
    const draw = async () => {
      const sampled = sampleRef.current?.(SAMPLE_EDGE);
      if (!sampled) return;
      const source = tileSource(method, sampled);
      host = await createRef.current();
      for (const [index, preset] of presets.entries()) {
        if (stopped) break;
        const { frame } = source;
        const outcome = await host.run({
          coverage: 'whole', height: frame.height, identity: host.nextIdentity('photo-action-preset', method, 0), method,
          params: scalePhotoActionPreviewParams(method, photoActionPresetValues(method, preset, {}), source.sourceLongEdge, source.longEdge),
          pixels: new Uint8ClampedArray(frame.data), width: frame.width,
        });
        if (stopped) break;
        const shown = outcome.kind === 'ok' ? outcome : frame;
        paintPreviewPixels(canvases.current.get(preset.label) ?? null, shown.width, shown.height, shown.data);
        setDrawn(index + 1);
      }
      host.dispose();
      host = null;
    };
    setDrawn(0);
    void draw().catch(() => undefined);
    return () => { stopped = true; host?.dispose(); };
  }, [method, presets, ready]);

  return (
    <div className="grid grid-cols-4 gap-1.5" onPointerLeave={() => onHover(null)} role="group" aria-label="Presets">
      {presets.map((preset, index) => {
        const own = photoActionPresetValues(method, preset, values);
        const chosen = Object.keys(own).every((name) => own[name] === values[name]);
        return (
          <button
            aria-pressed={chosen}
            className={`${choiceCard(chosen)} min-w-0 rounded p-1 pb-0.5`}
            key={preset.label}
            onClick={() => { onHover(null); onPick(own); }}
            onPointerEnter={(event) => { if (event.pointerType !== 'touch') onHover(own); }}
            type="button"
          >
            <span className="relative block aspect-[18/13] overflow-hidden rounded-[3px] bg-inset">
              <canvas
                aria-hidden="true"
                className={`block h-full w-full object-cover transition-opacity duration-[var(--mo-swap)] ease-pro ${index < drawn ? 'opacity-100' : 'opacity-0'}`}
                ref={(node) => { if (node) canvases.current.set(preset.label, node); else canvases.current.delete(preset.label); }}
              />
              {index < drawn ? null : <SkeletonSheen index={index} />}
            </span>
            <span className={`block truncate pt-1 text-center text-[11px] leading-4 ${chosen ? 'text-primary' : 'text-secondary'}`}>{preset.label}</span>
          </button>
        );
      })}
    </div>
  );
}
