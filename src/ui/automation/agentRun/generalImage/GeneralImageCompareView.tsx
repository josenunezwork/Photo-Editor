import { useEffect, useMemo, useState } from 'react';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { uint8ArrayToArrayBuffer } from '@/lib/export/encode';
import { createGeneralImageOverlayPreview, decodeGeneralImagePixels, deriveGeneralImageChangeOverlay, deriveGeneralImageProtectedOverlay } from '@/lib/automation/generalImage/pixels';
import type { GeneralImagePixels } from '@/lib/automation/generalImage/types';

import type { GeneralImageCompareViewProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_COMPARE_COPY as COPY } from './generalImageCompareCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { GeneralImagePreviewImage } from './GeneralImagePreviewImage';

type CompareMode = 'side-by-side' | 'swipe' | 'toggle' | 'changes' | 'protected';
type ImageUrls = Readonly<{ source: string; candidate: string; changes: string | null; protected: string | null }>;

function nativeUrl(pixels: GeneralImagePixels): string | null {
  const data = decodeGeneralImagePixels(pixels);
  return data ? URL.createObjectURL(new Blob([uint8ArrayToArrayBuffer(encodeRgba8Png({ data, width: pixels.width, height: pixels.height }))], { type: 'image/png' })) : null;
}

function useNativeUrls(source: GeneralImagePixels, candidate: GeneralImagePixels, changes: GeneralImagePixels | null, protectedPixels: GeneralImagePixels | null, native: boolean): ImageUrls | null {
  const [urls, setUrls] = useState<ImageUrls | null>(null);
  useEffect(() => {
    if (!native) return undefined;
    const values = [nativeUrl(source), nativeUrl(candidate), changes ? nativeUrl(changes) : null, protectedPixels ? nativeUrl(protectedPixels) : null];
    if (values[0] === null || values[1] === null) { values.filter((value): value is string => value !== null).forEach(value => URL.revokeObjectURL(value)); return undefined; }
    const next = { source: values[0], candidate: values[1], changes: values[2], protected: values[3] };
    setUrls(next);
    return () => { Object.values(next).filter((value): value is string => value !== null).forEach(value => URL.revokeObjectURL(value)); setUrls(null); };
  }, [candidate, changes, native, protectedPixels, source]);
  return urls;
}

/** Keeps every layer in source coordinates; a non-layout outline preserves exact native pixel dimensions. */
function CoordinateFrame({ pixels, native, fit, children }: Readonly<{ pixels: GeneralImagePixels; native: boolean; fit: boolean; children: React.ReactNode }>) {
  const style = native && !fit ? { height: pixels.height, width: pixels.width } : { aspectRatio: `${String(pixels.width)} / ${String(pixels.height)}` };
  return <div data-testid="comparison-frame" data-comparison-frame="true" className={`relative shrink-0 overflow-hidden checkerboard rounded outline outline-1 outline-border ${native && !fit ? '' : 'w-full'}`} style={style}>{children}</div>;
}

function FrameImage({ pixels, assetId, role, alt, native, url }: Readonly<{ pixels: GeneralImagePixels; assetId: string; role: 'source' | 'candidate'; alt: string; native: boolean; url: string | null }>) {
  const className = 'absolute inset-0 h-full w-full max-w-none rounded-none object-contain';
  return native ? url ? <img src={url} alt={alt} className={className} /> : null : <GeneralImagePreviewImage pixels={pixels} assetId={assetId} role={role} alt={alt} className={className} />;
}

