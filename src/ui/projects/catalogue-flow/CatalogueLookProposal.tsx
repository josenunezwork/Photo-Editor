import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { busyRefusal } from '@/ui/primitives/busyRefusal';
import { useThrottledLiveAnnouncement } from '@/ui/hooks/useThrottledLiveAnnouncement';
import { Dialog } from '@/ui/primitives/Dialog';
import { MOTION_MS, MOTION_EASE, playLoop } from '@/ui/primitives/motion';
import { ENERGY_REST, energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { SkeletonSheen } from '@/ui/primitives/SkeletonSheen';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { hasOwnEdit } from '@/ui/projects/overview/projectOverview';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { GHOST, PRIMARY, SECONDARY, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, HAND_BUILT_DEFAULTS, HAND_BUILT_SIZES, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { RgbaView, type RgbaPixels } from '@/ui/projects/project-methods-lazy/RgbaView';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CATALOGUE_LOOK_PREVIEW_COPY as PREVIEW_COPY } from './catalogueLookPreviewCopy';
import { LOOK_BACKGROUNDS, otherSizeCount, type LookChip, type LookSizeChoice } from './catalogueLookChips';
import type { CatalogueLookChips } from './useCatalogueLookChips';
import { provideAskProjectLook } from '@/ui/automation/agentRun/creative/partner/host/askProjectLookPort';
import { BUTTON_CHIP, BUTTON_SEGMENT, SEGMENT_TRACK } from '@/ui/primitives/buttonStyles';
import { publishAskProjectStandingLook } from '@/ui/projects/askProjectStanding';
import { lookRequestRoute } from './lookRequestRoute';
import { LOOK_ACTION_COLUMN_WIDTH, LOOK_FRAME_EDGE_CSS, LOOK_STRIP_MAX_HEIGHT_CSS } from './lookProposalLayout';
import { useSampleOutlines } from './useSampleOutlines';
import { LeftAloneLine, leftAloneLineShows, type LeftAloneLineProps } from './LeftAloneLine';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';
import { useObjectModelDownload } from './useObjectModelDownload';
import { ObjectModelAsk } from '@/ui/projects/away/ObjectModelAskLine';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';
import type { ProjectLookProposalHandoff } from './useProjectLookAuthoring';

/** Display pixels per side of a pair; large enough to judge a product's framing on a 200 px frame at 2x. */
const PAIR_EDGE = 420;
const STAND_IN_COUNT = 3;

/** Stand-in photos before samples are chosen: untouched photos first, filled up with edited then rejected ones if fewer than three remain. */
export function proposalStandInPhotos(documents: readonly LibraryDocumentRef[]): readonly LibraryDocumentRef[] {
  const unedited: LibraryDocumentRef[] = [];
  const edited: LibraryDocumentRef[] = [];
  const rejected: LibraryDocumentRef[] = [];
  for (const photo of documents) {
    if (photo.source.kind === 'placeholder') continue;
    if (photo.flag === 'reject') rejected.push(photo);
    else if (hasOwnEdit(photo)) edited.push(photo);
    else unedited.push(photo);
  }
  // Spread over the set: its first three are often three shots of one thing.
  if (unedited.length >= STAND_IN_COUNT) return Array.from({ length: STAND_IN_COUNT }, (_, index) => unedited[Math.floor(index * unedited.length / STAND_IN_COUNT)]!);
  return [...unedited, ...edited, ...rejected].slice(0, STAND_IN_COUNT);
}
/** Pixels on the long side of the larger view, which fits a 1280 x 720 window beside its title bar. */
const LARGE_EDGE = 960;
// A pair is two frames of one fixed edge (`--look-frame-edge`, set on the strip from `lookProposalLayout`); in a
// column too narrow for three pairs the frames shrink together and stay square.
const PAIR = 'min-w-0 shrink grow-0 basis-[calc(2*var(--look-frame-edge)+4px)]';
/** A sample being tried on this device: unknown progress, so the light travels. */
const TRYING_ENERGY = energyView('working');
// Both frames of a pair carry the same hairline and radius, and the picture's own edge gets the hairline too, so a
// result whose background matches the panel (white on white, light grey on grey, any look in dark) still shows where
// the canvas ends, square or not.
const FRAME_LINE = 'rounded border border-[var(--border-strong)] bg-inset';
// The one row has the frame's own height, so an upright picture is held inside it by its height too.
const FRAME = `relative grid aspect-square w-full grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden ${FRAME_LINE}`;
/** An After nobody has started making: dashed is "not there yet". The photo dimmed there read as the look being a dark picture. */
const AFTER_TO_COME = 'relative block aspect-square w-full rounded border border-dashed border-control';
const PICTURE_EDGE = 'rounded-[2px] outline outline-1 outline-[var(--border-strong)]';
const CAPTION = 'pointer-events-none absolute left-1 top-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[11px] leading-4 text-secondary';

function backgroundName(settings: HandBuiltMethodSettings): string {
  const value = settings.background.toLowerCase();
  return value === '#ffffff' ? METHODS_COPY.white : value === '#f2f2f2' ? METHODS_COPY.lightGrey : settings.background.toUpperCase();
}

/**
 * The look as a person would describe it, a word or two each: background, the frame's shape, the framing, then anything
 * not left at its default. Size and margin are the Adjust row's chips; `lookSummary` keys the preview crossfade.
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
const SAMPLE_SLIDE_MS = MOTION_MS.enter;
const EASE = MOTION_EASE.settle;

/**
 * The After frame before its result exists: an empty frame to come. It never shows the photo, which under the word
 * After read as the look giving a grey backdrop. The sample being tried now adds a slow band of light; one waiting its
 * turn stays still.
 */
function WorkingAfter({ title, active }: {
  readonly title: string;
  /** False while the sample only waits its turn: no band. */
  readonly active: boolean;
}) {
  const band = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!active || reducedMotion() || typeof band.current?.animate !== 'function') return;
    // One beat of the loop tempo (playLoop's default).
    const animation = playLoop(band.current, [{ left: '-45%' }, { left: '105%' }], { easing: MOTION_EASE.ai });
    return () => { animation?.cancel(); };
  }, [active]);
  return <div aria-label={active ? COPY.afterWorking(title) : COPY.afterQueued(title)} className="absolute inset-0 overflow-hidden"
    data-catalogue-look-proposal-working={active ? 'now' : 'queued'}
    role="img">
    {active ? <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-[45%] bg-gradient-to-r from-transparent via-white/20 [:root[data-theme=light]_&]:via-black/10 to-transparent"
      ref={band} style={{ left: '-45%' }} /> : null}
  </div>;
}

