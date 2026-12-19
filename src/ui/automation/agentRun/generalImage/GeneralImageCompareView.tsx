import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { createGeneralImageOverlayPreview, decodeGeneralImagePixels, deriveGeneralImageChangeOverlay, deriveGeneralImageProtectedOverlay, generalImageByteLength } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { Select } from '@/ui/primitives/Select';

import type { GeneralImageCompareViewProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_COMPARE_COPY as COPY } from './generalImageCompareCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { GeneralImagePreviewImage, generalImagePreviewStyle } from './GeneralImagePreviewImage';

type CompareMode = 'side-by-side' | 'swipe' | 'toggle' | 'changes' | 'protected';
type ImageUrls = Readonly<{ source: string; candidate: string; changes: string | null; protected: string | null }>;

function nativeUrl(pixels: GeneralImagePixels): string | null {
  const data = decodeGeneralImagePixels(pixels);
  return data ? URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' })) : null;
}
function revokeUrls(values: readonly (string | null)[]): void {
  values.filter((value): value is string => value !== null).forEach(value => URL.revokeObjectURL(value));
}

function useNativeUrls(source: GeneralImagePixels, candidate: GeneralImagePixels, changes: GeneralImagePixels | null, protectedPixels: GeneralImagePixels | null, native: boolean): ImageUrls | null {
  const [urls, setUrls] = useState<ImageUrls | null>(null);
  useEffect(() => {
    if (!native) return undefined;
    const values = [nativeUrl(source), nativeUrl(candidate), changes ? nativeUrl(changes) : null, protectedPixels ? nativeUrl(protectedPixels) : null];
    if (values[0] === null || values[1] === null) { revokeUrls(values); return undefined; }
    const next = { source: values[0], candidate: values[1], changes: values[2], protected: values[3] };
    setUrls(next);
    return () => { revokeUrls(Object.values(next)); setUrls(null); };
  }, [candidate, changes, native, protectedPixels, source]);
  return urls;
}

/** Keeps every layer in source coordinates; a non-layout outline preserves exact native pixel dimensions. */
function CoordinateFrame({ pixels, native, fit, children }: Readonly<{ pixels: GeneralImagePixels; native: boolean; fit: boolean; children: React.ReactNode }>) {
  const style = native && !fit ? { height: pixels.height, width: pixels.width } : native ? { aspectRatio: `${String(pixels.width)} / ${String(pixels.height)}` } : generalImagePreviewStyle(pixels);
  return <div data-testid="comparison-frame" data-comparison-frame="true" className={`relative shrink-0 overflow-hidden checkerboard rounded outline outline-1 outline-border ${native ? fit ? 'w-full' : '' : 'mx-auto'}`} style={style}>{children}</div>;
}

function FrameImage({ pixels, assetId, role, alt, native, url }: Readonly<{ pixels: GeneralImagePixels; assetId: string; role: 'source' | 'candidate'; alt: string; native: boolean; url: string | null }>) {
  const className = 'absolute inset-0 h-full w-full max-w-none rounded-none object-contain';
  return native ? url ? <img src={url} alt={alt} className={className} /> : null : <GeneralImagePreviewImage pixels={pixels} assetId={assetId} role={role} alt={alt} className={className} />;
}

