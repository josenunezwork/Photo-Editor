import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Check } from 'lucide-react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { Dialog } from '@/ui/primitives/Dialog';
import { ENERGY_REST, energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import type { ProjectMethodSubjectFraming } from '@/lib/library/projectPhotoPrepSubject';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, HAND_BUILT_DEFAULTS, HAND_BUILT_SIZES, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { RgbaView } from '@/ui/projects/project-methods-lazy/RgbaView';
import type { HandBuiltLookRevision } from '@/ui/projects/project-methods-lazy/handBuiltLookWords';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { LOOK_BACKGROUNDS, otherSizeCount, type LookChip, type LookSizeChoice } from './catalogueLookChips';
import type { CatalogueLookChips } from './useCatalogueLookChips';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';
import { useObjectModelDownload } from './useObjectModelDownload';
import type { ProjectLookProposalHandoff } from './useProjectLookAuthoring';

/** Display pixels per side of a pair; large enough to judge a product's framing on a 200 px frame at 2x. */
const PAIR_EDGE = 420;
/** Pixels on the long side of the larger view, which fits a 1280 x 720 window beside its title bar. */
const LARGE_EDGE = 960;
// A frame is half its pair's column, capped by the window height so one full tile row stays visible under the panel
// at 1280 x 720; the pair never grows past two frames of the cap.
const FRAME_CAP = 'clamp(120px,20vh,210px)';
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
 * The look as a person would describe it: background, the frame's shape, how much of the frame the product fills, then anything
 * not left at its default. Exact pixels and the margin percentage stay in `lookSummary`, shown under Details.
 */
export function plainLookSummary(settings: HandBuiltMethodSettings, ownSize = false): string {
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  // Original Size still gives every photo one frame, the samples' size, so the line names that frame's shape.
  const shape = width === height ? COPY.plainSquare : width < height ? COPY.plainPortrait : COPY.plainLandscape;
  return COPY.summary([
    COPY.background(backgroundName(settings)),
    ownSize ? COPY.plainSampleShape(shape) : shape,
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
 * The After frame before its result exists: the photo itself, dimmed, under a slow band of light, so the wait shows
 * the sample being worked on instead of an empty box. Once the on-device subject check has found the product, that
 * region is lifted out of the dimmed photo (its real bounds, not a guess), which is the first thing the look does.
 */
function WorkingAfter({ photo, subject, title, active }: {
  readonly photo: LibraryDocumentRef | undefined;
  readonly subject: ProjectMethodSubjectFraming | undefined;
  readonly title: string;
  /** False while the sample only waits its turn: the photo stays dimmed and still, with no band. */
  readonly active: boolean;
}) {
  const band = useRef<HTMLSpanElement>(null);
  const lifted = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!active || reducedMotion() || typeof band.current?.animate !== 'function') return;
    const animation = band.current.animate([{ left: '-45%' }, { left: '105%' }], { duration: 2400, iterations: Infinity, easing: 'ease-in-out' });
    return () => animation.cancel();
  }, [active]);
  const hasSubject = Boolean(subject);
  useLayoutEffect(() => {
    if (!hasSubject || reducedMotion() || typeof lifted.current?.animate !== 'function') return;
    lifted.current.animate([{ opacity: 0, transform: 'scale(1)' }, { opacity: 1, transform: 'scale(1.04)' }], { duration: 420, easing: EASE, fill: 'forwards' });
  }, [hasSubject]);
  const size = subject?.sourceSize ?? (photo && photo.width > 0 && photo.height > 0 ? { width: photo.width, height: photo.height } : null);
  // The box takes the photo's own shape, so the subject's bounds map onto it in plain percentages.
  const box = size ? { aspectRatio: `${size.width} / ${size.height}`, ...(size.width >= size.height ? { width: '100%' } : { height: '100%' }) } : { width: '100%', height: '100%' };
  const inset = subject ? (() => {
    const { bounds, sourceSize: { width, height } } = subject;
    const pct = (value: number, of: number) => `${Math.max(0, Math.min(100, (value / of) * 100)).toFixed(2)}%`;
    return `inset(${pct(bounds.y, height)} ${pct(width - bounds.x - bounds.width, width)} ${pct(height - bounds.y - bounds.height, height)} ${pct(bounds.x, width)} round 3px)`;
  })() : null;
  const picture = (className: string) => <LibraryThumbnailImage alt="" className={`absolute inset-0 h-full w-full ${className}`} fallback={null}
    value={photo?.thumbnail} wrapperClassName="absolute inset-0" />;
  return <div aria-label={active ? COPY.afterWorking(title) : COPY.afterQueued(title)} className="relative max-h-full max-w-full overflow-hidden"
    data-catalogue-look-proposal-working={subject ? 'subject' : 'scan'}
    data-catalogue-look-proposal-working-turn={active ? 'now' : 'queued'}
    role="img" style={box}>
    {picture('object-fill opacity-30 saturate-50')}
    {inset ? <span className="absolute inset-0 origin-center drop-shadow-[0_6px_10px_rgba(0,0,0,0.35)]" ref={lifted}>
      <span className="absolute inset-0" style={{ clipPath: inset }}>{picture('object-fill')}</span>
    </span> : null}
    {active ? <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-[45%] bg-gradient-to-r from-transparent via-white/25 to-transparent"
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

function SamplePair({ refId, photo, trial, state, updating = null, subject, motion = null }: {
  readonly refId: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly trial: ProjectSampleTrial | undefined;
  readonly state: 'waiting' | 'trying' | 'done';
  /** `trial` is the result of the look before a change; it stays on screen, dimmed, until the new one arrives. */
  readonly updating?: 'trying' | 'waiting' | null;
  /** Where the on-device subject check found the product, once it has. */
  readonly subject?: ProjectMethodSubjectFraming;
  /** A replaced sample slides out before its replacement slides in. */
  readonly motion?: 'leaving' | 'entering' | null;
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
          : <WorkingAfter active={trying} photo={photo} subject={subject} title={title} />}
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

const SEGMENT = 'focus-ring control-segment inline-flex h-7 items-center justify-center border-r border-border px-2 text-[12px] text-secondary transition-colors duration-150 ease-pro last:border-r-0 hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent aria-pressed:bg-active aria-pressed:text-primary';
// A refusal's suggestions: small, rounded and quiet, so the reply line stays one line high.
const SUGGESTION = 'focus-ring -my-0.5 inline-flex h-5 items-center rounded-full border border-border px-2 text-[11px] text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-40';
const TRACK = 'control-track inline-flex overflow-hidden rounded border border-control bg-input';

function sizeChipLabel(choice: LookSizeChoice): string {
  if (choice === 'photos') return COPY.originalSizeChip;
  const { width, height } = HAND_BUILT_SIZES[choice];
  return width === height ? COPY.squareChip(width) : COPY.portraitChip(width, height);
}

/** One row of one-click changes; the chosen chips always read from the look's real settings. */
function LookChips({ chips, disabled, onChip }: {
  readonly chips: CatalogueLookChips;
  readonly disabled: boolean;
  readonly onChip: (chip: LookChip) => void;
}) {
  const { view } = chips;
  // Each group names itself in a small muted caption beside it, so the row stays one line tall. Measured at 1280x720
  // with four size chips, a Custom background and "37.5%": 1037 of 1046 px, so gaps stay 10 px.
  const caption = (text: string) => <span aria-hidden="true" className="text-[11px] text-secondary">{text}</span>;
  return <div aria-label={COPY.chipsLabel} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5" data-catalogue-look-chips role="group">
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="size">{caption(COPY.chipSizeCaption)}
      <ToggleGroup items={view.sizes.map(value => ({ value, label: sizeChipLabel(value), disabled }))} label={COPY.chipSize}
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

/**
 * One quiet field under the panel's buttons (beside the chips there is no room at 1280 px, and a row of its own would
 * push the first tile row off a 720 px window). Enter reads the words on this device and makes the change through the
 * chips' own path. The field is never disabled, so focus stays in it while the samples are tried again.
 */
function LookWords({ inputRef, words, onWords, onSubmit }: {
  readonly inputRef: RefObject<HTMLInputElement>;
  readonly words: string;
  readonly onWords: (words: string) => void;
  readonly onSubmit: (words: string) => void;
}) {
  return <input aria-label={COPY.wordsLabel} autoComplete="off" className="focus-ring h-7 w-full min-w-0 rounded border border-border bg-input px-2 text-[12px] text-primary placeholder:text-secondary"
    data-catalogue-look-words enterKeyHint="done" onChange={event => onWords(event.target.value)}
    onKeyDown={event => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !words.trim()) return;
      event.preventDefault();
      onSubmit(words);
    }}
    placeholder={COPY.wordsPlaceholder} ref={inputRef} spellCheck={false} type="text" value={words} />;
}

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
  const { samples, trials, previousTrials, trialProgress, version, documentById, exactSubjects } = authoring;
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
      : step.kind === 'stuck' ? (step.reason === 'too-few' ? COPY.tooFew : step.reason === 'not-tried' ? COPY.changeNotTried
        : chips.adjusted ? COPY.changeLeftChecks(failedCount) : COPY.stuck)
        : step.kind === 'sizing-fix' ? COPY.wideningMargin
          : modelDownload ? COPY.downloadingModel(modelDownload)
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
  const slots = sampleSlots;
  return <section aria-labelledby="catalogue-look-proposal-title" className={`mt-1 ${suspended ? 'hidden' : 'grid'} gap-2 rounded-panel bg-panel px-3 py-2`}
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    {nothingToShow ? null : <ul aria-label={COPY.pairsLabel} className="grid min-w-0 grid-cols-3 gap-3">
      {slots.map(({ id, motion }) => {
        const trial = trialFor(id);
        const previous = !trial && chips.adjusted ? chips.lastShown.get(id) : undefined;
        return <SamplePair key={id} photo={documentById.get(id)} refId={id} trial={trial ?? previous} motion={motion}
          state={trial ? 'done' : id === nextId ? 'trying' : 'waiting'} subject={exactSubjects?.get(id)?.framing}
          updating={previous ? (id === nextId ? 'trying' : 'waiting') : null} />;
      })}
      {samples.length === 0 ? [0, 1, 2].map(index => <li aria-hidden="true" className="mx-auto grid w-full grid-cols-2 gap-1" key={index}
        style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
        <span className={`${FRAME} motion-safe:animate-pulse`} /><span className={`${FRAME} motion-safe:animate-pulse`} />
      </li>) : null}
    </ul>}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <div className="flex min-w-[240px] flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 className="text-[13px] font-medium text-primary" id="catalogue-look-proposal-title">{COPY.title}</h2>
        {tried ? <p className="text-[12px] text-primary" data-catalogue-look-proposal-summary>{plainLookSummary(tried, ownSize)}</p> : null}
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
          <p aria-live="polite" className="empty:-mr-3 text-primary" data-catalogue-look-words-reply={reply?.kind ?? ''}>{reply?.reply}</p>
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
        {nothingToShow || !tried ? null : <LookWords inputRef={wordsRef} onSubmit={submitWords} onWords={setWords} words={words} />}
      </div>
    </div>
    {nothingToShow || !tried ? null : <LookChips chips={chips} disabled={!proposal.canAdjust}
      onChip={chip => { setReply(null); proposal.adjust(chip); }} />}
  </section>;
}

export default CatalogueLookProposal;