/** Local comparison modes share decoded pixels and never composite through Canvas2D. */
export function GeneralImageCompareView({ source, candidate, candidateId, mask, size, fit = false }: Readonly<GeneralImageCompareViewProps>) {
  const [mode, setMode] = useState<CompareMode>('side-by-side');
  const [swipe, setSwipe] = useState(50);
  const [showCandidate, setShowCandidate] = useState(true);
  const changes = useMemo(() => deriveGeneralImageChangeOverlay(source, candidate, [245, 158, 11, 220]), [candidate, source]);
  const protectedPixels = useMemo(() => mask ? deriveGeneralImageProtectedOverlay(mask, [59, 130, 246, 190]) : null, [mask]);
  const native = size === 'native';
  const urls = useNativeUrls(source, candidate, changes, protectedPixels, native);
  const modes: readonly Readonly<{ id: CompareMode; label: string; disabled?: boolean }>[] = [
    { id: 'side-by-side', label: GENERAL_IMAGE_COPY.compareSideBySide }, { id: 'swipe', label: GENERAL_IMAGE_COPY.compareSwipe },
    { id: 'toggle', label: GENERAL_IMAGE_COPY.compareToggle }, { id: 'changes', label: GENERAL_IMAGE_COPY.compareChanges },
    { id: 'protected', label: GENERAL_IMAGE_COPY.compareProtectedArea, disabled: protectedPixels === null },
  ];
  const sourceImage = <FrameImage pixels={source} assetId={`${candidateId}-source`} role="source" alt={COPY.source} native={native} url={urls?.source ?? null} />;
  const candidateImage = <FrameImage pixels={candidate} assetId={candidateId} role="candidate" alt={COPY.candidate} native={native} url={urls?.candidate ?? null} />;
  const imageFrame = (image: React.ReactNode) => <CoordinateFrame pixels={source} native={native} fit={fit}>{image}</CoordinateFrame>;
  const overlay = (pixels: GeneralImagePixels | null, url: string | null, label: string, legend: string) => <div className="grid gap-1">{imageFrame(<>{candidateImage}{pixels ? native ? url ? <img className="absolute inset-0 h-full w-full max-w-none rounded-none object-contain" src={url} alt={label} /> : null : <OverlayPreview pixels={pixels} assetId={`${candidateId}-${label}`} alt={label} /> : null}</>)}<p className="text-[11px] text-secondary">{legend}</p></div>;
  return <section className="grid gap-2" aria-label={COPY.group}>
    <div className="flex flex-wrap gap-1" role="group" aria-label={COPY.group}>{modes.map(item => <button key={item.id} type="button" className="focus-ring min-h-11 min-w-11 rounded border border-control px-2 py-1 text-[12px] text-primary hover:bg-hover aria-pressed:bg-active disabled:opacity-60" aria-pressed={mode === item.id} disabled={item.disabled} onClick={() => setMode(item.id)}>{item.label}</button>)}</div>
    {mode === 'side-by-side' ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><figure className="grid gap-1"><figcaption className="text-[12px] text-primary">{COPY.source}</figcaption><div className="overflow-auto">{imageFrame(sourceImage)}</div></figure><figure className="grid gap-1"><figcaption className="text-[12px] text-primary">{COPY.candidate}</figcaption><div className="overflow-auto">{imageFrame(candidateImage)}</div></figure></div> : null}
    {mode === 'swipe' ? <div className="grid gap-2">{imageFrame(<>{sourceImage}<div data-comparison-clip="candidate" className="absolute inset-0" style={{ clipPath: `inset(0 ${String(100 - swipe)}% 0 0)` }}>{candidateImage}</div><div aria-hidden="true" className="absolute inset-y-0 border-r border-text-primary" style={{ left: `${String(swipe)}%` }} /><span className="absolute left-1 top-1 rounded bg-panel-raised px-1 text-[11px] text-primary">{COPY.candidateSide}</span><span className="absolute right-1 top-1 rounded bg-panel-raised px-1 text-[11px] text-primary">{COPY.sourceSide}</span></>)}<div className="flex min-h-11 items-center"><input type="range" className="focus-ring min-h-11 w-full" min="0" max="100" value={swipe} onChange={event => setSwipe(Number(event.target.value))} aria-label={COPY.swipe} aria-valuetext={`${String(swipe)}% ${COPY.candidateSide}`} /></div></div> : null}
    {mode === 'toggle' ? <div className="grid gap-2"><button type="button" className="focus-ring min-h-11 min-w-11 rounded border border-control px-2 py-1 text-[12px] text-primary hover:bg-hover" aria-pressed={showCandidate} onClick={() => setShowCandidate(value => !value)}>{showCandidate ? COPY.showingCandidate : COPY.showingSource}</button><div className="overflow-auto">{imageFrame(showCandidate ? candidateImage : sourceImage)}</div></div> : null}
    {mode === 'changes' ? overlay(changes, urls?.changes ?? null, COPY.changes, COPY.changesLegend) : null}
    {mode === 'protected' ? overlay(protectedPixels, urls?.protected ?? null, COPY.protected, COPY.protectedLegend) : null}
  </section>;
}

function OverlayPreview({ pixels, assetId, alt }: Readonly<{ pixels: GeneralImagePixels; assetId: string; alt: string }>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let active = true; void createGeneralImageOverlayPreview(pixels, assetId).then(preview => { if (active) setUrl(preview.dataUrl); }, () => { if (active) setUrl(null); }); return () => { active = false; }; }, [assetId, pixels]);
  return url ? <img className="absolute inset-0 h-full w-full max-w-none rounded-none object-contain" src={url} alt={alt} /> : null;
}