/** Local comparison modes share decoded pixels and never composite through Canvas2D. */
export function GeneralImageCompareView({ source, candidate, candidateId, mask, size, fit = false }: Readonly<GeneralImageCompareViewProps>) {
  const [mode, setMode] = useState<CompareMode>('swipe');
  const [swipe, setSwipe] = useState(50);
  const [showCandidate, setShowCandidate] = useState(true);
  const native = size === 'native';
  const changes = useMemo(
    () => (native || mode === 'changes' ? deriveGeneralImageChangeOverlay(source, candidate, [245, 158, 11, 220]) : null),
    [candidate, mode, native, source],
  );
  const protectedPixels = useMemo(
    () => (mask && (native || mode === 'protected') ? deriveGeneralImageProtectedOverlay(mask, [59, 130, 246, 190]) : null),
    [mask, mode, native],
  );
  const maskAvailable = useMemo(
    () => (native ? protectedPixels !== null : mask !== null && generalImageByteLength(mask.width, mask.height) !== null),
    [mask, native, protectedPixels],
  );
  const urls = useNativeUrls(source, candidate, changes, protectedPixels, native);
  const modes: readonly Readonly<{ id: CompareMode; label: string; disabled?: boolean }>[] = [
    { id: 'side-by-side', label: GENERAL_IMAGE_COPY.compareSideBySide }, { id: 'swipe', label: GENERAL_IMAGE_COPY.compareSwipe },
    { id: 'toggle', label: GENERAL_IMAGE_COPY.compareToggle }, { id: 'changes', label: GENERAL_IMAGE_COPY.compareChanges },
    { id: 'protected', label: GENERAL_IMAGE_COPY.compareProtectedArea, disabled: !maskAvailable },
  ];
  const sourceImage = <FrameImage pixels={source} assetId={`${candidateId}-source`} role="source" alt={COPY.source} native={native} url={urls?.source ?? null} />;
  const candidateImage = <FrameImage pixels={candidate} assetId={candidateId} role="candidate" alt={COPY.candidate} native={native} url={urls?.candidate ?? null} />;
  const imageFrame = (image: React.ReactNode) => <CoordinateFrame pixels={source} native={native} fit={fit}>{image}</CoordinateFrame>;
  const imageViewport = (image: React.ReactNode) => <div data-comparison-viewport="true" className="max-w-full overflow-auto">{imageFrame(image)}</div>;
  const overlay = (pixels: GeneralImagePixels | null, url: string | null, label: string, legend: string) => <div className="grid gap-1">{imageViewport(<>{candidateImage}{pixels ? native ? url ? <img className="absolute inset-0 h-full w-full max-w-none rounded-none object-contain" src={url} alt={label} /> : null : <OverlayPreview pixels={pixels} assetId={`${candidateId}-${label}`} alt={label} /> : null}</>)}<p className="text-[11px] text-secondary">{legend}</p></div>;
  return <section className="grid w-full gap-2 py-2" aria-label={COPY.group}>
    <div className="flex min-h-7 flex-wrap items-center gap-2 [@media(pointer:coarse)]:min-h-11">
      <span className="text-[12px] font-medium text-secondary">{COPY.mode}</span>
      <Select className="h-7 w-[min(100%,13rem)] [@media(pointer:coarse)]:min-h-11" label={COPY.mode} value={mode}
        options={modes.map(item => ({ label: item.label, value: item.id, disabled: item.disabled }))}
        onChange={value => setMode(value as CompareMode)} />
    </div>
    {mode === 'side-by-side' ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><figure className="grid gap-1"><figcaption className="text-[12px] font-medium text-primary">{COPY.source}</figcaption>{imageViewport(<>{sourceImage}<FrameCaption position="left" label={COPY.source} /></>)}</figure><figure className="grid gap-1"><figcaption className="text-[12px] font-medium text-primary">{COPY.candidate}</figcaption>{imageViewport(<>{candidateImage}<FrameCaption position="left" label={COPY.candidate} /></>)}</figure></div> : null}
    {mode === 'swipe' ? <div className="mx-auto grid w-full gap-1" style={native ? undefined : { width: generalImagePreviewStyle(source).width }}>{imageViewport(<>{sourceImage}<div data-comparison-clip="candidate" className="absolute inset-0" style={{ clipPath: `inset(0 ${String(100 - swipe)}% 0 0)` }}>{candidateImage}</div><SwipeGrip value={swipe} onChange={setSwipe} label={COPY.swipe} valueText={`${String(swipe)}% ${COPY.candidateSide}`} candidateLabel={COPY.candidateSide} sourceLabel={COPY.sourceSide} /></>)}</div> : null}
    {mode === 'toggle' ? <div className="grid gap-2"><button type="button" className={`focus-ring inline-flex min-h-7 w-fit items-center rounded px-3 text-[12px] font-medium transition-colors duration-150 ease-pro [@media(pointer:coarse)]:min-h-11 ${showCandidate ? 'bg-accent-surface text-primary' : 'bg-transparent text-secondary hover:bg-button-fill hover:text-primary'}`} aria-pressed={showCandidate} onClick={() => setShowCandidate(value => !value)}>{showCandidate ? COPY.showingCandidate : COPY.showingSource}</button>{imageViewport(<>{showCandidate ? candidateImage : sourceImage}<FrameCaption position="left" label={showCandidate ? COPY.candidate : COPY.source} /></>)}</div> : null}
    {mode === 'changes' ? overlay(changes, urls?.changes ?? null, COPY.changes, COPY.changesLegend) : null}
    {mode === 'protected' ? overlay(protectedPixels, urls?.protected ?? null, COPY.protected, COPY.protectedLegend) : null}
  </section>;
}

