import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { Dialog } from '@/ui/primitives/Dialog';
import { holdLoopWhileHidden } from '@/ui/primitives/askLoopPause';
import { MOTION_EASE, MOTION_MS } from '@/ui/primitives/motion';
import { ENERGY_REST, energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, HAND_BUILT_DEFAULTS, HAND_BUILT_SIZES, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { RgbaView, type RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import type { HandBuiltLookRevision } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CATALOGUE_LOOK_PREVIEW_COPY as PREVIEW_COPY } from './catalogueLookPreviewCopy';
import { LOOK_BACKGROUNDS, otherSizeCount, type LookChip, type LookSizeChoice } from './catalogueLookChips';
import type { CatalogueLookChips } from './useCatalogueLookChips';
import { LookRequestField } from './LookRequestField';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';
import { useObjectModelDownload } from './useObjectModelDownload';
import type { ProjectLookProposalHandoff } from './useProjectLookAuthoring';

/** Display pixels per side of a pair; large enough to judge a product's framing on a 200 px frame at 2x. */
const PAIR_EDGE = 420;
/** Pixels on the long side of the larger view, which fits a 1280 x 720 window beside its title bar. */
const LARGE_EDGE = 960;
// A frame is half its pair's column, capped by the window height so one full tile row stays visible under the panel
// at 1280 x 720; the pair never grows past two frames of the cap. Under 760 px of window height the cap is 132 px
// (the second term is 132 px there and far past the first from 760 px up).
const FRAME_CAP = 'min(clamp(120px,20vh,210px),max(132px,calc((100vh - 760px) * 999)))';
/** A sample being tried on this device: unknown progress, so the light travels. */
const TRYING_ENERGY = energyView('working');
// Both frames of a pair carry the same hairline and radius, and the picture's own edge gets the hairline too, so a
// result whose background matches the panel (white on white, light grey on grey, any look in dark) still shows where
// the canvas ends, square or not.
const FRAME_LINE = 'rounded border border-[var(--border-strong)] bg-inset';
const FRAME = `relative grid aspect-square w-full place-items-center overflow-hidden ${FRAME_LINE}`;
const PICTURE_EDGE = 'rounded-[2px] outline outline-1 outline-[var(--border-strong)]';
const CAPTION = 'pointer-events-none absolute left-1 top-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[10px] leading-4 text-secondary';

function backgroundName(settings: HandBuiltMethodSettings): string {
  const value = settings.background.toLowerCase();
  return value === '#ffffff' ? METHODS_COPY.white : value === '#f2f2f2' ? METHODS_COPY.lightGrey : settings.background.toUpperCase();
}

/**
 * The look as a person would describe it, a word or two each: background, the frame's shape, the framing, then anything
 * not left at its default. Exact pixels, Original Size and the margin percentage stay in `lookSummary`, under Details.
 */
export function plainLookSummary(settings: HandBuiltMethodSettings): string {
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  // Original Size still gives every photo one frame, the samples' size, so the line names that frame's shape.
  const shape = width === height ? COPY.plainSquare : width < height ? COPY.plainPortrait : COPY.plainLandscape;
  return COPY.summary([
    backgroundName(settings),
    shape,
    COPY.plainFill(settings.margin),
    ...(settings.shadow === 'remove' ? [COPY.shadowRemoved] : settings.shadow === 'add' ? [COPY.shadowAdded] : []),
    ...(settings.logos?.policy === 'remove' ? [COPY.logoRemoved] : []),
  ]);
}

/** `ownSize` is true when the look follows the photos' own size (the Size chip reads Original Size), so the line says so. */
export function lookSummary(settings: HandBuiltMethodSettings, ownSize = false): string {
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  return COPY.summary([
    COPY.background(backgroundName(settings)),
    ownSize ? COPY.originalSize(width, height) : COPY.size(width, height),
    COPY.margin(Math.round(settings.margin * 1000) / 10),
    ...(settings.shadow === 'remove' ? [COPY.shadowRemoved] : settings.shadow === 'add' ? [COPY.shadowAdded] : []),
    ...(settings.logos?.policy === 'remove' ? [COPY.logoRemoved] : []),
  ]);
}

const reducedMotion = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/** How long a replaced sample takes to slide out, and its replacement to slide in. */
const SAMPLE_SLIDE_MS = 260;
const EASE = 'cubic-bezier(0.2, 0.7, 0.2, 1)';

/**
 * The After frame before its result exists: the Before photo, dimmed, so the pair reads as "this one is next" rather
 * than as a broken result. The sample being tried now adds a slow band of light; one waiting its turn stays still.
 * (A lifted subject rectangle used to sit on it; on a dark frame it read as a pasted, finished result.)
 */
function WorkingAfter({ photo, title, active }: {
  readonly photo: LibraryDocumentRef | undefined;
  readonly title: string;
  /** False while the sample only waits its turn: the photo stays dimmed and still, with no band. */
  readonly active: boolean;
}) {
  const band = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!active || reducedMotion() || typeof band.current?.animate !== 'function') return;
    const animation = band.current.animate([{ left: '-45%' }, { left: '105%' }], { duration: MOTION_MS.tempo, iterations: Infinity, easing: MOTION_EASE.ai });
    const release = holdLoopWhileHidden(animation);
    return () => { release(); animation.cancel(); };
  }, [active]);
  // Drawn exactly as the Before frame draws its thumbnail, so the two frames line up and only the dimming differs.
  return <div aria-label={active ? COPY.afterWorking(title) : COPY.afterQueued(title)} className="absolute inset-0 overflow-hidden"
    data-catalogue-look-proposal-working="before"
    data-catalogue-look-proposal-working-turn={active ? 'now' : 'queued'}
    role="img">
    <LibraryThumbnailImage alt="" className="absolute inset-0 m-auto h-full w-full object-contain opacity-40" fallback={null}
      value={photo?.thumbnail} wrapperClassName="absolute inset-0" />
    {active ? <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-[45%] bg-gradient-to-r from-transparent via-white/20 to-transparent"
      ref={band} style={{ left: '-45%' }} /> : null}
  </div>;
}

