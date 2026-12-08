import { useMemo, useState } from 'react';
import type { LocalMethodCandidate } from '@/lib/automation/generalImage/methodLocalRunner';
import { Dialog } from '@/ui/primitives/Dialog';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { LibraryThumbnailImage } from '@/ui/projects/LibraryThumbnailImage';
import { GHOST, PRIMARY } from '@/ui/projects/projectButtonStyles';
import { prepareMethodComparison } from '@/ui/projects/project-methods-lazy/ProjectMethodComparison';
import type { ProjectSampleTrial } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { handBuiltSettingsOf, HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { RgbaView } from '@/ui/projects/project-methods-lazy/RgbaView';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { useCatalogueLookProposal } from './useCatalogueLookProposal';
import type { ProjectLookProposalHandoff } from './useProjectLookAuthoring';

/** Display pixels per side of a pair; large enough to judge a product's framing on a 200 px frame at 2x. */
const PAIR_EDGE = 420;
/** Pixels on the long side of the larger view, which fits a 1280 x 720 window beside its title bar. */
const LARGE_EDGE = 960;
// A frame is half its pair's column, capped by the window height so one full tile row stays visible under the panel
// at 1280 x 720; the pair never grows past two frames of the cap.
const FRAME_CAP = 'clamp(120px,22vh,210px)';
const FRAME = 'relative grid aspect-square w-full place-items-center overflow-hidden rounded bg-inset';
const CAPTION = 'pointer-events-none absolute left-1 top-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[10px] leading-4 text-secondary';

/** `ownSize` is true when every sample is already the look's size, so the line says "Original size" not a big number. */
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

function SamplePair({ refId, photo, trial, state }: {
  readonly refId: string;
  readonly photo: LibraryDocumentRef | undefined;
  readonly trial: ProjectSampleTrial | undefined;
  readonly state: 'waiting' | 'trying' | 'done';
}) {
  const [large, setLarge] = useState(false);
  const title = photo?.title ?? refId;
  const result = trial?.trial?.result;
  const passed = result?.status === 'checks-passed';
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const pixels = useMemo(() => candidate ? prepareMethodComparison(candidate, PAIR_EDGE, undefined, false).whole : null, [candidate]);
  const reason = trial && !passed ? trial.reason ?? METHODS_COPY.noSampleResult : null;
  const frames = <>
    <figure className={FRAME}>
      {pixels ? <RgbaView className="max-h-full max-w-full" fit label={COPY.before(title)} pixels={pixels.before} />
        : <LibraryThumbnailImage alt={COPY.before(title)} className="absolute inset-0 m-auto h-full w-full object-contain" fallback={null}
          value={photo?.thumbnail} wrapperClassName="absolute inset-0" />}
      <figcaption className={CAPTION}>{METHODS_COPY.before}</figcaption>
    </figure>
    <figure className={`${FRAME}${state === 'trying' && !trial ? ' motion-safe:animate-pulse' : ''}`}>
      {pixels ? <RgbaView className="max-h-full max-w-full" fit label={COPY.after(title)} pixels={pixels.after} />
        : <p className="px-1 text-center text-[11px] text-secondary">{trial ? METHODS_COPY.noSampleResult : state === 'trying' ? '…' : COPY.waiting}</p>}
      <figcaption className={CAPTION}>{METHODS_COPY.after}</figcaption>
    </figure>
  </>;
  return <li className="mx-auto grid w-full min-w-0 content-start gap-1" data-catalogue-look-proposal-sample={refId}
    data-catalogue-look-proposal-sample-state={trial ? (passed ? 'passed' : 'failed') : state}
    style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
    {pixels ? <button aria-label={COPY.enlarge(title)} className="focus-ring grid grid-cols-2 gap-1 rounded text-left"
      data-catalogue-look-proposal-enlarge onClick={() => setLarge(true)} type="button">{frames}</button>
      : <div className="grid grid-cols-2 gap-1">{frames}</div>}
    <p className="min-w-0 truncate text-[11px] text-secondary" title={reason ? `${title}: ${reason}` : title}>
      {reason ? COPY.trialFailed(title, reason) : title}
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
      <figure className="relative grid place-items-center overflow-hidden rounded bg-inset">
        <RgbaView className="max-h-full max-w-full" fit label={COPY.before(title)} pixels={pixels.before} />
        <figcaption className={CAPTION}>{METHODS_COPY.before}</figcaption>
      </figure>
      <figure className="relative grid place-items-center overflow-hidden rounded bg-inset">
        <RgbaView className="max-h-full max-w-full" fit label={COPY.after(title)} pixels={pixels.after} />
        <figcaption className={CAPTION}>{METHODS_COPY.after}</figcaption>
      </figure>
    </div>
  </Dialog>;
}

/**
 * The look the project page proposes on its own: three samples before and after, the look in one line, and one
 * button that uses it on every photo. It sits under the status band on the page's own surface, not over the grid.
 */
export function CatalogueLookProposal({ project, onStarted, onAvailability, onChange, onNotNow }: {
  readonly project: LibraryProject;
  readonly onStarted: (jobId: string) => void;
  readonly onAvailability?: (available: boolean) => void;
  /** Opens the full dialog on its settings step with this suggestion's samples, size and settings. */
  readonly onChange: (handoff: ProjectLookProposalHandoff) => void;
  readonly onNotNow: () => void;
}) {
  const proposal = useCatalogueLookProposal({ project, onStarted, onAvailability });
  const { authoring, step, availability, ready, committing, starting } = proposal;
  if (availability !== 'available') return null;
  const { samples, trials, previousTrials, trialProgress, version, documentById } = authoring;
  const trialFor = (id: string) => trials.find(trial => trial.refId === id && !previousTrials.includes(id));
  const doneCount = samples.filter(id => trialFor(id)).length;
  const nextId = trialProgress !== null ? samples.find(id => !trialFor(id)) : undefined;
  const tried = version ? handBuiltSettingsOf(version) : null;
  const status = starting ? COPY.starting(starting.done, starting.total)
    : committing ? COPY.saving
      : step.kind === 'stuck' ? (step.reason === 'too-few' ? COPY.tooFew : COPY.stuck)
        : step.kind === 'sizing-fix' ? COPY.wideningMargin
          : trialProgress !== null ? COPY.trying(doneCount, samples.length)
            : !version ? COPY.choosingSamples : null;
  const otherSizes = authoring.sizeChoice?.kind === 'all' ? authoring.sizeChoice.otherPhotoIds.length : 0;
  const lookSize = tried ? tried.size ?? HAND_BUILT_DEFAULTS.size : null;
  const ownSize = lookSize !== null && samples.length > 0 && samples.every(id => {
    const photo = documentById.get(id);
    return photo?.width === lookSize.width && photo.height === lookSize.height;
  });
  // Nothing could be tried: no empty frames and no Use button that can never turn on; Change… is the way on.
  const nothingToShow = step.kind === 'stuck' && samples.length === 0;
  const message = [status, proposal.note, proposal.message].filter(Boolean).join(' ');
  return <section aria-labelledby="catalogue-look-proposal-title" className="mt-1 grid gap-2 rounded-panel bg-panel px-3 py-2.5"
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    {nothingToShow ? null : <ul aria-label={COPY.pairsLabel} className="grid min-w-0 grid-cols-3 gap-3">
      {samples.slice(0, 5).map(id => <SamplePair key={id} photo={documentById.get(id)} refId={id} trial={trialFor(id)}
        state={trialFor(id) ? 'done' : id === nextId ? 'trying' : 'waiting'} />)}
      {samples.length === 0 ? [0, 1, 2].map(index => <li aria-hidden="true" className="mx-auto grid w-full grid-cols-2 gap-1" key={index}
        style={{ maxWidth: `calc(2 * ${FRAME_CAP} + 4px)` }}>
        <span className={`${FRAME} motion-safe:animate-pulse`} /><span className={`${FRAME} motion-safe:animate-pulse`} />
      </li>) : null}
    </ul>}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2">
      <div className="grid min-w-[240px] flex-1 gap-0.5">
        <h2 className="text-[13px] font-medium text-primary" id="catalogue-look-proposal-title">{COPY.title}</h2>
        {tried ? <p className="text-[12px] text-primary" data-catalogue-look-proposal-summary>{lookSummary(tried, ownSize)}</p> : null}
        {otherSizes ? <p className="text-[11px] text-secondary">{COPY.otherSizes(otherSizes)}</p> : null}
        <p aria-live="polite" className="min-h-4 text-[11px] text-secondary" role="status">{message}</p>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1">
        {nothingToShow ? null : <button className={PRIMARY} data-catalogue-look-proposal-use disabled={!ready} onClick={() => void proposal.applyToAll()} type="button">
          {COPY.applyToAll(proposal.runCount)}
        </button>}
        <button className={GHOST} data-catalogue-look-proposal-change disabled={committing} onClick={() => onChange(proposal.handoff)} type="button">
          {COPY.change}
        </button>
        <button className={GHOST} data-catalogue-look-proposal-dismiss disabled={committing} onClick={onNotNow} type="button">{COPY.notNow}</button>
      </div>
    </div>
  </section>;
}

export default CatalogueLookProposal;