const GRIP_SIZE_PX = 28;
const GRIP_GROW = { idle: 1, hover: 1.2, drag: 1.3 } as const;
const GRIP_EASING = 'var(--ease-pro, cubic-bezier(0.2, 0, 0, 1))';
const PILL_INSET_PX = 4;
const PILL_FADE_PX = 28;
const SWIPE_KEYS: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 };

const clampPercent = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A pill's width in px, near enough to fade it before the divider reaches it. */
function pillWidth(label: string, dot: boolean): number {
  return 16 + label.length * 6.4 + (dot ? 12 : 0);
}

/** Opacity of the Result pill (left edge) and the Source pill (right edge) for a divider at `fraction` of a `width` px frame. */
export function swipePillOpacity(fraction: number, width: number, candidateLabel: string, sourceLabel: string): { candidate: number; source: number } {
  if (!(width > 0)) return { candidate: 1, source: 1 };
  const x = clamp01(fraction) * width;
  return {
    candidate: clamp01((x - (PILL_INSET_PX + pillWidth(candidateLabel, true))) / PILL_FADE_PX),
    source: clamp01((width - x - (PILL_INSET_PX + pillWidth(sourceLabel, false))) / PILL_FADE_PX),
  };
}

function useStillMotion(): boolean {
  const query = () => { try { return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null; } catch { return null; } };
  const [still, setStill] = useState(() => query()?.matches === true);
  useEffect(() => {
    const list = query();
    if (!list?.addEventListener) return undefined;
    const change = () => setStill(list.matches);
    list.addEventListener('change', change);
    return () => list.removeEventListener('change', change);
  }, []);
  return still;
}

/**
 * The house compare grip, drawn inside the frame: a full-height divider, a round disc with the <|> glyph in the Ask
 * hue, and Result and Source pills that fade as the divider nears them. One role="slider" carries the value, the
 * keys (arrows 1, Page keys 10, Home and End) and the pointer drag; the rest is aria-hidden decoration. It matches
 * the canvas divider (ResultSplitCompare); nothing moves unless the person moves it, and nothing eases under
 * reduced motion.
 */