/** Fades its picture in when it replaces the working view; a result already there on mount shows at once. */
function SettledAfter({ fadeIn, children }: { readonly fadeIn: boolean; readonly children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!fadeIn || reducedMotion() || typeof host.current?.animate !== 'function') return;
    host.current.animate([{ opacity: 0, filter: 'blur(4px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 480, easing: EASE });
  }, [fadeIn]);
  return <div className="absolute inset-0 grid place-items-center" ref={host}>{children}</div>;
}

/** The swap token: one result replacing another in place. */
const SWAP_MS = 160;

/**
 * When the look changes, the After result it replaces stays on top for one swap and fades out, so the tile is seen
 * turning into the new look instead of jumping. Keyed on the look line, so only a new look crossfades; the first
 * result has nothing to fade from. Without Web Animations, or under reduced motion, the new result simply shows.
 */
function useAfterCrossfade(after: RgbaPixels | undefined, lookKey: string, dimmed: boolean) {
  const shown = useRef<{ readonly after: RgbaPixels; readonly key: string; readonly dimmed: boolean } | null>(null);
  const [leaving, setLeaving] = useState<{ readonly after: RgbaPixels; readonly dimmed: boolean } | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    // While the old result waits (dimmed) for the new look, it still belongs to the old look's key. A frame that went
    // back to its working view has nothing to fade from: the new result fades in over that view instead.
    shown.current = after ? { after, key: dimmed && before ? before.key : lookKey, dimmed } : null;
    if (!after || !before || before.after === after || before.key === lookKey || reducedMotion()
      || typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return;
    setLeaving({ after: before.after, dimmed: before.dimmed });
  }, [after, lookKey, dimmed]);
  return { leaving, done: () => setLeaving(null) };
}