/** Fades its picture in when it replaces the working view; a result already there on mount shows at once. */
function SettledAfter({ fadeIn, children }: { readonly fadeIn: boolean; readonly children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!fadeIn || reducedMotion() || typeof host.current?.animate !== 'function') return;
    host.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION_MS.arrive, easing: EASE });
  }, [fadeIn]);
  return <div className="absolute inset-0 grid grid-rows-[minmax(0,1fr)] place-items-center" ref={host}>{children}</div>;
}

/** The swap token: one result replacing another in place. */
const SWAP_MS = MOTION_MS.swap;

/**
 * When the look changes, the After result it replaces stays on top for one swap and fades out, so the tile is seen
 * turning into the new look instead of jumping. Keyed on the look line, so only a new look crossfades; the first
 * result has nothing to fade from. Without Web Animations, or under reduced motion, the new result simply shows.
 */
function useAfterCrossfade(after: RgbaPixels | undefined, lookKey: string, pending: boolean) {
  const shown = useRef<{ readonly after: RgbaPixels; readonly key: string } | null>(null);
  const [leaving, setLeaving] = useState<RgbaPixels | null>(null);
  useLayoutEffect(() => {
    const before = shown.current;
    // While the old result stands for the previous look, it still belongs to the old look's key. A frame that went
    // back to its working view has nothing to fade from: the new result fades in over that view instead.
    shown.current = after ? { after, key: pending && before ? before.key : lookKey } : null;
    if (!after || !before || before.after === after || before.key === lookKey || reducedMotion()
      || typeof Element === 'undefined' || typeof Element.prototype.animate !== 'function') return;
    setLeaving(before.after);
  }, [after, lookKey, pending]);
  return { leaving, done: () => setLeaving(null) };
}

function LeavingAfter({ pixels, label, onDone }: {
  readonly pixels: RgbaPixels;
  readonly label: string;
  readonly onDone: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const animation = host.current?.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: SWAP_MS, easing: MOTION_EASE.out, fill: 'forwards' });
    if (!animation) { onDone(); return; }
    animation.onfinish = onDone;
    return () => animation.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one fade per leaving result.
  }, [pixels]);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center" data-catalogue-look-proposal-leaving ref={host}>
    <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={label} pixels={pixels} />
  </div>;
}

const samplePixels = (candidate: LocalMethodCandidate, maxEdge: number) => prepareMethodComparison(candidate, maxEdge, undefined, false).whole;

/** The picture a sample can be judged by: its result, or the draft of one that did not pass. */
function sampleCandidate(trial: ProjectSampleTrial | undefined): LocalMethodCandidate | undefined {
  const result = trial?.trial?.result;
  return result?.status === 'checks-passed' ? result.candidate : result?.draft;
}

