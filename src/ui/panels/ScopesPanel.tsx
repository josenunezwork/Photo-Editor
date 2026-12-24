import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react';

import { clsx } from 'clsx';
import { Activity } from 'lucide-react';

import { histogramFromPixels } from '@/engine/histogram';
import { FIRST_RUN_EMPTY_COPY } from '@/lib/shell/firstRunEmptyCopy';
import {
  chromaInk,
  chromaName,
  chromaSaturation,
  readClipping,
  readScopeColor,
  type Chroma,
  type ClippedShare,
  type ScopeMode,
} from '@/lib/shell/scopes';
import { useEditorStore } from '@/state/editorStore';
import { ToggleGroup, Tooltip, type ToggleGroupItem } from '@/ui/primitives';

import { useCompositeSample } from './compositeSample';
import { DockPanelEmpty } from './DockPanelEmpty';
import {
  CLIPPING_MARK_SHARE,
  paintHistogram,
  paintHistogramClipping,
  paintParade,
  paintVectorscope,
  paintWaveform,
  readScopeInks,
  vectorscopeReach,
} from './scopePainter';

const SAMPLE_MAX_EDGE = 256;

const MODE_ITEMS: ToggleGroupItem[] = [
  { value: 'histogram', label: 'Histogram', tooltip: 'How much of the photo sits at each tone' },
  { value: 'waveform', label: 'Waveform', tooltip: 'Brightness from left to right across the photo' },
  { value: 'parade', label: 'Parade', tooltip: 'Red, green and blue side by side. One that sits higher is a color cast.' },
  { value: 'vectorscope', label: 'Vector', tooltip: 'Hue is the direction, saturation the distance from the center' },
];

const MODE_NAMES: Record<ScopeMode, string> = {
  histogram: 'Histogram of the photo',
  waveform: 'Brightness across the photo, left to right',
  parade: 'Red, green and blue levels, side by side',
  vectorscope: 'Hue and saturation of the photo',
};

const PARADE_CHANNELS = ['Red', 'Green', 'Blue'];

// Folding the panel unmounts it, so the chosen scope is kept here until the page reloads.
let lastScopeMode: ScopeMode = 'histogram';

export function ScopesPanel() {
  const hasDocument = useEditorStore((state) => state.document !== null);

  if (!hasDocument) {
    return <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.scopesPhotoBody} icon={Activity} title={FIRST_RUN_EMPTY_COPY.propertiesPhotoTitle} />;
  }

  return <PhotoScopes />;
}

