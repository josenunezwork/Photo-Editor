import { useMemo } from 'react';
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

/** Display pixels per side of a pair; large enough to judge a product's framing, small enough to keep three in a row. */
const PAIR_EDGE = 320;
// The frames take their height from the window so one full tile row stays visible under the panel at 1280 × 720.
const FRAME = 'relative grid aspect-square h-[clamp(84px,15vh,156px)] place-items-center overflow-hidden rounded bg-inset';
const CAPTION = 'pointer-events-none absolute left-1 top-1 rounded-full bg-[var(--bg-floating)] px-1.5 text-[10px] leading-4 text-secondary';

export function lookSummary(settings: HandBuiltMethodSettings): string {
  const background = settings.background.toLowerCase() === '#ffffff' ? METHODS_COPY.white
    : settings.background.toLowerCase() === '#f2f2f2' ? METHODS_COPY.lightGrey : settings.background.toUpperCase();
  const { width, height } = settings.size ?? HAND_BUILT_DEFAULTS.size;
  return COPY.summary([
    COPY.background(background),
    COPY.size(width, height),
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
  const title = photo?.title ?? refId;
  const result = trial?.trial?.result;
  const passed = result?.status === 'checks-passed';
  const candidate = result?.status === 'checks-passed' ? result.candidate : result?.draft;
  const pixels = useMemo(() => candidate ? prepareMethodComparison(candidate, PAIR_EDGE, undefined, false).whole : null, [candidate]);
  const reason = trial && !passed ? trial.reason ?? METHODS_COPY.noSampleResult : null;
  return <li className="grid min-w-0 content-start gap-1" data-catalogue-look-proposal-sample={refId}
    data-catalogue-look-proposal-sample-state={trial ? (passed ? 'passed' : 'failed') : state}>
    <div className="flex gap-1">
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
    </div>
    <p className="min-w-0 truncate text-[11px] text-secondary" title={reason ? `${title}: ${reason}` : title}>
      {reason ? COPY.trialFailed(title, reason) : title}
    </p>
  </li>;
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
  return <section aria-labelledby="catalogue-look-proposal-title" className="mt-1 grid gap-2 rounded-panel bg-panel px-3 py-2.5"
    data-catalogue-look-proposal={ready ? 'ready' : step.kind === 'stuck' ? 'stuck' : committing ? 'starting' : 'preparing'}>
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h2 className="text-[13px] font-medium text-primary" id="catalogue-look-proposal-title">{COPY.title}</h2>
      <p className="min-w-0 text-[11px] text-secondary">{COPY.onDevice}</p>
    </div>
    <div className="flex min-w-0 flex-wrap items-end gap-x-5 gap-y-2">
      <ul aria-label={COPY.pairsLabel} className="flex min-w-0 flex-wrap gap-3">
        {samples.slice(0, 5).map(id => <SamplePair key={id} photo={documentById.get(id)} refId={id} trial={trialFor(id)}
          state={trialFor(id) ? 'done' : id === nextId ? 'trying' : 'waiting'} />)}
        {samples.length === 0 ? [0, 1, 2].map(index => <li aria-hidden="true" className="flex gap-1" key={index}>
          <span className={`${FRAME} motion-safe:animate-pulse`} /><span className={`${FRAME} motion-safe:animate-pulse`} />
        </li>) : null}
      </ul>
      <div className="grid min-w-[240px] max-w-[340px] flex-1 content-end gap-2">
        {tried ? <p className="text-[12px] text-primary" data-catalogue-look-proposal-summary>{lookSummary(tried)}</p> : null}
        {otherSizes ? <p className="text-[11px] text-secondary">{COPY.otherSizes(otherSizes)}</p> : null}
        <p aria-live="polite" className="min-h-4 text-[11px] text-secondary" role="status">
          {[status, proposal.note, proposal.message].filter(Boolean).join(' ')}
        </p>
        <div className="flex flex-wrap items-center gap-1">
          <button className={PRIMARY} data-catalogue-look-proposal-use disabled={!ready} onClick={() => void proposal.applyToAll()} type="button">
            {COPY.applyToAll(proposal.runCount)}
          </button>
          <button className={GHOST} data-catalogue-look-proposal-change disabled={committing} onClick={() => onChange(proposal.handoff)} type="button">
            {COPY.change}
          </button>
          <button className={GHOST} data-catalogue-look-proposal-dismiss disabled={committing} onClick={onNotNow} type="button">{COPY.notNow}</button>
        </div>
      </div>
    </div>
  </section>;
}

export default CatalogueLookProposal;