export function SamplePair({ refId, photo, trial, state, updating = null, motion = null, lookKey = '', sheen = false, onEnlarge }: {
  readonly refId: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly trial: ProjectSampleTrial | undefined;
  readonly state: 'waiting' | 'trying' | 'done';
  /**
   * `trial` is the result of the look before a change. It stays on screen exactly as it was made, named as the previous
   * look, until the new one arrives: a recoloured stand-in would show a product no look gives.
   */
  readonly updating?: 'trying' | 'waiting' | null;
  /** A replaced sample slides out before its replacement slides in. */
  readonly motion?: 'leaving' | 'entering' | null;
  /** The look line the shown result stands for; a new one crossfades the After frame. */
  readonly lookKey?: string;
  /** The look model is downloading: the house sheen sits over an After frame that has no result yet. */
  readonly sheen?: boolean;
  readonly onEnlarge: () => void;
}) {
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
  const candidate = sampleCandidate(trial);
  const pending = updating !== null;
  const pixels = useMemo(() => candidate ? samplePixels(candidate, PAIR_EDGE) : null, [candidate]);
  const reason = trial && !passed ? trial.reason ?? METHODS_COPY.noSampleResult : null;
  const trying = (state === 'trying' && !trial) || updating === 'trying';
  // A result that arrives while this pair is on screen fades in over the working view; one already there does not.
  const sawWorking = useRef(false);
  if (!pixels && !trial) sawWorking.current = true;
  const crossfade = useAfterCrossfade(pixels?.after, lookKey, pending);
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
    <figure className={pixels || trial ? FRAME : `${AFTER_TO_COME} overflow-hidden`}>
      {pixels ? <SettledAfter fadeIn={sawWorking.current}><RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={pending ? COPY.previous(title) : COPY.after(title)} pixels={pixels.after} /></SettledAfter>
        : trial ? <p className="px-1 text-center text-[11px] text-secondary">{METHODS_COPY.noSampleResult}</p>
          : <WorkingAfter active={trying} title={title} />}
      {pixels && crossfade.leaving ? <LeavingAfter label="" onDone={crossfade.done} pixels={crossfade.leaving} /> : null}
      {sheen && !pixels && !trial ? <SkeletonSheen index={1} /> : null}
      <figcaption className={CAPTION}>{pending ? COPY.previousLook : METHODS_COPY.after}</figcaption>
      {updating ? <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[11px] leading-4 text-secondary"
        data-catalogue-look-proposal-sample-updating={updating}>{updating === 'trying' ? COPY.sampleUpdating : COPY.waiting}</span> : null}
    </figure>
    </div>
  </>;
  return <li className={`grid content-start gap-1 ${PAIR}`} data-catalogue-look-proposal-sample={refId} ref={item}
    data-catalogue-look-proposal-sample-motion={motion ?? undefined}
    data-catalogue-look-proposal-sample-state={updating ? 'updating' : trial ? (passed ? 'passed' : 'failed') : state}>
    {pixels ? <button aria-label={COPY.enlarge(title)} className="focus-ring grid grid-cols-2 gap-1 rounded text-left"
      data-catalogue-look-proposal-enlarge onClick={onEnlarge} type="button">{frames}</button>
      : <div className="grid grid-cols-2 gap-1">{frames}</div>}
    {/* The reason is the useful part: a long file name takes the ellipsis on its own line, the reason is shown in full. */}
    <p className="min-w-0 truncate text-[11px] text-secondary" title={reason ? COPY.trialFailed(title, reason) : title}>{title}</p>
    {reason && !updating ? <p className="min-w-0 break-words text-[11px] text-secondary" data-catalogue-look-proposal-reason>{reason}</p> : null}
  </li>;
}