function LeavingAfter({ pixels, dimmed, label, onDone }: {
  readonly pixels: RgbaPixels;
  readonly dimmed: boolean;
  readonly label: string;
  readonly onDone: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const animation = host.current?.animate?.([{ opacity: dimmed ? 0.4 : 1 }, { opacity: 0 }], { duration: SWAP_MS, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' });
    if (!animation) { onDone(); return; }
    animation.onfinish = onDone;
    return () => animation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one fade per leaving result.
  }, [pixels]);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center" data-catalogue-look-proposal-leaving ref={host}>
    <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={label} pixels={pixels} />
  </div>;
}

function SamplePair({ refId, photo, trial, state, updating = null, motion = null, lookKey = '', sheen = false }: {
  readonly refId: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly trial: ProjectSampleTrial | undefined;
  readonly state: 'waiting' | 'trying' | 'done';
  /** `trial` is the result of the look before a change; it stays on screen, dimmed, until the new one arrives. */
  readonly updating?: 'trying' | 'waiting' | null;
  /** A replaced sample slides out before its replacement slides in. */
  readonly motion?: 'leaving' | 'entering' | null;
  /** The look line the shown result stands for; a new one crossfades the After frame. */
  readonly lookKey?: string;
  /** The look model is downloading: the house sheen sits over an After frame that has no result yet. */
  readonly sheen?: boolean;
}) {
  const [large, setLarge] = useState(false);
  const item = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (!motion || reducedMotion() || typeof item.current?.animate !== 'function') return;
    const frames = motion === 'leaving'
      ? [{ opacity: 1, transform: 'translateX(0)' }, { opacity: 0, transform: 'translateX(-28px)' }]
      : [{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'translateX(0)' }];
    item.current.animate(frames, { duration: SAMPLE_SLIDE_MS, easing: EASE, fill: 'forwards' });
  }, [motion]);
  const title = photo?.title ?? refId;
  const result = trial?.trial?.result;
  const passed = result?.status === 'checks-passed';
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const pixels = useMemo(() => candidate ? prepareMethodComparison(candidate, PAIR_EDGE, undefined, false).whole : null, [candidate]);
  const reason = trial && !passed ? trial.reason ?? METHODS_COPY.noSampleResult : null;
  const trying = (state === 'trying' && !trial) || updating === 'trying';
  // A result that arrives while this pair is on screen fades in over the working view; one already there does not.
  const sawWorking = useRef(false);
  if (!pixels && !trial) sawWorking.current = true;
  const crossfade = useAfterCrossfade(pixels?.after, lookKey, Boolean(updating));
  const frames = <>
    <figure className={FRAME}>
      {pixels ? <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={COPY.before(title)} pixels={pixels.before} />
        : <LibraryThumbnailImage alt={COPY.before(title)} className="absolute inset-0 m-auto h-full w-full object-contain" fallback={null}
          value={photo?.thumbnail} wrapperClassName="absolute inset-0" />}
      <figcaption className={CAPTION}>{METHODS_COPY.before}</figcaption>
    </figure>
    {/* The frame clips, so the light that says "being made now" sits on a wrapper beside it, never over the picture. */}
    <div className="relative min-w-0 rounded" data-catalogue-look-proposal-trying={trying ? 'true' : undefined}>
    <EnergyEdge view={trying ? TRYING_ENERGY : ENERGY_REST} size="small" ask={false} />
    <figure className={FRAME}>
      {pixels ? <SettledAfter fadeIn={sawWorking.current}><RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}${updating ? ' opacity-40' : ''}`} fit label={COPY.after(title)} pixels={pixels.after} /></SettledAfter>
        : trial ? <p className="px-1 text-center text-[11px] text-secondary">{METHODS_COPY.noSampleResult}</p>
          : <WorkingAfter active={trying} photo={photo} title={title} />}
      {pixels && crossfade.leaving ? <LeavingAfter dimmed={crossfade.leaving.dimmed} label="" onDone={crossfade.done} pixels={crossfade.leaving.after} /> : null}
      {sheen && !pixels && !trial ? <SkeletonSheen index={1} /> : null}
      <figcaption className={CAPTION}>{METHODS_COPY.after}</figcaption>
      {updating ? <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[10px] leading-4 text-secondary"
        data-catalogue-look-proposal-sample-updating={updating}>{updating === 'trying' ? COPY.sampleUpdating : COPY.waiting}</span> : null}
    </figure>
    </div>
  </>;
  return <li className="mx-auto grid w-full min-w-0 content-start gap-1" data-catalogue-look-proposal-sample={refId} ref={item}
    data-catalogue-look-proposal-sample-motion={motion ?? undefined}
    data-catalogue-look-proposal-sample-state={updating ? 'updating' : trial ? (passed ? 'passed' : 'failed') : state}
    style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
    {pixels ? <button aria-label={COPY.enlarge(title)} className="focus-ring grid grid-cols-2 gap-1 rounded text-left"
      data-catalogue-look-proposal-enlarge onClick={() => setLarge(true)} type="button">{frames}</button>
      : <div className="grid grid-cols-2 gap-1">{frames}</div>}
    {/* The reason is the useful part: a long file name takes the ellipsis on its own line, the reason is shown in full. */}
    <p className="min-w-0 truncate text-[11px] text-secondary" title={reason ? COPY.trialFailed(title, reason) : title}>{title}</p>
    {reason && !updating ? <p className="min-w-0 break-words text-[11px] text-secondary" data-catalogue-look-proposal-reason>{reason}</p> : null}
    {large && pixels && candidate ? <LargePair candidate={candidate} onClose={() => setLarge(false)} title={title} /> : null}
  </li>;
}

/** One sample's before and after at a size that shows the product's edge and margin; closes back to its pair. */
function LargePair({ candidate, title, onClose }: {
  readonly candidate: LocalMethodCandidate;
  readonly title: string;
  readonly onClose: () => void;
}) {
  const pixels = useMemo(() => prepareMethodComparison(candidate, LARGE_EDGE, undefined, false).whole, [candidate]);
  return <Dialog open title={COPY.largeTitle(title)} onOpenChange={open => { if (!open) onClose(); }}
    surfaceWidthClass="w-[min(1000px,calc(100vw-24px))]">
    <div className="grid grid-cols-2 gap-2" data-catalogue-look-proposal-large>
      <figure className={`relative grid place-items-center overflow-hidden ${FRAME_LINE}`}>
        <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={COPY.before(title)} pixels={pixels.before} />
        <figcaption className={CAPTION}>{METHODS_COPY.before}</figcaption>
      </figure>
      <figure className={`relative grid place-items-center overflow-hidden ${FRAME_LINE}`}>
        <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={COPY.after(title)} pixels={pixels.after} />
        <figcaption className={CAPTION}>{METHODS_COPY.after}</figcaption>
      </figure>
    </div>
  </Dialog>;
}

type SampleSlot = { readonly id: string; readonly motion: 'leaving' | 'entering' | null };

/**
 * The samples as shown: when one is replaced in place, the old pair stays for one slide out, then the new one slides
 * in. Any other change (first fill, a new set) shows at once.
 */
function useSampleSlots(ids: readonly string[]): readonly SampleSlot[] {
  const key = ids.join('\n');
  const previous = useRef(ids);
  const [swap, setSwap] = useState<{ readonly key: string; readonly phase: 'leaving' | 'entering'; readonly replaced: ReadonlyMap<number, string> } | null>(null);
  // Before paint, so a replacement never shows for one frame ahead of the old pair's slide out.
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = ids;
    const replaced = new Map<number, string>();
    if (before.length === ids.length) {
      ids.forEach((id, index) => { const old = before[index]; if (old && old !== id && !ids.includes(old)) replaced.set(index, old); });
    }
    if (!replaced.size || reducedMotion()) { setSwap(null); return; }
    setSwap({ key, phase: 'leaving', replaced });
    const enter = window.setTimeout(() => setSwap({ key, phase: 'entering', replaced }), SAMPLE_SLIDE_MS);
    const done = window.setTimeout(() => setSwap(null), SAMPLE_SLIDE_MS * 2 + 40);
    return () => { window.clearTimeout(enter); window.clearTimeout(done); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for the ids' contents.
  }, [key]);
  return ids.map((id, index) => {
    if (swap?.key !== key || !swap.replaced.has(index)) return { id, motion: null };
    return swap.phase === 'leaving' ? { id: swap.replaced.get(index)!, motion: 'leaving' } : { id, motion: 'entering' };
  });
}

const PREVIEW_EDGE = 120;
const WIPE_MS = 160;
const WIPE_KEY_STEP = 10;

/** `inset` hides the right part of the Before layer, so it shows from the left edge to `percent`. */
const wipeClip = (percent: number) => `inset(0 ${100 - percent}% 0 0)`;

/**
 * A small living preview of the look on the first sample that passed: it rests on After with a Before tab; pointer x
 * (or the arrow keys, once focused) wipes Before across it. Nothing moves at rest; the wipe follows the pointer
 * directly and eases back in 160 ms when it leaves. A slider, so the keyboard has the same path as the pointer.
 */
function LookPreviewFor({ candidate }: { readonly candidate: LocalMethodCandidate }) {
  const pixels = useMemo(() => prepareMethodComparison(candidate, PREVIEW_EDGE, undefined, false).whole, [candidate]);
  return <LookPreview pixels={pixels} />;
}

export function LookPreview({ pixels }: { readonly pixels: { readonly before: RgbaPixels; readonly after: RgbaPixels } }) {
  const host = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const tab = useRef<HTMLSpanElement>(null);
  const at = useRef(0);
  const show = (percent: number, animate: boolean) => {
    if (!Number.isFinite(percent)) return;
    const value = Math.min(100, Math.max(0, percent));
    at.current = value;
    const transition = animate && !reducedMotion() ? `${WIPE_MS}ms ${EASE}` : 'none';
    if (before.current) { before.current.style.transition = `clip-path ${transition === 'none' ? '0s' : transition}`; before.current.style.clipPath = wipeClip(value); }
    if (line.current) {
      line.current.style.transition = transition === 'none' ? 'opacity 0s' : `left ${transition}, opacity ${transition}`;
      line.current.style.left = `${value}%`;
      line.current.style.opacity = value > 0 && value < 100 ? '1' : '0';
    }
    if (tab.current) { tab.current.style.transition = `opacity ${WIPE_MS}ms ${EASE}`; tab.current.style.opacity = value > 6 ? '0' : '1'; }
    host.current?.setAttribute('aria-valuenow', String(Math.round(value)));
    host.current?.setAttribute('aria-valuetext', PREVIEW_COPY.valueText(value));
  };
  return <div aria-label={PREVIEW_COPY.label} aria-valuemax={100} aria-valuemin={0} aria-valuenow={0} aria-valuetext={PREVIEW_COPY.valueText(0)}
    className={`focus-ring relative grid h-12 w-12 shrink-0 cursor-ew-resize place-items-center overflow-hidden ${FRAME_LINE}`}
    data-catalogue-look-preview
    onBlur={() => show(0, true)}
    onFocus={() => show(50, true)}
    onKeyDown={event => {
      const step = event.key === 'ArrowRight' || event.key === 'ArrowUp' ? WIPE_KEY_STEP : event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -WIPE_KEY_STEP
        : event.key === 'Home' ? -100 : event.key === 'End' ? 100 : 0;
      if (!step) return;
      event.preventDefault();
      show(at.current + step, true);
    }}
    onPointerLeave={() => { if (document.activeElement !== host.current) show(0, true); }}
    onPointerMove={event => {
      if (event.pointerType === 'touch') return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width > 0) show(((event.clientX - rect.left) / rect.width) * 100, false);
    }}
    ref={host} role="slider" tabIndex={0}>
    <div aria-hidden="true" className="absolute inset-0 grid place-items-center">
      <RgbaView className="max-h-full max-w-full" fit label="" pixels={pixels.after} />
    </div>
    <div aria-hidden="true" className="absolute inset-0 grid place-items-center" data-catalogue-look-preview-before ref={before} style={{ clipPath: wipeClip(0) }}>
      <RgbaView className="max-h-full max-w-full" fit label="" pixels={pixels.before} />
    </div>
    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-white/90 shadow-[0_0_0_0.5px_rgba(0,0,0,0.35)]" ref={line} style={{ left: '0%', opacity: 0 }} />
    <span aria-hidden="true" className="pointer-events-none absolute bottom-0.5 left-0.5 rounded-full bg-[var(--bg-floating)] px-1 text-[9px] leading-3 text-secondary"
      data-catalogue-look-preview-tab ref={tab}>{PREVIEW_COPY.before}</span>
  </div>;
}

const GLYPH_SVG = { 'aria-hidden': true, className: 'h-4 w-4 shrink-0', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round', strokeWidth: 1.5, viewBox: '0 0 16 16' } as const;
const GLYPH_CHIP = 'inline-flex h-5 items-center gap-1 rounded-full border border-border bg-input px-1.5 text-[11px] tabular-nums text-secondary';

/** The crop glyph: the frame, and the product's box inside it, inset by the look's margin (3 to 6 on the 16 grid). */
function CropGlyph({ margin }: { readonly margin: number }) {
  const inset = 3 + (Math.min(0.4, Math.max(0, margin)) / 0.4) * 3;
  return <svg {...GLYPH_SVG}><rect height="13" rx="2" width="13" x="1.5" y="1.5" />
    <rect fill="currentColor" fillOpacity="0.25" height={16 - 2 * inset} rx="1" width={16 - 2 * inset} x={inset} y={inset} /></svg>;
}

/** The look's key adjustments as three small marks (background swatch, crop, shadow), beside the plain words. */
export function LookGlyphs({ settings }: { readonly settings: HandBuiltMethodSettings }) {
  const shadow = settings.shadow === 'add' || settings.shadow === 'remove' ? settings.shadow : null;
  return <span aria-hidden="true" className="inline-flex items-center gap-1" data-catalogue-look-glyphs>
    <span className={GLYPH_CHIP} data-catalogue-look-glyph="background"><span className="h-3 w-3 rounded-full border border-[var(--border-strong)]"
      style={{ backgroundColor: settings.background }} /></span>
    <span className={GLYPH_CHIP} data-catalogue-look-glyph="crop"><CropGlyph margin={settings.margin} />{Math.round(settings.margin * 1000) / 10}%</span>
    {shadow ? <span className={GLYPH_CHIP} data-catalogue-look-glyph={`shadow-${shadow}`}>
      <svg {...GLYPH_SVG}><rect height="7" rx="1.5" width="8" x="4" y="2.5" /><ellipse cx="8" cy="13" fill="currentColor" fillOpacity="0.35" rx="5" ry="1.5" stroke="none" />
        {shadow === 'remove' ? <path d="M2.5 13.5 13.5 2.5" /> : null}</svg></span> : null}
  </span>;
}

const SEGMENT = 'focus-ring control-segment inline-flex h-7 items-center justify-center border-r border-border px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-active aria-pressed:text-primary';
// A refusal's suggestions: small, rounded and quiet, so the reply line stays one line high.
const SUGGESTION = 'focus-ring -my-0.5 inline-flex h-5 items-center rounded-full border border-border px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40';
const TRACK = 'control-track inline-flex overflow-hidden rounded border border-control bg-input';

function sizeChipLabel(choice: LookSizeChoice): string {
  if (choice === 'photos') return COPY.originalSizeChip;
  const { width, height } = HAND_BUILT_SIZES[choice];
  return width === height ? COPY.squareChip(width) : COPY.portraitChip(width, height);
}

/** Under this window width the chips' row has no room for the portrait chip's numbers; the chip keeps them in its name and tooltip. */
const NARROW_CHIPS_QUERY = '(max-width: 1359px)';
function subscribeNarrowChips(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => undefined;
  const query = window.matchMedia(NARROW_CHIPS_QUERY);
  query.addEventListener?.('change', onChange);
  return () => query.removeEventListener?.('change', onChange);
}
function narrowChipsNow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(NARROW_CHIPS_QUERY).matches;
}

/** A size chip: in a narrow window the one portrait size shows as its shape alone, so the four groups stay on one row. */
function sizeChipItem(choice: LookSizeChoice, narrow: boolean, disabled: boolean) {
  const label = sizeChipLabel(choice);
  const portrait = choice !== 'photos' && HAND_BUILT_SIZES[choice].width !== HAND_BUILT_SIZES[choice].height;
  return narrow && portrait ? { value: choice, label: COPY.portraitChipShort, ariaLabel: label, tooltip: label, disabled } : { value: choice, label, disabled };
}

/** One row of one-click changes; the chosen chips always read from the look's real settings. */
function LookChips({ chips, disabled, onChip }: {
  readonly chips: CatalogueLookChips;
  readonly disabled: boolean;
  readonly onChip: (chip: LookChip) => void;
}) {
  const { view } = chips;
  const narrow = useSyncExternalStore(subscribeNarrowChips, narrowChipsNow, () => false);
  // Each group names itself in a small muted caption beside it, so the row stays one line tall. Measured at 1280x720
  // with four size chips, a Custom background and "37.5%": 1037 of 1046 px, so gaps stay 10 px.
  const caption = (text: string) => <span aria-hidden="true" className="text-[11px] text-secondary">{text}</span>;
  return <div aria-label={COPY.chipsLabel} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5" data-catalogue-look-chips role="group">
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="size">{caption(COPY.chipSizeCaption)}
      <ToggleGroup items={view.sizes.map(value => sizeChipItem(value, narrow, disabled))} label={COPY.chipSize}
        onValueChange={value => onChip({ kind: 'size', value: value as LookSizeChoice })} value={view.size ?? ''} /></div>
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="background">{caption(COPY.chipBackgroundCaption)}
      {/* A colour picked in the dialog is a third, chosen chip; White or Light grey replaces it. No picker here. */}
      <ToggleGroup items={[...LOOK_BACKGROUNDS.map(value => ({ value, label: value === '#ffffff' ? METHODS_COPY.white : METHODS_COPY.lightGrey, disabled })),
        ...(view.customBackground ? [{ value: view.customBackground, label: COPY.customBackgroundChip, ariaLabel: COPY.customBackgroundLabel(view.customBackground),
          disabled, icon: <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full border border-border" data-catalogue-look-custom-swatch
            style={{ backgroundColor: view.customBackground }} /> }] : [])]}
        label={COPY.chipBackground} onValueChange={value => onChip({ kind: 'background', value })} value={view.background ?? ''} /></div>
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="room">{caption(COPY.chipRoomCaption)}
      <div aria-label={COPY.chipRoom} className={TRACK} role="group">
        <button className={SEGMENT} data-catalogue-look-chip="less-room" disabled={disabled || !view.lessRoom}
          onClick={() => onChip({ kind: 'room', direction: -1 })} type="button">{COPY.lessRoom}</button>
        {/* The margin between the two steps, as the dialog's slider shows it; it announces with the look line, not here. */}
        <span className="inline-flex h-7 items-center border-r border-border px-1 text-[11px] tabular-nums text-secondary" data-catalogue-look-room-value>
          {COPY.roomValue(view.marginPercent)}</span>
        <button className={SEGMENT} data-catalogue-look-chip="more-room" disabled={disabled || !view.moreRoom}
          onClick={() => onChip({ kind: 'room', direction: 1 })} type="button">{COPY.moreRoom}</button>
      </div></div>
    {/* A lone toggle: pressed reads as a filled chip with a check, and the look line says "soft shadow"; off is plain and puts
        back the shadow the look had before (a removed one stays removed; the look line says so). */}
    <span className={TRACK}>
      <button aria-pressed={view.shadow} className={`${SEGMENT} gap-1`} data-catalogue-look-chip="shadow" disabled={disabled}
        onClick={() => onChip({ kind: 'shadow', on: !view.shadow })} type="button">
        {view.shadow ? <Check aria-hidden="true" className="h-3 w-3" /> : null}{COPY.softShadow}
      </button>
    </span>
  </div>;
}

// The quiet field under the panel's buttons is `LookRequestField`: beside the chips there is no room at 1280 px, and a
// row of its own would push the first tile row off a 720 px window.

/**
 * The look the project page proposes on its own: three samples before and after, the look in one line, and one
 * button that uses it on every photo. It sits under the status band on the page's own surface, not over the grid.
 */
export function CatalogueLookProposal({ project, onStarted, onAvailability, onTrying, onChange, onNotNow, suspended = false, adopt = null }: {
  readonly project: LibraryProject;
  readonly onStarted: (jobId: string) => void;
  readonly onAvailability?: (available: boolean) => void;
  readonly onTrying?: (trying: boolean) => void;
  /** Opens the full dialog on its settings step with this suggestion's samples, size and settings. */
  readonly onChange: (handoff: ProjectLookProposalHandoff) => void;
  readonly onNotNow: () => void;
  /** The full dialog is open over the page: the panel stays mounted, out of sight, so its settings and results wait for it. */
  readonly suspended?: boolean;
  /** Settings left in the dialog when it closed without saving; the panel takes them and tries them (`id` makes each one new). */
  readonly adopt?: { readonly id: number; readonly settings: HandBuiltMethodSettings } | null;
}) {
  const proposal = useCatalogueLookProposal({ project, onStarted, onAvailability, onTrying });
  const { adoptSettings } = proposal;
  useEffect(() => { if (adopt) adoptSettings(adopt.settings); },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one adoption per dialog close.
    [adopt?.id]);
  const { authoring, step, availability, ready, committing, starting, chips } = proposal;
  // The first look on a device waits on a one-time model download; say so instead of a sample count that does not move.
  const modelDownload = useObjectModelDownload();
  // The reply to the last typed change; any other change (a chip, Undo Change) makes it stale, so it goes.
  const [reply, setReply] = useState<HandBuiltLookRevision | null>(null);
  const [words, setWords] = useState('');
  const wordsRef = useRef<HTMLInputElement>(null);
  // The words clear once a change is made (typed or a suggestion) and stay for an edit after a refusal.
  const submitWords = (text: string) => {
    const result = proposal.reviseByWords(text);
    if (!result) return;
    setReply(result);
    if (result.kind !== 'refusal') setWords('');
  };
  // Called before the early return below, so the hook order never changes.
  const sampleSlots = useSampleSlots(proposal.authoring.samples.slice(0, 5));
  if (availability !== 'available') return null;
  const { samples, trials, previousTrials, trialProgress, version, documentById } = authoring;
  // After a chip change, a result counts only once it was made with the settings shown; until then the previous
  // result stays on screen, dimmed, so the panel never empties.
  const current = !chips.adjusted || chips.fresh;
  const trialFor = (id: string) => current ? trials.find(trial => trial.refId === id && !previousTrials.includes(id)) : undefined;
  const doneCount = samples.filter(id => trialFor(id)).length;
  const nextId = trialProgress !== null ? samples.find(id => !trialFor(id)) : undefined;
  const tried = chips.adjusted ? authoring.settings : version ? handBuiltSettingsOf(version) : null;
  const failedCount = samples.filter(id => { const trial = trialFor(id); return trial && trial.trial?.result.status !== 'checks-passed'; }).length;
  // The batch can be the first use of the model too (samples tried elsewhere): the download line stands in for 0 of N.
  const status = starting ? (modelDownload ? COPY.downloadingModel(modelDownload) : COPY.starting(starting.done, starting.total))
    : committing ? COPY.saving
      // Whenever the model downloads, say so: with few photos the look reads as stuck until it is in (a 3-photo project
      // sat on the too-few line with no progress for 50 s).
      : modelDownload ? COPY.downloadingModel(modelDownload)
      : step.kind === 'stuck' ? (step.reason === 'too-few' ? COPY.tooFew(authoring.suggested.length) : step.reason === 'not-tried' ? COPY.changeNotTried
        : chips.adjusted ? COPY.changeLeftChecks(failedCount) : COPY.stuck)
        : step.kind === 'sizing-fix' ? COPY.wideningMargin
          : trialProgress !== null && current ? COPY.trying(doneCount, samples.length)
            : chips.busy ? COPY.updating
              : chips.adjusted && failedCount ? COPY.changeLeftChecks(failedCount)
                : !version ? COPY.choosingSamples : null;
  const otherSizes = otherSizeCount(chips.view, authoring.sizeChoice?.kind === 'all' ? authoring.sizeChoice.otherPhotoIds.length : 0);
  const lookSize = tried ? tried.size ?? HAND_BUILT_DEFAULTS.size : null;
  // The Size chip and the summary read the same value: when the chip says the look follows the photos' size, so does the line.
  const ownSize = lookSize !== null && chips.view.size === 'photos';
  // Nothing could be tried: no empty frames and no Use button that can never turn on; Change… is the way on.
  const nothingToShow = step.kind === 'stuck' && samples.length === 0;
  // Stuck because Remove could not confirm a logo on some samples: offer keeping logos, beside Change…. Never automatic.
  const logoUncertain = step.kind === 'stuck' && tried?.logos?.policy === 'remove' && samples.some(id => {
    const result = trialFor(id)?.trial?.result;
    return result?.status === 'needs-check' && Boolean(result.receipt.failures?.includes('logo-uncertain'));
  });
  const keepLogos = () => {
    if (!proposal.canAdjust) return;
    setReply(null);
    chips.revise({ ...authoring.settings, logos: { policy: 'keep' } }, chips.view.size === 'photos');
  };
  const message = [status, proposal.note, proposal.message].filter(Boolean).join(' ');
  const lookKey = tried ? lookSummary(tried, ownSize) : '';
  const downloaded = modelDownload && modelDownload.total > 0 ? Math.min(1, Math.max(0, modelDownload.loaded / modelDownload.total)) : 0;
  const slots = sampleSlots;
  // The living preview shows the first sample whose result is on screen now.
  const previewCandidate = samples.map(trialFor).map(trial => trial?.trial?.result).map(result => result?.status === 'checks-passed' ? result.candidate : undefined).find(Boolean);
  return <section aria-labelledby="catalogue-look-proposal-title" className={`mt-1 ${suspended ? 'hidden' : 'grid'} gap-2 rounded-panel bg-panel px-3 py-2`}
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    {nothingToShow ? null : <ul aria-label={COPY.pairsLabel} className="grid min-w-0 grid-cols-3 gap-3">
      {slots.map(({ id, motion }) => {
        const trial = trialFor(id);
        const previous = !trial && chips.adjusted ? chips.lastShown.get(id) : undefined;
        return <SamplePair key={id} lookKey={lookKey} photo={documentById.get(id)} refId={id} sheen={Boolean(modelDownload)} trial={trial ?? previous} motion={motion}
          state={trial ? 'done' : id === nextId ? 'trying' : 'waiting'}
          updating={previous ? (id === nextId ? 'trying' : 'waiting') : null} />;
      })}
      {samples.length === 0 ? [0, 1, 2].map(index => <li aria-hidden="true" className="mx-auto grid w-full grid-cols-2 gap-1" key={index}
        style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
        <span className={FRAME}><SkeletonSheen index={index * 2} /></span><span className={FRAME}><SkeletonSheen index={index * 2 + 1} /></span>
      </li>) : null}
    </ul>}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <div className="flex min-w-[240px] flex-1 items-center gap-3">
      {previewCandidate ? <LookPreviewFor candidate={previewCandidate} /> : null}
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 className="text-[13px] font-medium text-primary" id="catalogue-look-proposal-title">{COPY.title}</h2>
        {tried ? <p className="text-[12px] text-primary" data-catalogue-look-proposal-summary>{plainLookSummary(tried)}</p> : null}
        {tried ? <LookGlyphs settings={tried} /> : null}
        {/* The exact size and margin, for the person who needs the numbers; closed by default so the line stays plain. */}
        {tried ? <details className="group self-baseline text-[11px] text-secondary" data-catalogue-look-proposal-details>
          <summary className="focus-ring inline-flex cursor-pointer list-none items-center gap-0.5 rounded underline decoration-dotted underline-offset-2 hover:text-primary [&::-webkit-details-marker]:hidden">
            {COPY.details}<span aria-hidden="true" className="inline-block transition-transform duration-150 group-open:rotate-90">›</span></summary>
          <span className="numeric" data-catalogue-look-proposal-exact>{lookSummary(tried, ownSize)}</span>
        </details> : null}
        {/* Beside the look line it steps back: one quiet button, so the chips' row keeps its one line at 1280 px. */}
        {chips.canUndo ? <button className={`${GHOST} -my-1 self-center`} data-catalogue-look-undo disabled={!proposal.canAdjust}
          onClick={() => { setReply(null); proposal.undoChange(); }} type="button">{COPY.undoChange}</button> : null}
        {/* One reserved line under the look: what is happening now, then what the look leaves for a check. */}
        <div className="flex min-h-4 basis-full flex-wrap items-baseline gap-x-3 text-[11px] text-secondary">
          {/* A typed change's reply leads the line; a refusal offers up to three changes that are understood as written. */}
          {/* An understood change is shown once, under the field that asked for it; here it is only announced. */}
          <p aria-live="polite" className={reply && reply.kind !== 'refusal' ? 'sr-only' : 'empty:-mr-3 text-primary'} data-catalogue-look-words-reply={reply?.kind ?? ''}>{reply?.reply}</p>
          {reply?.kind === 'refusal' ? <span aria-label={COPY.wordsSuggestionsLabel} className="flex flex-wrap gap-1" role="group">
            {reply.suggestions.slice(0, 3).map(words => <button className={SUGGESTION} data-catalogue-look-words-suggestion
              disabled={!proposal.canAdjust} key={words} onClick={() => { submitWords(words); wordsRef.current?.focus(); }} type="button">{words}</button>)}
          </span> : null}
          <p aria-live="polite" className="empty:-mr-3" role="status">{message}</p>
          {/* After the automatic sizing fix: why the products sit smaller, and the two ways back to a fuller frame. */}
          {proposal.marginWhy ? <p className="flex flex-wrap items-baseline gap-x-2" data-catalogue-look-proposal-margin-why>
            <span>{COPY.marginWidened(proposal.marginWhy.percent)}</span>
            {proposal.marginWhy.fillMore ? <button className={SUGGESTION} data-catalogue-look-proposal-fill-more disabled={!proposal.canAdjust}
              onClick={() => { setReply(null); proposal.marginWhy?.fillMore?.(); }} type="button">{COPY.fillMore}</button> : null}
            {proposal.marginWhy.smallerSize ? <button className={SUGGESTION} data-catalogue-look-proposal-smaller-size disabled={!proposal.canAdjust}
              onClick={() => { setReply(null); proposal.marginWhy?.smallerSize?.choose(); }} type="button">
              {COPY.smallerSize(sizeChipLabel(proposal.marginWhy.smallerSize.choice))}</button> : null}
          </p> : null}
          {otherSizes ? <p>{COPY.otherSizes(otherSizes)}</p> : null}
          {logoUncertain ? <p data-catalogue-look-proposal-logo-why>{COPY.keepLogosWhy}</p> : null}
        </div>
        {/* The download's progress as a hairline under its words; the words are what assistive tech reads. */}
        {modelDownload ? <span aria-hidden="true" className="relative block h-0.5 basis-full overflow-hidden rounded-full bg-[var(--border)]" data-catalogue-look-model-bar>
          <span className="absolute inset-0 origin-left bg-[var(--ask)] transition-transform duration-[240ms] ease-linear motion-reduce:transition-none"
            data-catalogue-look-model-bar-fill style={{ transform: `scaleX(${downloaded})` }} />
        </span> : null}
      </div>
      </div>
      <div className="grid shrink-0 gap-1">
        <div className="flex flex-wrap items-center gap-1">
        {nothingToShow ? null : <button className={PRIMARY} data-catalogue-look-proposal-use disabled={!ready} onClick={() => void proposal.applyToAll()} type="button">
          {COPY.applyToAll(proposal.runCount)}
        </button>}
        <button className={GHOST} data-catalogue-look-proposal-change disabled={committing} onClick={() => onChange(proposal.handoff)} type="button">
          {COPY.change}
        </button>
        {logoUncertain ? <button className={GHOST} data-catalogue-look-proposal-keep-logos disabled={!proposal.canAdjust} onClick={keepLogos} type="button">
          {COPY.keepLogos}
        </button> : null}
        <button className={GHOST} data-catalogue-look-proposal-dismiss disabled={committing} onClick={onNotNow} type="button">{COPY.notNow}</button>
        </div>
        {nothingToShow || !tried ? null : <LookRequestField echo={reply && reply.kind !== 'refusal' ? reply : null} inputRef={wordsRef}
          onSubmit={submitWords} onWords={setWords} words={words} />}
      </div>
    </div>
    {nothingToShow || !tried ? null : <LookChips chips={chips} disabled={!proposal.canAdjust}
      onChip={chip => { setReply(null); proposal.adjust(chip); }} />}
  </section>;
}

export default CatalogueLookProposal;
