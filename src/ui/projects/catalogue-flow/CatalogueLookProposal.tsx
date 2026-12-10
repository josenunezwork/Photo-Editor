import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Check } from 'lucide-react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { Dialog } from '@/ui/primitives/Dialog';
import { ENERGY_REST, energyView } from '@/ui/primitives/energy';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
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

/** `ownSize` is true when the look follows the photos' own size (the Size chip reads Original Size), so the line says so. */
export function lookSummary(settings: HandBuiltMethodSettings, ownSize = false): string {
  const background = settings.background.toLowerCase() === '#ffffff' ? METHODS_COPY.white
    : settings.background.toLowerCase() === '#f2f2f2' ? METHODS_COPY.lightGrey : settings.background.toUpperCase();
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  return COPY.summary([
    COPY.background(background),
    ownSize ? COPY.originalSize(width, height) : COPY.size(width, height),
    COPY.margin(Math.round(settings.margin * 1000) / 10),
    ...(settings.shadow === 'remove' ? [COPY.shadowRemoved] : settings.shadow === 'add' ? [COPY.shadowAdded] : []),
    ...(settings.logos?.policy === 'remove' ? [COPY.logoRemoved] : []),
  ]);
}

function SamplePair({ refId, photo, trial, state, updating = null }: {
  readonly refId: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly trial: ProjectSampleTrial | undefined;
  readonly state: 'waiting' | 'trying' | 'done';
  /** `trial` is the result of the look before a change; it stays on screen, dimmed, until the new one arrives. */
  readonly updating?: 'trying' | 'waiting' | null;
}) {
  const [large, setLarge] = useState(false);
  const title = photo?.title ?? refId;
  const result = trial?.trial?.result;
  const passed = result?.status === 'checks-passed';
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const pixels = useMemo(() => candidate ? prepareMethodComparison(candidate, PAIR_EDGE, undefined, false).whole : null, [candidate]);
  const reason = trial && !passed ? trial.reason ?? METHODS_COPY.noSampleResult : null;
  const trying = (state === 'trying' && !trial) || updating === 'trying';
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
      {pixels ? <RgbaView className={`max-h-full max-w-full ${PICTURE_EDGE}${updating ? ' opacity-40' : ''}`} fit label={COPY.after(title)} pixels={pixels.after} />
        : <p className="px-1 text-center text-[11px] text-secondary">{trial ? METHODS_COPY.noSampleResult : state === 'trying' ? '…' : COPY.waiting}</p>}
      <figcaption className={CAPTION}>{METHODS_COPY.after}</figcaption>
      {updating ? <span className="pointer-events-none absolute bottom-1 right-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[10px] leading-4 text-secondary"
        data-catalogue-look-proposal-sample-updating={updating}>{updating === 'trying' ? COPY.sampleUpdating : COPY.waiting}</span> : null}
    </figure>
    </div>
  </>;
  return <li className="mx-auto grid w-full min-w-0 content-start gap-1" data-catalogue-look-proposal-sample={refId}
    data-catalogue-look-proposal-sample-state={updating ? 'updating' : trial ? (passed ? 'passed' : 'failed') : state}
    style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
    {pixels ? <button aria-label={COPY.enlarge(title)} className="focus-ring grid grid-cols-2 gap-1 rounded text-left"
      data-catalogue-look-proposal-enlarge onClick={() => setLarge(true)} type="button">{frames}</button>
      : <div className="grid grid-cols-2 gap-1">{frames}</div>}
    <p className={`min-w-0 text-[11px] text-secondary ${reason && !updating ? 'line-clamp-2 break-words' : 'truncate'}`} title={reason ? `${title}: ${reason}` : title}>
      {reason && !updating ? COPY.trialFailed(title, reason) : title}
    </p>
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
  // Each group names itself in a small muted caption beside it, so the row stays one line tall.
  const caption = (text: string) => <span aria-hidden="true" className="text-[11px] text-secondary">{text}</span>;
  return <div aria-label={COPY.chipsLabel} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5" data-catalogue-look-chips role="group">
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="size">{caption(COPY.chipSizeCaption)}
      <ToggleGroup items={view.sizes.map(value => ({ value, label: sizeChipLabel(value), disabled }))} label={COPY.chipSize}
        onValueChange={value => onChip({ kind: 'size', value: value as LookSizeChoice })} value={view.size ?? ''} /></div>
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="background">{caption(COPY.chipBackgroundCaption)}
      <ToggleGroup items={LOOK_BACKGROUNDS.map(value => ({ value, label: value === '#ffffff' ? METHODS_COPY.white : METHODS_COPY.lightGrey, disabled }))}
        label={COPY.chipBackground} onValueChange={value => onChip({ kind: 'background', value })} value={view.background ?? ''} /></div>
    <div className="flex items-center gap-1.5" data-catalogue-look-chip-group="room">{caption(COPY.chipRoomCaption)}
      <div aria-label={COPY.chipRoom} className={TRACK} role="group">
        <button className={SEGMENT} data-catalogue-look-chip="less-room" disabled={disabled || !view.lessRoom}
          onClick={() => onChip({ kind: 'room', direction: -1 })} type="button">{COPY.lessRoom}</button>
        <button className={SEGMENT} data-catalogue-look-chip="more-room" disabled={disabled || !view.moreRoom}
          onClick={() => onChip({ kind: 'room', direction: 1 })} type="button">{COPY.moreRoom}</button>
      </div></div>
    {/* A lone toggle: pressed reads as a filled chip with a check, and the look line says "soft shadow"; off is plain. */}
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
export function CatalogueLookProposal({ project, onStarted, onAvailability, onChange, onNotNow, suspended = false, adopt = null }: {
  readonly project: LibraryProject;
  readonly onStarted: (jobId: string) => void;
  readonly onAvailability?: (available: boolean) => void;
  /** Opens the full dialog on its settings step with this suggestion's samples, size and settings. */
  readonly onChange: (handoff: ProjectLookProposalHandoff) => void;
  readonly onNotNow: () => void;
  /** The full dialog is open over the page: the panel stays mounted, out of sight, so its settings and results wait for it. */
  readonly suspended?: boolean;
  /** Settings left in the dialog when it closed without saving; the panel takes them and tries them (`id` makes each one new). */
  readonly adopt?: { readonly id: number; readonly settings: HandBuiltMethodSettings } | null;
}) {
  const proposal = useCatalogueLookProposal({ project, onStarted, onAvailability });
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
  const message = [status, proposal.note, proposal.message].filter(Boolean).join(' ');
  return <section aria-labelledby="catalogue-look-proposal-title" className={`mt-1 ${suspended ? 'hidden' : 'grid'} gap-2 rounded-panel bg-panel px-3 py-2`}
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    {nothingToShow ? null : <ul aria-label={COPY.pairsLabel} className="grid min-w-0 grid-cols-3 gap-3">
      {samples.slice(0, 5).map(id => {
        const trial = trialFor(id);
        const previous = !trial && chips.adjusted ? chips.lastShown.get(id) : undefined;
        return <SamplePair key={id} photo={documentById.get(id)} refId={id} trial={trial ?? previous}
          state={trial ? 'done' : id === nextId ? 'trying' : 'waiting'}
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
        {tried ? <p className="text-[12px] text-primary" data-catalogue-look-proposal-summary>{lookSummary(tried, ownSize)}</p> : null}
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
          {otherSizes ? <p>{COPY.otherSizes(otherSizes)}</p> : null}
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