/** One sample's before and after at a size that shows the product's edge and margin; steps through the other samples that have a picture. */
function LargePair({ samples, currentId, onShow, onClose }: {
  readonly samples: readonly { readonly id: string; readonly title: string; readonly candidate: LocalMethodCandidate; /** The result is of the look before a change. */ readonly previous: boolean }[];
  readonly currentId: string;
  readonly onShow: (id: string) => void;
  readonly onClose: () => void;
}) {
  const index = samples.findIndex(sample => sample.id === currentId);
  const { candidate, title, previous } = samples[index]!;
  const pixels = useMemo(() => samplePixels(candidate, LARGE_EDGE), [candidate]);
  // Wraps at both ends, so neither button ever goes dead under the pointer or the focus.
  const step = (by: 1 | -1) => onShow(samples[(index + by + samples.length) % samples.length]!.id);
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      stepRef.current(event.key === 'ArrowRight' ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return <Dialog open title={COPY.largeTitle(title)} onOpenChange={open => { if (!open) onClose(); }}
    surfaceWidthClass="w-[min(1000px,calc(100vw-24px))]">
    <div className="grid grid-cols-2 gap-2" data-catalogue-look-proposal-large>
      <figure className={`relative grid place-items-center overflow-hidden ${FRAME_LINE}`}>
        <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={COPY.before(title)} pixels={pixels.before} />
        <figcaption className={CAPTION}>{METHODS_COPY.before}</figcaption>
      </figure>
      <figure className={`relative grid place-items-center overflow-hidden ${FRAME_LINE}`}>
        <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}`} fit label={previous ? COPY.previous(title) : COPY.after(title)} pixels={pixels.after} />
        <figcaption className={CAPTION}>{previous ? COPY.previousLook : METHODS_COPY.after}</figcaption>
      </figure>
    </div>
    {samples.length > 1 ? <div className="mt-2 flex items-center justify-center gap-2" data-catalogue-look-proposal-large-steps>
      <button className={GHOST} onClick={() => step(-1)} type="button"><ChevronLeft aria-hidden="true" className="h-4 w-4" />{COPY.largePrevious}</button>
      <span className="text-[12px] tabular-nums text-secondary" role="status">{COPY.largePosition(index + 1, samples.length)}</span>
      <button className={GHOST} onClick={() => step(1)} type="button">{COPY.largeNext}<ChevronRight aria-hidden="true" className="h-4 w-4" /></button>
    </div> : null}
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

const WIPE_MS = MOTION_MS.swap;
const WIPE_KEY_STEP = 10;

/** `inset` hides the right part of the Before layer, so it shows from the left edge to `percent`. */
const wipeClip = (percent: number) => `inset(0 ${100 - percent}% 0 0)`;

/**
 * A small living preview of the look on the first sample that passed: it rests on After, and its tab says so; pointer x
 * (or the arrow keys, once focused) wipes Before across it. Nothing moves at rest; the wipe follows the pointer
 * directly and eases back in 160 ms when it leaves. A slider, so the keyboard has the same path as the pointer.
 * The strip shows its three pairs instead; Ask's project row is where this is drawn.
 */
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
    if (tab.current) {
      // One small tab names the version filling the frame; part-way across neither does, and the line says so.
      tab.current.style.transition = `opacity ${WIPE_MS}ms ${EASE}`;
      tab.current.style.opacity = value > 6 && value < 94 ? '0' : '1';
      tab.current.textContent = value > 50 ? PREVIEW_COPY.before : PREVIEW_COPY.after;
    }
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
    <span aria-hidden="true" className="pointer-events-none absolute bottom-0.5 left-0.5 rounded-full bg-[var(--bg-floating)] px-1.5 text-[11px] leading-3 text-secondary"
      data-catalogue-look-preview-tab ref={tab}>{PREVIEW_COPY.after}</span>
  </div>;
}

// The ways back from a widened margin: small, rounded and quiet, so the status line stays one line high.
const SUGGESTION = BUTTON_CHIP;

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
      <div aria-label={COPY.chipRoom} className={SEGMENT_TRACK} role="group">
        <button className={BUTTON_SEGMENT} data-catalogue-look-chip="less-room" disabled={disabled || !view.lessRoom}
          onClick={() => onChip({ kind: 'room', direction: -1 })} type="button">{COPY.lessRoom}</button>
        {/* The margin between the two steps, as the dialog's slider shows it; it announces with the look line, not here. */}
        <span className="inline-flex h-6 items-center px-1.5 text-[11px] tabular-nums text-secondary" data-catalogue-look-room-value>
          {COPY.roomValue(view.marginPercent)}</span>
        <button className={BUTTON_SEGMENT} data-catalogue-look-chip="more-room" disabled={disabled || !view.moreRoom}
          onClick={() => onChip({ kind: 'room', direction: 1 })} type="button">{COPY.moreRoom}</button>
      </div></div>
    {/* A lone toggle: pressed reads as a filled chip with a check, and the look line says "soft shadow"; off is plain and puts
        back the shadow the look had before (a removed one stays removed; the look line says so). */}
    <span className={SEGMENT_TRACK}>
      <button aria-pressed={view.shadow} className={BUTTON_SEGMENT} data-catalogue-look-chip="shadow" disabled={disabled}
        onClick={() => onChip({ kind: 'shadow', on: !view.shadow })} type="button">
        {view.shadow ? <Check aria-hidden="true" className="h-3.5 w-3.5" /> : null}{COPY.softShadow}
      </button>
    </span>
  </div>;
}

/**
 * The look the project page proposes on its own, as one strip: three samples before and after on the left; on the
 * right the look in one line and one button that uses it on every photo. It has no text field: Ask is where a
 * change is typed. The one-click changes wait behind Adjust, as a second row.
 */
export function CatalogueLookProposal({ project, onStarted, onAvailability, onTrying, onChangeWithAsk, onMakeShopReady, onNotNow, suspended = false, resting = false, adopt = null, leftAloneCount = 0, inStripLine = null, leftAloneIds, onLookUsed, modelReady, modelQuestion = null, quiet = false }: {
  /** Photos are selected and the selection bar holds the page's filled button, so this strip's takes the quiet fill. */
  readonly quiet?: boolean;
  readonly project: LibraryProject;
  readonly onStarted: (jobId: string) => void;
  readonly onAvailability?: (available: boolean) => void;
  readonly onTrying?: (trying: boolean) => void;
  /** The object model may be fetched: see `CatalogueLookProposalHost.modelReady`. */
  readonly modelReady?: boolean;
  /** The page's own question about that download. It sits where the look's button will be, so the card asks for what it needs. */
  readonly modelQuestion?: ReactNode;
  /** Opened the Looks dialog from the strip's "Change…"; the strip no longer calls it (the header's "Looks…" opens the dialog). */
  readonly onChange?: (handoff: ProjectLookProposalHandoff) => void;
  /** Opens Ask with focus in its box and this look attached. Without it the strip offers no Change button. */
  readonly onChangeWithAsk?: (handoff: ProjectLookProposalHandoff) => void;
  /** Runs on-device Make Shop-Ready across the project when the person does not want to wait on the look model download. */
  readonly onMakeShopReady?: (opener: HTMLElement) => void;
  readonly onNotNow: () => void;
  /** The full dialog is open over the page: the panel stays mounted, out of sight, so its settings and results wait for it. */
  readonly suspended?: boolean;
  /** Ask is working on this project's photos: nothing is tried here meanwhile. */
  readonly resting?: boolean;
  /** Settings left in the dialog when it closed without saving; the panel takes them and tries them (`id` makes each one new). */
  readonly adopt?: { readonly id: number; readonly settings: HandBuiltMethodSettings } | null;
  /** Photos the person left out of this look. The primary then counts only the photos it runs on and drops "All". */
  readonly leftAloneCount?: number;
  /** The left-alone line drawn in place of the small line under the primary, for a window too short to give it its own row. */
  readonly inStripLine?: Omit<LeftAloneLineProps, 'variant'> | null;
  /** The photos left alone, handed to the run so it skips them (see `CatalogueLookProposalHost`). */
  readonly leftAloneIds?: ReadonlySet<string>;
  readonly onLookUsed?: (lookMethodId: string) => void;
}) {
  const proposal = useCatalogueLookProposal({ project, onStarted, onAvailability, onTrying, leftAloneIds, onLookUsed, suspended, resting, ...(modelReady === undefined ? {} : { modelReady }) });
  const { adoptSettings } = proposal;
  useEffect(() => { if (adopt) adoptSettings(adopt.settings); },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one adoption per dialog close.
    [adopt?.id]);
  const { authoring, step, availability, ready, committing, starting, chips } = proposal;
  const { waitsForModel } = proposal;
  const outlines = useSampleOutlines(project, proposal, quiet);
  // A press refused for want of the model is asked about here, unless the page's question is already asking.
  const asksForModel = proposal.asksForModel && !waitsForModel;
  // The first look on a device waits on a one-time model download; say so instead of a sample count that does not move.
  const modelDownload = useObjectModelDownload();
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [largeId, setLargeId] = useState<string | null>(null);
  const adjustId = useId();
  // The first tries can widen the margin by themselves. The look is put into words only once they have ended (or
  // the person changed it), so the line never rewrites itself from "Tight framing" to "Roomy framing".
  const [settled, setSettled] = useState(false);
  const settlesNow = availability === 'available' && (chips.adjusted || step.kind === 'ready' || step.kind === 'stuck');
  useEffect(() => {
    if (settlesNow) setSettled(true);
    else if (!authoring.version && !chips.adjusted) setSettled(false);
  }, [settlesNow, authoring.version, chips.adjusted]);
  // Project Ask reaches the look through this port: look words typed there revise this look, on this device, instead
  // of becoming a set request. Without it every look word made set drafts and folded the proposal away. The port reads
  // the newest render through the ref, so it is given once per project and never while no look applies.
  const askLook = useRef({ proposal, shown: null as HandBuiltMethodSettings | null });
  useEffect(() => availability !== 'available' ? undefined : provideAskProjectLook({
    projectId: project.id,
    route: words => {
      const { proposal: now } = askLook.current;
      return now.canAdjust ? lookRequestRoute({ words, look: { settings: now.authoring.settings, photoSize: now.authoring.photoDefaults.size,
        sampleCount: now.authoring.samples.length } }) : null;
    },
    revise: revision => {
      const { proposal: now } = askLook.current;
      return Boolean(now.canAdjust && now.chips.revise(revision.settings, revision.followsPhotos));
    },
    summary: () => askLook.current.shown ? plainLookSummary(askLook.current.shown) : null,
  }), [availability, project.id]);
  // The same look, as project Ask's rest state shows it (one row and the strip's own primary). Published after every
  // render and compared there, because the settled look is only known below the early return.
  useEffect(() => {
    const { proposal: now, shown: look } = askLook.current;
    // A look that would run on no photo has no primary here, so Ask is told of none and cannot offer one either.
    publishAskProjectStandingLook(project.id, availability === 'available' && look && now.runCount > 0 ? { summary: plainLookSummary(look), settings: look,
      photoCount: now.runCount, photoTotal: now.runCount + leftAloneCount, ready: now.ready, apply: () => { void askLook.current.proposal.applyToAll(); } } : null);
  });
  useEffect(() => () => publishAskProjectStandingLook(project.id, null), [project.id]);
  // Called before the early return below, so the hook order never changes.
  const sampleSlots = useSampleSlots(proposal.authoring.samples.slice(0, 5));
  const { samples, trials, previousTrials, trialProgress, version, documentById } = authoring;
  // After a chip change, a result counts only once it was made with the settings shown; until then the previous
  // result stays on screen unaltered, named as the previous look, so the panel never empties.
  const current = !chips.adjusted || chips.fresh;
  // A sample refused for enlarging its product while the automatic sizing fix is still to come is retried, so it
  // shows as waiting for that retry, not as a failure the person must act on.
  const trialFor = (id: string) => current ? trials.find(trial => trial.refId === id && !previousTrials.includes(id)
    && !(proposal.sizingFixAhead && trial.enlargementFraming)) : undefined;
  const previousFor = (id: string) => !trialFor(id) && chips.adjusted ? chips.lastShown.get(id) : undefined;
  // Exactly the pairs on screen that can be opened; one that loses its picture leaves the larger view too.
  const largeSamples = largeId === null ? [] : sampleSlots.flatMap(({ id }) => {
    const now = trialFor(id);
    const candidate = sampleCandidate(now ?? previousFor(id));
    return candidate ? [{ id, candidate, title: documentById.get(id)?.title ?? id, previous: !now }] : [];
  });
  const largeShown = largeSamples.some(sample => sample.id === largeId) ? largeId : null;
  // Forgotten once closed that way, so a later result for the same sample does not open the view by itself.
  useEffect(() => { if (largeId !== null && largeShown === null) setLargeId(null); }, [largeId, largeShown]);
  const doneCount = samples.filter(id => trialFor(id)).length;
  const nextId = trialProgress !== null ? samples.find(id => !trialFor(id)) : undefined;
  const tried = chips.adjusted ? authoring.settings : version ? handBuiltSettingsOf(version) : null;
  // The look in words, and the changes to it, once its framing has settled.
  const shown = settled || settlesNow ? tried : null;
  const failedCount = samples.filter(id => { const trial = trialFor(id); return trial && trial.trial?.result.status !== 'checks-passed'; }).length;
  // The batch can be the first use of the model too (samples tried elsewhere): the download line stands in for 0 of N.
  const status = starting ? (modelDownload ? COPY.downloadingModel(modelDownload) : COPY.starting(starting.done, starting.total))
    : committing ? COPY.saving
      // Whenever the model downloads, say so: with few photos the look reads as stuck until it is in (a 3-photo project
      // sat on the too-few line with no progress for 50 s).
      : asksForModel ? null
      : modelDownload ? COPY.downloadingModel(modelDownload)
      // Without the model nothing happens here: `modelQuestion` says why and holds the one button.
      : waitsForModel ? null
      : step.kind === 'stuck' ? (step.reason === 'too-few' ? outlines ? `${COPY.found(authoring.suggested.length)} ${outlines.line}` : COPY.tooFew(authoring.suggested.length) : step.reason === 'not-tried' ? COPY.changeNotTried
        : chips.adjusted ? COPY.changeLeftChecks(failedCount) : outlines ? `${COPY.notPassed(failedCount)} ${outlines.line}` : COPY.stuck(failedCount))
        : step.kind === 'sizing-fix' ? COPY.wideningMargin
          : trialProgress !== null && current ? COPY.trying(doneCount, samples.length)
            : chips.busy ? COPY.updating
              : chips.adjusted && failedCount ? COPY.changeLeftChecks(failedCount)
                : !version ? COPY.choosingSamples : null;
  const message = [status, proposal.note, proposal.message].filter(Boolean).join(' ');
  const downloaded = modelDownload && modelDownload.total > 0 ? Math.min(1, Math.max(0, modelDownload.loaded / modelDownload.total)) : 0;
  const livePhase = availability !== 'available' ? 'unavailable'
    : modelDownload ? 'downloading'
      : starting ? 'starting'
        : committing ? 'saving'
          : waitsForModel ? 'waiting-for-model'
            : step.kind === 'stuck' ? 'stuck'
              : step.kind === 'sizing-fix' ? 'sizing-fix'
                : trialProgress !== null && current ? 'trying'
                  : chips.busy ? 'updating'
                    : !version ? 'choosing' : 'ready';
  const liveProgress = livePhase === 'downloading' ? (modelDownload && modelDownload.total > 0 ? downloaded : null)
    : livePhase === 'starting' && starting && starting.total > 0 ? starting.done / starting.total
      : livePhase === 'trying' && samples.length > 0 ? doneCount / samples.length : null;
  const liveAnnouncement = useThrottledLiveAnnouncement({
    phase: livePhase,
    text: availability === 'available' ? message : '',
    progress: liveProgress,
    throttle: livePhase === 'downloading' || livePhase === 'starting' || livePhase === 'trying',
  });
  if (availability !== 'available') return null;
  askLook.current = { proposal, shown };
  const otherSizes = otherSizeCount(chips.view, authoring.sizeChoice?.kind === 'all' ? authoring.sizeChoice.otherPhotoIds.length : 0);
  const lookSize = tried ? tried.size ?? HAND_BUILT_DEFAULTS.size : null;
  // The Size chip and the summary read the same value: when the chip says the look follows the photos' size, so does the line.
  const ownSize = lookSize !== null && chips.view.size === 'photos';
  // Nothing could be tried: no empty frames and no Use button that can never turn on; the header's Looks… is the way on.
  const nothingToShow = step.kind === 'stuck' && samples.length === 0;
  // Stuck because Remove could not confirm a logo on some samples: offer keeping logos. Never automatic.
  const logoUncertain = step.kind === 'stuck' && tried?.logos?.policy === 'remove' && samples.some(id => {
    const result = trialFor(id)?.trial?.result;
    return result?.status === 'needs-check' && Boolean(result.receipt.failures?.includes('logo-uncertain'));
  });
  const keepLogos = () => {
    if (!proposal.canAdjust) return;
    chips.revise({ ...authoring.settings, logos: { policy: 'keep' } }, chips.view.size === 'photos');
  };
  // Held while the look is being saved, else until the samples' first try settles (`canAdjust` in useCatalogueLookProposal).
  const holdAdjust = !proposal.canAdjust;
  const adjustReason = holdAdjust ? (committing ? COPY.adjustWaitSaving : COPY.adjustWaitSamples) : undefined;
  const lookKey = tried ? lookSummary(tried, ownSize) : '';
  const adjustable = shown !== null && !nothingToShow && !waitsForModel;
  // Under Adjust, at the end of its row, once that row can open; with no Adjust it stays in the quiet row so Ask is never out of reach.
  const changeWithAskButton = onChangeWithAsk ? <button aria-disabled={committing || undefined} className={GHOST} data-catalogue-look-proposal-change-with-ask
    onClick={() => { if (!committing) onChangeWithAsk(proposal.handoff); }} type="button">{COPY.describeChangeInAsk}</button> : null;
  // Every photo left alone: no primary, because it would start a run on nothing.
  const nothingToRun = proposal.runCount === 0;
  const stuckHeld = !ready && step.kind === 'stuck';
  return <section aria-labelledby="catalogue-look-proposal-title" className={`mt-2 ${suspended ? 'hidden' : 'grid'} gap-2 rounded-panel bg-panel px-3 py-2 [container-type:inline-size]`}
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    {/* One row while the panel itself is wide enough (LOOK_ONE_ROW_MIN_WIDTH = 796 px), never taller than the layout's limit.
        Narrower, by the window or by Ask open beside the page, the column wraps under the pairs so thumbnails never crush. */}
    <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2 [@container_(min-width:796px)]:max-h-[var(--look-strip-max)] [@container_(min-width:796px)]:overflow-y-auto" data-catalogue-look-proposal-strip
      style={{ '--look-action-w': `${LOOK_ACTION_COLUMN_WIDTH}px`, '--look-strip-max': LOOK_STRIP_MAX_HEIGHT_CSS, '--look-frame-edge': LOOK_FRAME_EDGE_CSS } as CSSProperties}>
    {nothingToShow ? null : <ul aria-label={COPY.pairsLabel} className="flex min-w-0 flex-[1_1_480px] gap-3">
      {sampleSlots.map(({ id, motion }) => {
        const made = trialFor(id);
        // While the question about the download stands, a sample without a picture is one to come, not one without a result.
        const trial = waitsForModel && !sampleCandidate(made) ? undefined : made;
        const previous = previousFor(id);
        return <SamplePair key={id} lookKey={lookKey} photo={documentById.get(id)} refId={id} sheen={Boolean(modelDownload)} trial={trial ?? previous} motion={motion} onEnlarge={() => setLargeId(id)}
          state={trial ? 'done' : id === nextId || step.kind === 'sizing-fix' ? 'trying' : 'waiting'}
          updating={previous ? (id === nextId ? 'trying' : 'waiting') : null} />;
      })}
      {/* Until samples are chosen the first untouched photos stand in, so the strip never opens as a row of black boxes or shows already-edited work under Before. After
          sweeps only while something is being made; waiting for the person's answer to the download it is a pair to come. */}
      {samples.length > 0 ? null : proposalStandInPhotos(project.documents).map((photo, index) => <li aria-hidden="true"
        className={`grid grid-cols-2 gap-1 ${PAIR}`} data-catalogue-look-proposal-stand-in key={photo.id}>
        <span className={FRAME}><LibraryThumbnailImage alt="" className="absolute inset-0 m-auto h-full w-full object-contain" fallback={null}
          value={photo.thumbnail} wrapperClassName="absolute inset-0" /><span className={CAPTION}>{METHODS_COPY.before}</span></span>
        {waitsForModel ? <span className={AFTER_TO_COME} data-catalogue-look-proposal-after-to-come><span className={CAPTION}>{METHODS_COPY.after}</span></span>
          : <span className={FRAME}><SkeletonSheen index={index} /></span>}
      </li>)}
    </ul>}
    <div className="grid w-full max-w-full shrink-0 content-start gap-1 [@container_(min-width:796px)]:w-[var(--look-action-w)]" data-catalogue-look-proposal-actions>
      <h2 className="text-[13px] font-medium text-primary" id="catalogue-look-proposal-title">{COPY.title}</h2>
      {/* The look's line keeps its height before the look has words, so the photos under the strip do not step down
          when they arrive. Waiting for the download's answer there are none to come, and a held line reads as a hole. */}
      {nothingToShow ? null : <div className={`flex ${waitsForModel ? '' : 'min-h-[18px]'} min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5`} data-catalogue-look-proposal-summary-line>
        {shown ? <p className="min-w-0 text-[12px] leading-[18px] text-primary" data-catalogue-look-proposal-summary>{plainLookSummary(shown)}</p> : null}
        {chips.canUndo ? <button className={TEXT_LINK} data-catalogue-look-undo
          {...busyRefusal(holdAdjust, () => proposal.undoChange(), adjustReason)} type="button">{COPY.undoChange}</button> : null}
      </div>}
      {/* One reserved line under the look: what is happening now, then what the look leaves for a check. */}
      <div className={`flex ${waitsForModel ? '' : 'min-h-4'} flex-wrap items-baseline gap-x-3 text-[11px] text-secondary`}>
        <p className="empty:-mr-3">{message}</p>
        <span aria-atomic="true" aria-live="polite" className="sr-only" role="status">{liveAnnouncement}</span>
        {/* After the automatic sizing fix: why the products sit smaller, and the two ways back to a fuller frame. */}
        {proposal.marginWhy ? <p className="flex flex-wrap items-baseline gap-x-2" data-catalogue-look-proposal-margin-why>
          <span>{COPY.marginWidened(proposal.marginWhy.percent)}</span>
          {proposal.marginWhy.fillMore ? <button className={SUGGESTION} data-catalogue-look-proposal-fill-more
            {...busyRefusal(holdAdjust, () => proposal.marginWhy?.fillMore?.(), adjustReason)} type="button">{COPY.fillMore}</button> : null}
          {proposal.marginWhy.smallerSize ? <button className={SUGGESTION} data-catalogue-look-proposal-smaller-size
            {...busyRefusal(holdAdjust, () => proposal.marginWhy?.smallerSize?.choose(), adjustReason)} type="button">
            {COPY.smallerSize(sizeChipLabel(proposal.marginWhy.smallerSize.choice))}</button> : null}
        </p> : null}
        {otherSizes && lookSize ? <p>{COPY.otherSizes(otherSizes, lookSize.width, lookSize.height)}</p> : null}
        {/* The way out sits after its own reason, so the quiet row under the primary keeps to one line. */}
        {logoUncertain ? <p data-catalogue-look-proposal-logo-why>{COPY.keepLogosWhy}{' '}
          <button className={TEXT_LINK} data-catalogue-look-proposal-keep-logos {...busyRefusal(holdAdjust, keepLogos, adjustReason)} type="button">
            {COPY.keepLogos}
          </button></p> : null}
      </div>
      {(() => {
        const modelRowClass = 'mb-1 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] leading-4 text-secondary [&>[data-object-model-ask]]:contents';
        const shopReadyButton = onMakeShopReady ? <button className={SECONDARY} data-catalogue-look-proposal-shop-ready
          disabled={committing} onClick={event => onMakeShopReady(event.currentTarget)} type="button">{COPY.makeShopReady}</button> : null;
        return <>
          {waitsForModel && modelQuestion ? <div className={modelRowClass} data-catalogue-look-proposal-model-question>{modelQuestion}{shopReadyButton}</div> : null}
          {asksForModel
            ? <div className={modelRowClass}>
              <ObjectModelAsk quiet={quiet} onNotNow={() => proposal.goOnAfterModelAsk(true)} onReady={() => proposal.goOnAfterModelAsk(false)} />
              {shopReadyButton}
            </div>
            : proposal.appliesWithoutModel && !waitsForModel ? <p className="text-[11px] leading-4 text-secondary" role="status">{OBJECT_MODEL_ASK_COPY.applyWithout}</p> : null}
        </>;
      })()}
      {/* The download's progress as a hairline under its words; the words are what assistive tech reads. */}
      {modelDownload && !asksForModel ? <span aria-hidden="true" className="relative block h-0.5 overflow-hidden rounded-full bg-[var(--border)]" data-catalogue-look-model-bar>
        <span className="absolute inset-0 origin-left bg-[var(--ask)] transition-transform duration-[var(--motion-base)] ease-pro motion-reduce:transition-none"
          data-catalogue-look-model-bar-fill style={{ transform: `scaleX(${downloaded})` }} />
      </span> : null}
      {/* Samples that did not pass hold the button with its reason (title and refused press), never a silent dead button. */}
      {/* While `modelQuestion` asks for the download, its button is the one next step, so this one is not drawn. */}
      {outlines?.button}
      {nothingToShow || nothingToRun || waitsForModel || asksForModel || outlines ? null : <button className={`${quiet ? SECONDARY : PRIMARY} w-full`} data-catalogue-look-proposal-use disabled={!ready && !stuckHeld}
        {...busyRefusal(stuckHeld, () => void proposal.applyToAll(), stuckHeld ? COPY.stuck(failedCount) : undefined)} type="button">
        {proposal.pressed ? COPY.applyTo(proposal.pressed.run, proposal.pressed.total) : COPY.applyTo(proposal.runCount, proposal.runCount + leftAloneCount)}
      </button>}
      {nothingToShow ? null : inStripLine && leftAloneLineShows(inStripLine) ? <LeftAloneLine {...inStripLine} variant="in-strip" />
        : nothingToRun || waitsForModel ? null : <p className="text-[11px] leading-4 text-secondary" data-catalogue-look-proposal-until-kept>{COPY.untilKept}</p>}
      {/* The filled primary stands alone; the quieter choices share one row under it, Not Now at its right end. */}
      <div className="-mx-3 flex flex-wrap items-center gap-x-1">
        {adjustable ? null : changeWithAskButton}
        {/* The one-click changes and the exact numbers, closed until asked for, so the strip stays one row. */}
        {!nothingToShow && adjustable ? <button aria-controls={adjustId} aria-expanded={adjustOpen} className={GHOST}
          data-catalogue-look-adjust onClick={() => setAdjustOpen(open => !open)} type="button">
          {COPY.adjust}<ChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform duration-150 motion-reduce:transition-none ${adjustOpen ? 'rotate-90' : ''}`} /></button> : null}
        <button className={`${GHOST} ml-auto`} data-catalogue-look-proposal-dismiss disabled={committing} onClick={onNotNow} type="button">{COPY.notNow}</button>
      </div>
    </div>
    </div>
    {outlines?.dialog}
    {largeShown !== null ? <LargePair currentId={largeShown} onClose={() => setLargeId(null)} onShow={setLargeId} samples={largeSamples} /> : null}
    {adjustable && adjustOpen ? <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-border pt-2" data-catalogue-look-adjust-row id={adjustId}>
      <LookChips chips={chips} disabled={!proposal.canAdjust} onChip={chip => proposal.adjust(chip)} />
      {changeWithAskButton ? <span className="ml-auto">{changeWithAskButton}</span> : null}
    </div> : null}
  </section>;
}

export default CatalogueLookProposal;