function PhotoScopes() {
  const sample = useCompositeSample(SAMPLE_MAX_EDGE);
  const [mode, setMode] = useState<ScopeMode>(lastScopeMode);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const reachRef = useRef(1);
  const paintKey = usePaintKey(canvas);
  const measured = useMemo(() => (sample ? {
    clipping: readClipping(sample.source),
    color: readScopeColor(sample.source),
    histogram: histogramFromPixels(Uint8Array.from(sample.source.data), 256),
  } : null), [sample]);
  // A dial that changed its own scale under a moving slider would read as a change in the photo.
  if (measured && (!sample?.live || reachRef.current === 1)) reachRef.current = vectorscopeReach(measured.color.vivid);
  const reach = reachRef.current;

  useLayoutEffect(() => {
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const px = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * px);
    const height = Math.round(canvas.clientHeight * px);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.clearRect(0, 0, width, height);
    if (!sample || !measured || width === 0 || height === 0) return;
    const stage = { context, width, height, px, inks: readScopeInks() };
    if (mode === 'histogram') {
      paintHistogram(stage, measured.histogram);
      paintHistogramClipping(stage, measured.clipping.shadows.any > CLIPPING_MARK_SHARE, measured.clipping.highlights.any > CLIPPING_MARK_SHARE);
    } else if (mode === 'waveform') paintWaveform(stage, sample.source);
    else if (mode === 'parade') paintParade(stage, sample.source);
    else paintVectorscope(stage, sample.source, reach);
  }, [canvas, measured, mode, paintKey, reach, sample]);

  const track = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    setPointer({ x: unit((event.clientX - box.left) / box.width), y: unit((event.clientY - box.top) / box.height) });
  };
  const graph = (
    <div
      className={clsx('relative min-h-0 overflow-hidden', mode === 'vectorscope' ? 'aspect-square h-full rounded-full' : 'min-w-0 flex-1 rounded bg-inset')}
      onPointerLeave={() => setPointer(null)}
      onPointerMove={track}
    >
      <canvas aria-label={MODE_NAMES[mode]} className="absolute inset-0 h-full w-full" ref={setCanvas} role="img" />
      {pointer && measured && mode !== 'vectorscope' ? (
        <span
          aria-hidden="true"
          className={clsx('pointer-events-none absolute bg-graph-guide', mode === 'histogram' ? 'inset-y-0 w-px' : 'inset-x-0 h-px')}
          style={mode === 'histogram' ? { left: percent(pointer.x) } : { top: percent(pointer.y) }}
        />
      ) : null}
    </div>
  );

  return (
    <div className="flex h-full min-h-[168px] flex-col gap-1.5 p-2 pb-1.5">
      <ToggleGroup
        coarse="floor"
        items={MODE_ITEMS}
        label="Scope type"
        onValueChange={(value) => {
          lastScopeMode = value as ScopeMode;
          setPointer(null);
          setMode(lastScopeMode);
        }}
        value={mode}
      />
      {sample === null ? (
        <DockPanelEmpty body={FIRST_RUN_EMPTY_COPY.scopesNothingBody} compact icon={Activity} title={FIRST_RUN_EMPTY_COPY.scopesNothingTitle} />
      ) : mode === 'vectorscope' ? (
        <div className="flex max-h-[240px] min-h-0 flex-1 items-center gap-4" key="dial">
          {graph}
          {measured ? <ColorReadings average={measured.color.average} pointed={pointer ? dialChroma(pointer, reach) : null} vivid={measured.color.vivid} /> : null}
        </div>
      ) : (
        <>
          <div className="flex max-h-[240px] min-h-0 flex-1 gap-1" key="graph">
            {mode === 'histogram' ? null : (
              <div aria-hidden="true" className="numeric flex w-5 shrink-0 flex-col justify-between text-right text-[11px] leading-none text-muted">
                <span>100</span><span>50</span><span>0</span>
              </div>
            )}
            {graph}
          </div>
          <div className="numeric flex h-4 shrink-0 items-center justify-between gap-2 text-[11px] text-secondary">
            {measured ? pointer ? <PointedLevel histogram={measured.histogram} mode={mode} pointer={pointer} /> : (
              <>
                <ClippingReading end="shadows" share={measured.clipping.shadows} />
                <ClippingReading end="highlights" share={measured.clipping.highlights} />
              </>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

function PointedLevel({ histogram, mode, pointer }: {
  histogram: ReturnType<typeof histogramFromPixels>;
  mode: ScopeMode;
  pointer: { x: number; y: number };
}) {
  if (mode === 'histogram') {
    const level = Math.round(pointer.x * 255);
    return <><span>Level {level}</span><span>{shareLabel(histogram.luminance[level]! / Math.max(1, histogram.sampleCount))} of the photo</span></>;
  }
  const name = mode === 'parade' ? PARADE_CHANNELS[Math.min(2, Math.floor(pointer.x * 3))] : 'Brightness';
  return <><span>{name}</span><span>{percent(1 - pointer.y)}</span></>;
}

function ClippingReading({ end, share }: { end: 'shadows' | 'highlights'; share: ClippedShare }) {
  const lost = share.any > CLIPPING_MARK_SHARE;
  const mark = (
    <svg aria-hidden="true" className={clsx('h-2 w-2 shrink-0', lost ? 'text-warn' : 'text-muted')} viewBox="0 0 8 8">
      <path d={end === 'shadows' ? 'M1 1V7H7Z' : 'M1 1H7V7Z'} fill={lost ? 'currentColor' : 'none'} stroke="currentColor" strokeLinejoin="round" />
    </svg>
  );
  const name = end === 'shadows' ? 'Shadows lost' : 'Highlights lost';
  return (
    <Tooltip content={`Red ${shareLabel(share.red)}, green ${shareLabel(share.green)}, blue ${shareLabel(share.blue)}`} side="top">
      <span className="focus-ring flex items-center gap-1.5 rounded" tabIndex={0}>
        {end === 'shadows' ? mark : null}
        <span>{name} <span className={lost ? 'text-primary' : undefined}>{shareLabel(share.any)}</span></span>
        {end === 'highlights' ? mark : null}
      </span>
    </Tooltip>
  );
}

function ColorReadings({ average, pointed, vivid }: { average: Chroma; pointed: Chroma | null; vivid: number }) {
  return (
    <dl className="min-w-0 flex-1 space-y-2 text-[11px]">
      <ColorReading chroma={average} label="Average" />
      <Reading label="Most vivid">{percent(vivid)}</Reading>
      {pointed ? <ColorReading chroma={pointed} label="Pointer" /> : <Reading label="Dashed line">Skin tones</Reading>}
    </dl>
  );
}

function ColorReading({ chroma, label }: { chroma: Chroma; label: string }) {
  return (
    <Reading label={label}>
      <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: `rgb(${chromaInk(chroma, 0.55).join(' ')})` }} />
      {chromaName(chroma)} {percent(unit(chromaSaturation(chroma)))}
    </Reading>
  );
}

function Reading({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="flex h-4 items-center justify-between gap-2">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="numeric flex items-center gap-1.5 whitespace-nowrap text-primary">{children}</dd>
    </div>
  );
}

/** Changes when the graph has a new size or the theme has new inks: a canvas follows neither by itself. */
function usePaintKey(canvas: HTMLCanvasElement | null): number {
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (!canvas) return undefined;
    const repaint = () => setKey((current) => current + 1);
    const theme = new MutationObserver(repaint);
    theme.observe(document.documentElement, { attributeFilter: ['data-theme'] });
    const size = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(repaint);
    size?.observe(canvas);
    return () => {
      theme.disconnect();
      size?.disconnect();
    };
  }, [canvas]);
  return key;
}

function dialChroma({ x, y }: { x: number; y: number }, reach: number): Chroma {
  return { u: (x * 2 - 1) * reach, v: (1 - y * 2) * reach };
}

function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function percent(value: number): string {
  return `${Math.round(value * 100).toString()}%`;
}

/** Small shares are the ones that matter here, so they keep a decimal. */
function shareLabel(share: number): string {
  if (share > 0 && share < 0.001) return '<0.1%';
  return share < 0.0995 ? `${(share * 100).toFixed(share === 0 ? 0 : 1)}%` : percent(share);
}