function SwipeGrip({ value, onChange, label, valueText, candidateLabel, sourceLabel }: Readonly<{
  value: number; onChange: (value: number) => void; label: string; valueText: string; candidateLabel: string; sourceLabel: string;
}>) {
  const still = useStillMotion();
  const area = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; offset: number } | null>(null);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [hovering, setHovering] = useState(false);
  useLayoutEffect(() => {
    const element = area.current;
    if (!element) return undefined;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const fractionAt = (clientX: number): number | null => {
    const rect = area.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? (clientX - rect.left) / rect.width : null;
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button > 0) return;
    const fraction = fractionAt(event.clientX);
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch { /* a synthetic pointer has no capture */ }
    // The drag is relative to where the disc was grabbed, so a press on it never jumps the divider.
    drag.current = { pointerId: event.pointerId, offset: fraction === null ? 0 : fraction - value / 100 };
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    const fraction = fractionAt(event.clientX);
    if (!current || current.pointerId !== event.pointerId || fraction === null) return;
    onChange(clampPercent((fraction - current.offset) * 100));
  };
  const end = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 100 : SWIPE_KEYS[event.key] === undefined ? null : clampPercent(value + SWIPE_KEYS[event.key]!);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(next);
  };
  const pills = swipePillOpacity(value / 100, width, candidateLabel, sourceLabel);
  const state = dragging ? 'drag' : hovering ? 'hover' : 'idle';
  const fade = still || dragging ? undefined : `opacity 120ms ${GRIP_EASING}`;
  const pill = 'pointer-events-none absolute top-1 select-none whitespace-nowrap rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium leading-4 text-white';
  return <div ref={area} data-comparison-grip-area="true" className="pointer-events-none absolute inset-0">
    <span aria-hidden="true" data-comparison-pill="candidate" className={`${pill} left-1`} style={{ opacity: pills.candidate, transition: fade }}>
      <span aria-hidden="true" className="mr-1.5 inline-block size-1.5 rounded-full align-middle" style={{ background: 'var(--ask)' }} />{candidateLabel}
    </span>
    <span aria-hidden="true" data-comparison-pill="source" className={`${pill} right-1`} style={{ opacity: pills.source, transition: fade }}>{sourceLabel}</span>
    <div aria-hidden="true" data-comparison-divider="true" className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.6)]" style={{ left: `calc(${String(value)}% - 1px)` }} />
    <div role="slider" tabIndex={0} aria-label={label} aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-valuetext={valueText}
      data-comparison-grip={state}
      className="group pointer-events-auto absolute inset-y-0 flex cursor-ew-resize touch-none select-none items-center justify-center outline-none"
      style={{ width: GRIP_SIZE_PX, left: `clamp(${String(GRIP_SIZE_PX / 2)}px, ${String(value)}%, calc(100% - ${String(GRIP_SIZE_PX / 2)}px))`, transform: 'translateX(-50%)' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)} onKeyDown={keys}>
      <span aria-hidden="true" data-comparison-grip-disc={state}
        className="pointer-events-none flex size-7 items-center justify-center rounded-full text-[var(--ask)] shadow-[0_2px_8px_rgba(0,0,0,0.35)] group-focus-visible:ring-2 group-focus-visible:ring-[var(--ask-hover)] group-focus-visible:ring-offset-1"
        style={{ background: dragging || hovering ? 'var(--ask-muted)' : 'var(--bg-panel-raised)',
          transform: still ? undefined : `scale(${String(GRIP_GROW[state])})`,
          transition: still ? undefined : `transform 160ms ${GRIP_EASING}, background-color 160ms ${GRIP_EASING}` }}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5.5 5 2.5 8l3 3" /><path d="M8 4v8" /><path d="M10.5 5 13.5 8l-3 3" />
        </svg>
      </span>
    </div>
  </div>;
}

function FrameCaption({ position, label }: Readonly<{ position: 'left' | 'right'; label: string }>) {
  return <span className={`pointer-events-none absolute top-1 rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] text-primary ${position === 'left' ? 'left-1' : 'right-1'}`}>{label}</span>;
}

function OverlayPreview({ pixels, assetId, alt }: Readonly<{ pixels: GeneralImagePixels; assetId: string; alt: string }>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let active = true; void createGeneralImageOverlayPreview(pixels, assetId).then(preview => { if (active) setUrl(preview.dataUrl); }, () => { if (active) setUrl(null); }); return () => { active = false; }; }, [assetId, pixels]);
  return url ? <img className="absolute inset-0 h-full w-full max-w-none rounded-none object-contain" src={url} alt={alt} /> : null;
}
