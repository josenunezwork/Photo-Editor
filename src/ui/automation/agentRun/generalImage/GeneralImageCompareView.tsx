import { useEffect, useMemo, useState } from 'react';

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
    <div className="flex min-h-11 flex-wrap items-center gap-2">
      <span className="text-[11px] font-medium text-secondary">{COPY.mode}</span>
      <Select className="!h-11 min-h-11 w-[min(100%,13rem)]" label={COPY.mode} value={mode}
        options={modes.map(item => ({ label: item.label, value: item.id, disabled: item.disabled }))}
        onChange={value => setMode(value as CompareMode)} />
    </div>
    {mode === 'side-by-side' ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2"><figure className="grid gap-1"><figcaption className="text-[12px] font-medium text-primary">{COPY.source}</figcaption>{imageViewport(<>{sourceImage}<FrameCaption position="left" label={COPY.source} /></>)}</figure><figure className="grid gap-1"><figcaption className="text-[12px] font-medium text-primary">{COPY.candidate}</figcaption>{imageViewport(<>{candidateImage}<FrameCaption position="left" label={COPY.candidate} /></>)}</figure></div> : null}
    {mode === 'swipe' ? <div className="mx-auto grid w-full gap-1" style={native ? undefined : { width: generalImagePreviewStyle(source).width }}>{imageViewport(<>{sourceImage}<div data-comparison-clip="candidate" className="absolute inset-0" style={{ clipPath: `inset(0 ${String(100 - swipe)}% 0 0)` }}>{candidateImage}</div><div aria-hidden="true" className="absolute inset-y-0 border-r border-primary" style={{ left: `${String(swipe)}%` }} /><FrameCaption position="left" label={COPY.candidateSide} /><FrameCaption position="right" label={COPY.sourceSide} /></>)}<div className="flex min-h-11 items-center"><input type="range" className="focus-ring min-h-11 w-full" min="0" max="100" value={swipe} onChange={event => setSwipe(Number(event.target.value))} aria-label={COPY.swipe} aria-valuetext={`${String(swipe)}% ${COPY.candidateSide}`} /></div></div> : null}
    {mode === 'toggle' ? <div className="grid gap-2"><button type="button" className="focus-ring min-h-11 min-w-11 w-fit rounded border border-control px-3 py-1 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-hover" aria-pressed={showCandidate} onClick={() => setShowCandidate(value => !value)}>{showCandidate ? COPY.showingCandidate : COPY.showingSource}</button>{imageViewport(<>{showCandidate ? candidateImage : sourceImage}<FrameCaption position="left" label={showCandidate ? COPY.candidate : COPY.source} /></>)}</div> : null}
    {mode === 'changes' ? overlay(changes, urls?.changes ?? null, COPY.changes, COPY.changesLegend) : null}
    {mode === 'protected' ? overlay(protectedPixels, urls?.protected ?? null, COPY.protected, COPY.protectedLegend) : null}
  </section>;
}

function FrameCaption({ position, label }: Readonly<{ position: 'left' | 'right'; label: string }>) {
  return <span className={`pointer-events-none absolute top-1 rounded border border-border bg-panel-raised px-1.5 py-0.5 text-[11px] text-primary ${position === 'left' ? 'left-1' : 'right-1'}`}>{label}</span>;
}

function OverlayPreview({ pixels, assetId, alt }: Readonly<{ pixels: GeneralImagePixels; assetId: string; alt: string }>) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let active = true; void createGeneralImageOverlayPreview(pixels, assetId).then(preview => { if (active) setUrl(preview.dataUrl); }, () => { if (active) setUrl(null); }); return () => { active = false; }; }, [assetId, pixels]);
  return url ? <img className="absolute inset-0 h-full w-full max-w-none rounded-none object-contain" src={url} alt={alt} /> : null;
}
