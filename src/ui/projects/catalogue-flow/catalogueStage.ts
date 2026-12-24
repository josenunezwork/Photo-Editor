import type { ProjectMethodFixKind, ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import type { ExportPace } from '@/ui/projects/projectBatchExportPace';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { PROJECT_DELIVERY_LEDGER_COPY } from '@/ui/projects/projectDeliveryLedgerCopy';
import type { ExportSplit } from '@/ui/projects/projectExportPlan';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { RUN_PACE_COPY as RUN_COPY } from './runPaceCopy';
import { PROJECT_STATUS_BAND_COPY as COPY, RESULT_GRID_COPY } from './projectStatusBandCopy';
import { KEEP_JOIN_COPY } from '@/ui/projects/keep-join/keepJoinCopy';

/**
 * Where a project's catalogue stands, derived on every render and never stored. The page shows exactly one band
 * for it: a headline, at most one secondary line, at most one primary action, and the rest behind Details.
 */
export type CatalogueStageName =
  | 'empty'
  | 'importing'
  | 'exporting'
  | 'keeping'
  | 'running'
  | 'ready'
  | 'checking'
  | 'new-photos'
  | 'stale-look'
  | 'export-problem'
  | 'sorting'
  | 'changed-since-export'
  | 'delivered'
  | 'settled'
  | 'no-look';

export type CataloguePrimary =
  /** Opens what the old waiting strip opened: Review, Apply to N, Try again, or a cull filter. */
  | { readonly kind: 'waiting'; readonly label: string; readonly waiting: ProjectWaiting }
  /**
   * Keeps every ready result of one finished run, the way Review's Keep All Ready does. The results are on the grid,
   * so Review is no longer beside it: `review` opens it from Details as Full Review….
   */
  | { readonly kind: 'keep-ready'; readonly label: string; readonly count: number; readonly jobId: string; readonly review: ProjectWaiting; /** Quiet tooltip on Keep when the full-size pass could not load. */ readonly hint?: string }
  /**
   * Stops the live Look run from the band, which is the whole running screen: the photos change on the grid under it.
   * `view` is the run's waiting item, for a page that has no stop wired yet.
   */
  | { readonly kind: 'stop'; readonly label: string; readonly disabled: boolean; readonly pausing?: boolean; readonly jobId: string; readonly view: ProjectWaiting }
  /**
   * `settling`: the Keep has ended and the line waits for its sources (`useKeepSettle`). Stop is held then, but the band
   * refuses it with `aria-disabled` instead of native `disabled`, so the focus a keyboard Keep left on the seat stays
   * there until Export arrives in it.
   */
  | { readonly kind: 'stop-keep'; readonly label: string; readonly disabled: boolean; readonly settling?: true }
  | { readonly kind: 'stop-import'; readonly label: string; readonly disabled: boolean; readonly title?: string }
  | { readonly kind: 'stop-export'; readonly label: string; readonly disabled: boolean }
  | { readonly kind: 'export-changed'; readonly label: string; readonly ariaLabel: string; readonly count: number }
  | { readonly kind: 'export'; readonly label: string; readonly retryRemaining?: true }
  /** Before any look: opens the Looks dialog through the header Looks… button's own handler. */
  | { readonly kind: 'open-looks'; readonly label: string }
  /** Brings back the look the page suggested after Not Now. */
  | { readonly kind: 'show-proposal'; readonly label: string }
  /** Opens the ready results not yet looked at, after a spot check was changed. Keep stays one press away, as the quieter button. */
  | { readonly kind: 'look-through'; readonly label: string; readonly jobId: string; readonly keep: { readonly label: string; readonly count: number; readonly review: ProjectWaiting; readonly hint?: string } };

/** What Details holds, in this order. The first four describe a run's results and lead the list. */
export type CatalogueDetail = 'this-run' | 'remembered' | 'spot-checks' | 'not-looked-after' | 'away' | 'run' | 'full-review' | 'secondary-waiting' | 'import' | 'export-run' | 'delivery';

export type CatalogueTone = 'quiet' | 'active' | 'attention';

export interface CatalogueStage {
  readonly stage: CatalogueStageName;
  readonly headline: string;
  readonly tone: CatalogueTone;
  readonly secondary?: string;
  readonly primary?: CataloguePrimary;
  /**
   * The secondary line is a follow-up the band makes a button that opens it on the page: photos needing a check, or
   * a cull's rejects or photos left to sort beside a suggested look.
   */
  readonly secondaryChecks?: ProjectWaiting;
  readonly details: readonly CatalogueDetail[];
  /**
   * Set only while on-device or AI work runs here (a Look run, a Keep): the band's dot becomes the energy mark,
   * filling with this measured share, or travelling while it is null. Absent at rest, so nothing is lit then.
   */
  readonly work?: { readonly progress: number | null };
  /** Set only in the `running` stage: the band's split bar and the counts beside it. */
  readonly split?: CatalogueRunSplit;
}

/** A live run's photos so far: how many are ready, how many wait on the person, of how many finished and in all. */
export interface CatalogueRunSplit {
  readonly ready: number;
  readonly held: number;
  readonly done: number;
  readonly total: number;
}

export interface CatalogueStageInputs {
  readonly photoCount: number;
  /**
   * An import adding photos to this project right now, with its progress line. `stopTitle` is set when this page
   * owns the import and can stop it; a hub drop keeps its own Stop in Details.
   */
  readonly importing: { readonly label: string; readonly stopping: boolean; readonly stopTitle?: string } | null;
  /** The newest import result for this project, while it is still on show. */
  readonly importResult: { readonly needsLook: boolean } | null;
  /** The photo export started from this page: pending, or finished and not yet dismissed. */
  readonly exportRun: { readonly pending: boolean; readonly stopping: boolean; readonly label: string; readonly problem: boolean; readonly canRetryRemaining?: boolean } | null;
  /** The resolved waiting pair (`resolveProjectWaitingPair`); its priority rules are kept as they are. */
  readonly waiting: ProjectWaiting | null;
  readonly secondaryWaiting: ProjectWaiting | null;
  /**
   * Rejects to review or photos left to sort; shown only when no look work is waiting, as before. Beside a suggested
   * look (on show or put away) it is the band's second, smaller item, so the suggestion stays where it was.
   */
  readonly cullWaiting: ProjectWaiting | null;
  /** Photos kept with a look. */
  readonly withLook: number;
  /**
   * Total photos kept in this project from the same source the tiles use (Look-kept, or fixed by hand or with Ask).
   * Absent: falls back to `withLook`.
   */
  readonly keptCount?: number;
  /** Photos settled with Use the Original, which an export sends as they are, from the Fix ledger the tiles use. Absent: 0. */
  readonly originals?: number;
  /** Photos settled with Leave Out, which no export sends, from the same ledger. Absent: 0. */
  readonly leftOut?: number;
  /** How many photos the band's Export sends (kept ones and ones left alone); Ask's Export names the same. Absent: `withLook`. */
  readonly exportCount?: number;
  /** The newest export receipt on this device; `changed` is null while the ledger is unread. */
  readonly delivery: { readonly when: string; readonly summary: string; readonly changed: number | null;
    /** Of `changed`, the originals the person chose that no export has sent yet. */
    readonly originalsToSend?: number } | null;
  readonly canChooseLook: boolean;
  /** The device's one first-run nudge is still armed; the band carries it in the no-look stage. */
  readonly firstRun?: boolean;
  /**
   * Read by older callers only: a finished run's ready photos always get Keep in the band now, and the band holds it
   * with the page's own refusal while the page cannot keep.
   */
  readonly canKeepReady?: boolean;
  /** Photos on the grid that need the person (a check or a held draft): the pinned row's count, named in the band. */
  readonly needYou?: number;
  /**
   * The live Look run's counts and whether a stop was asked for. Without it the band reads the finished count from
   * the waiting label and takes `needYou` as the held photos. `measured` is set once a finished run's ready drafts
   * are being measured at full size: how many have passed so far. While it is below `ready` the band counts both and
   * Keep takes only the measured ones.
   */
  readonly run?: { readonly ready: number; readonly held: number; readonly stopping: boolean; readonly pausing?: boolean; readonly done?: number; readonly total?: number;
    readonly measured?: number;
    /** How many Keep may take after the keep-join filter; caps the Keep count. */
    readonly keepable?: number;
    /** Ready results a taught step changed, which Keep N may not take yet. */
    readonly spotCheck?: number;
    /** How many more planned spot checks, all clean, let Keep N take them all; absent when none would, or when opening each is fewer. */
    readonly spotChecksLeft?: number;
    /** The full-size pass could not load on this page: Keep measures each draft itself, and the band says so quietly. */
    readonly checkedWhenKept?: boolean } | null;
  /** Photos the look does not cover. Above 0, every stage whose button is an export says so on its second line. */
  readonly leftAlone?: number;
  /** How many of `leftAlone` the band's Export sends; when it is all of them the line says so. */
  readonly leftAloneInExport?: number;
  /** One of those has edits of its own, so the line says "without the look" rather than "as the original". */
  readonly leftAloneEdited?: true;
  /** What the band's Export sends, by kind; Ask says it beside its Export. */
  readonly exportSplit?: ExportSplit;
  /** The newest run still has results on this device: Details leads with what the run did and what the app does not look after. */
  readonly runSummary?: true;
  /**
   * A Keep All Ready started from the band, while it runs. `settling`: it has ended and the page is waiting for its
   * sources to agree (`useKeepSettle`), so there is nothing left to stop.
   */
  readonly keeping?: { readonly done: number; readonly total: number; readonly stopping: boolean; readonly pace?: ExportPace | null;
    readonly settling?: boolean } | null;
  /** The page's suggested look: on show under the band, or put away with Not Now. Read only in the no-look stage. */
  readonly proposal?: 'showing' | 'dismissed' | null;
  /** Results the person set aside in the run on the grid. They are not in `needYou` and not in `run.ready`. */
  readonly setAside?: number;
  /** True when a spot check was changed and ready results not yet looked at remain. */
  readonly lookFirst?: boolean;
  /** The page's own words for the results line (a run that worked while the window was away); called only where that line is drawn. */
  readonly resultsHeadline?: (own: { readonly line: string; readonly ready: number; readonly measured: number | null; readonly setAside: number; readonly needYou: number }) => string;
  /** The page's own label for Keep (a project that saves files on Keep). The count and what Keep does are unchanged. */
  readonly keepLabel?: (count: number) => string;
}

export interface CatalogueStatusCounts {
  readonly kept: number;
  readonly originals: number;
  readonly leftOut: number;
}

/**
 * Counts kept photos, originals and photos left out from the resolved states and Fix ledger kinds the grid tiles render
 * ("Kept", "Fixed") and the need-you row is drawn from, so the status line, tiles and need-you row never disagree. A
 * saved version alone (V2) is not a Keep and is never counted; ready, needs-check, held and left-alone photos are not
 * counted either.
 */
export function catalogueStatusCounts({
  photoIds,
  resolvedStates,
  fixKinds,
  leftAloneIds,
}: {
  readonly photoIds: readonly string[];
  readonly resolvedStates: ReadonlyMap<string, ProjectPhotoResolvedLookState>;
  readonly fixKinds: ReadonlyMap<string, ProjectMethodFixKind>;
  readonly leftAloneIds?: ReadonlySet<string>;
}): CatalogueStatusCounts {
  let kept = 0;
  let originals = 0;
  let leftOut = 0;
  for (const id of photoIds) {
    if (leftAloneIds?.has(id)) continue;
    const state = resolvedStates.get(id);
    if (state === 'kept') kept += 1;
    else if (state === 'fixed') {
      const kind = fixKinds.get(id);
      if (kind === 'by-hand' || kind === 'ask') kept += 1;
      else if (kind === 'original') originals += 1;
      else if (kind === 'left-out') leftOut += 1;
    }
  }
  return { kept, originals, leftOut };
}

function waitingStage(waiting: ProjectWaiting): CatalogueStageName {
  const { destination } = waiting;
  switch (destination.kind) {
    case 'review':
      return destination.section === 'progress' ? 'running' : destination.section === 'checks' ? 'checking' : 'ready';
    case 'new-photos': return 'new-photos';
    case 'stale-look': return 'stale-look';
    case 'cull': return 'sorting';
  }
}

/** The same per-state action names the old waiting strip used. */
export function catalogueWaitingAction(waiting: ProjectWaiting): string {
  const { destination } = waiting;
  if (destination.kind === 'new-photos') return PROJECT_CARD_COPY.applyToPhotos(destination.photoIds.length);
  if (destination.kind === 'stale-look') return PROJECT_CARD_COPY.retryStaleLook;
  if (waiting.resumable) return PROJECT_CARD_COPY.resumeOrReview;
  if (destination.kind === 'review' && destination.section === 'progress') return PROJECT_CARD_COPY.viewWaiting;
  return PROJECT_CARD_COPY.reviewWaiting;
}

function waitingTone(waiting: ProjectWaiting): CatalogueTone {
  const { destination } = waiting;
  if (destination.kind === 'stale-look') return 'attention';
  if (destination.kind !== 'review') return 'quiet';
  return destination.section === 'checks' || destination.section === 'stopped' ? 'attention' : 'active';
}

/** Labels group their thousands, so the commas come out before the count is read. */
const COUNT_IN_LABEL = /([\d,]+)\s+of\s+([\d,]+)/;
const readCount = (text: string | undefined) => Number((text ?? '').replaceAll(',', ''));

/** Stages in which a run's results are on the page, or were just kept: Details may lead with the run's own sections. */
const RUN_SUMMARY_STAGES: ReadonlySet<CatalogueStageName> = new Set(['ready', 'keeping', 'checking', 'settled', 'delivered']);

/**
 * The split a live run shows: the page's own counts, else the label's count with the pinned photos as held and no
 * ready share claimed (a finished photo may be unchanged, so the count alone does not say it is ready).
 */
function runSplit(waiting: ProjectWaiting, inputs: CatalogueStageInputs): CatalogueRunSplit {
  const match = COUNT_IN_LABEL.exec(waiting.label);
  const total = Math.max(0, inputs.run?.total ?? (match ? readCount(match[2]) : 0));
  const done = Math.min(total, Math.max(0, inputs.run?.done ?? (match ? readCount(match[1]) : 0)));
  const held = Math.min(done, Math.max(0, inputs.run?.held ?? inputs.needYou ?? 0));
  const ready = Math.min(done - held, Math.max(0, inputs.run?.ready ?? 0));
  return { ready, held, done, total };
}

function deliveryNote(delivery: CatalogueStageInputs['delivery']): string | undefined {
  if (!delivery || delivery.changed === null || delivery.changed === 0) return undefined;
  return delivery.originalsToSend === delivery.changed ? COPY.originalsToSend(delivery.changed) : COPY.changedSince(delivery.changed);
}

export function catalogueStage(inputs: CatalogueStageInputs): CatalogueStage {
  const { photoCount, importing, importResult, exportRun, waiting, secondaryWaiting, cullWaiting, withLook, delivery, leftAlone = 0 } = inputs;
  const keptTotal = inputs.keptCount ?? withLook;
  const { originals = 0, leftOut = 0 } = inputs;
  const settledTotal = keptTotal + originals + leftOut;
  const details: CatalogueDetail[] = [];
  // A live run's tally, tab advice and finish notice sit behind Details; the band itself is the running screen.
  if (waiting?.destination.kind === 'review' && waiting.destination.section === 'progress') details.push('run');
  // Full Review stays reachable from Details for every review stage (ready, checks, stopped, live run).
  if (waiting?.destination.kind === 'review') details.push('full-review');
  if (waiting && secondaryWaiting) details.push('secondary-waiting');
  // An import's plain receipt ("6 photos added…") is news until a look has run; after that it is a leftover beside
  // Full Review. One with something to look at, or an import still landing (its Stop lives here), always stays.
  const lookHasRun = waiting?.destination.kind === 'review' || withLook > 0 || settledTotal > 0;
  if (importResult && (importResult.needsLook || importing !== null || !lookHasRun)) details.push('import');
  if (exportRun && !exportRun.pending) details.push('export-run');
  if (delivery) details.push('delivery');
  const importNote = importResult?.needsLook ? COPY.importNeedsLook : undefined;
  const result = (stage: CatalogueStageName, headline: string, tone: CatalogueTone,
    primary?: CataloguePrimary, note?: string, secondaryChecks?: ProjectWaiting): CatalogueStage => {
    // No photo left alone goes out without the band saying so: the sentence leads the second line of every export.
    const noLook = leftAlone > 0 && (primary?.kind === 'export' || primary?.kind === 'export-changed')
      ? inputs.leftAloneInExport === leftAlone ? COPY.leftAloneExported(leftAlone, inputs.leftAloneEdited !== true) : COPY.leftAlone(leftAlone) : undefined;
    const secondary = noLook && note ? `${noLook} · ${note}` : noLook ?? note;
    return {
      stage, headline, tone,
      details: inputs.runSummary && RUN_SUMMARY_STAGES.has(stage) ? ['this-run', 'remembered', 'spot-checks', 'not-looked-after', 'away', ...details] : details,
      ...(secondary ? { secondary } : {}),
      ...(primary ? { primary } : {}),
      ...(secondaryChecks ? { secondaryChecks } : {}),
    };
  };

  if (importing) {
    return result('importing', importing.label, 'active', importing.stopTitle === undefined ? undefined
      : { kind: 'stop-import', label: COPY.stopImport, disabled: importing.stopping, title: importing.stopTitle }, importNote);
  }
  if (exportRun?.pending) {
    return result('exporting', exportRun.label, 'active',
      { kind: 'stop-export', label: COPY.stopExport, disabled: exportRun.stopping });
  }
  if (inputs.keeping) {
    const { done, total, stopping, pace, settling = false } = inputs.keeping;
    return { ...result('keeping', stopping ? COPY.stoppingKeep : COPY.keeping(done, total, pace ?? null), 'active',
      { kind: 'stop-keep', label: COPY.stopKeep, disabled: stopping || settling, ...(settling ? { settling: true as const } : {}) }), work: { progress: done / Math.max(1, total) } };
  }
  if (waiting) {
    const left = waiting.leftToProcess ? PROJECT_CARD_COPY.leftToProcess(waiting.leftToProcess) : undefined;
    const { destination } = waiting;
    if (destination.kind === 'review' && destination.section === 'progress') {
      // The grid under the band is the run: the band counts, splits ready from need-you, and stops it.
      const split = runSplit(waiting, inputs);
      const stopping = inputs.run?.stopping === true;
      const pausing = inputs.run?.pausing === true;
      const counted = split.total > 0;
      const stop: CataloguePrimary = {
        kind: 'stop',
        label: COPY.stopRun,
        disabled: stopping,
        ...(pausing ? { pausing: true as const } : {}),
        jobId: destination.jobId,
        view: waiting,
      };
      // A clean export that finished meanwhile is the news until it is dismissed; the run follows as the second line.
      const stage = exportRun && !exportRun.problem ? result('running', exportRun.label || COPY.exportFinished, 'active', stop, waiting.label)
        : result('running', stopping ? COPY.stoppingRun : pausing ? COPY.pausingRun : counted ? COPY.runLive(split.done, split.total) : waiting.label, 'active', stop,
          counted ? COPY.runSplit(split.ready, split.held) : undefined);
      return { ...stage, work: { progress: waiting.progress ?? null }, split };
    }
    // Only a finished, unpaused run carries a ready count, so this never offers Keep over a run Review can resume.
    const results = destination.kind === 'review' && destination.section === 'ready';
    // The page's own count of the finished run, when it gives one (`run.measured` set), is the grid's: a draft over a
    // photo already kept reads Kept there, so the band, Ask, Details and Keep do not count it as ready either. The
    // waiting item's count is the run's drafts, and is used only by a page that does not count.
    const { run } = inputs;
    const pageCounts = results && run !== null && run !== undefined && run.measured !== undefined;
    const ready = pageCounts ? run.ready : results ? waiting.readyCount ?? 0 : 0;
    const setAsideCount = inputs.setAside ?? 0;
    if (pageCounts && ready === 0 && run.held <= setAsideCount && (inputs.needYou ?? 0) === 0) {
      // Nothing of the run is left to keep or decide on the grid: the band reads as the project stands without it
      // (kept, with its export), and says the results set aside, which the grid still pins, instead of "0 need you".
      const standing = catalogueStage({ ...inputs, waiting: null, run: null });
      return setAsideCount > 0
        ? { ...standing, secondary: [standing.secondary, COPY.setAside(setAsideCount)].filter(Boolean).join(' · ') } : standing;
    }
    // Drafts still being measured at full size: the line counts both, and Keep takes only the ones that have passed.
    const measuring = ready > 0 && run && run.measured !== undefined && run.measured < run.ready
      ? { drafts: run.ready, measured: Math.max(0, run.measured) } : null;
    const keepCount = Math.min(measuring ? measuring.measured : ready, run?.keepable ?? Infinity);
    const keepLabel = (inputs.keepLabel ?? COPY.keepReady)(keepCount);
    // With nothing measured yet there is nothing to keep, so the button is absent instead of held. After a changed spot check, looking through the rest comes first and Keep sits beside it.
    const keepHint = run?.checkedWhenKept ? { hint: COPY.checkedWhenKept } : {};
    const keepReady: CataloguePrimary | null = !results || keepCount <= 0 ? null : inputs.lookFirst
      ? { kind: 'look-through', label: COPY.lookThroughRest, jobId: destination.jobId, keep: { label: keepLabel, count: keepCount, review: waiting, ...keepHint } }
      : { kind: 'keep-ready', label: keepLabel, count: keepCount, jobId: destination.jobId, review: waiting, ...keepHint };
    if (ready > 0 && !(exportRun && !exportRun.problem)) {
      // The grid is the result: one line with the counts, the one Keep, and a muted clause that nothing changed yet.
      const needYou = inputs.needYou ?? 0, setAside = inputs.setAside ?? 0;
      const line = measuring ? COPY.measuring(measuring.drafts, measuring.measured, needYou, setAside) : COPY.results(ready, needYou, setAside);
      return result('ready', inputs.resultsHeadline
        ? inputs.resultsHeadline({ line, ready: measuring ? measuring.drafts : ready, measured: measuring ? measuring.measured : null, setAside, needYou })
        : line, waitingTone(waiting), keepReady ?? undefined,
      // Never say "nothing kept yet" once anything was kept; show the real kept count instead.
      [keptTotal > 0 ? COPY.keptSoFar(keptTotal) : COPY.nothingChangedYet,
        run?.spotCheck ? KEEP_JOIN_COPY.spotCheck(run.spotCheck, run.spotChecksLeft) : null].filter(Boolean).join(' · '));
    }
    const checks = secondaryWaiting?.destination.kind === 'review' && secondaryWaiting.destination.section === 'checks'
      ? secondaryWaiting : undefined;
    // Held drafts alone: they are pinned on the grid, and Full Review sits in Details, so the band has no button.
    const primary = keepReady ?? (results ? undefined : { kind: 'waiting', label: catalogueWaitingAction(waiting), waiting });
    // A finished, clean export is the news until it is dismissed: its line leads, and the waiting item (its action
    // unchanged) follows as the secondary line, so the person sees the export landed and what is still left.
    const exported = exportRun && !exportRun.problem;
    // Checks left after a Keep, pinned on the grid: the line names them as the row's heading does, and keeps the kept count.
    const pinnedChecks = waitingStage(waiting) === 'checking' && (inputs.needYou ?? 0) > 0 ? inputs.needYou! : 0;
    if (exported) return result(waitingStage(waiting), exportRun.label || COPY.exportFinished, waitingTone(waiting), primary, waiting.label);
    if (pinnedChecks > 0 || (pageCounts && ready === 0)) {
      // The headline is the grid's own need-you count, which already holds every photo a checks follow-up would name,
      // so that follow-up would only repeat it ("2 need you · 2 need a check"). The line says what else is true: the
      // results set aside and the photos kept, which a person with checks left must still see.
      const setAside = inputs.setAside ?? 0;
      const note = [(checks ? undefined : secondaryWaiting?.label) ?? left ?? importNote, setAside > 0 ? COPY.setAside(setAside) : null,
        keptTotal === 0 ? null : delivery ? COPY.keptSoFar(keptTotal) : COPY.settled(keptTotal), deliveryNote(delivery)].filter(Boolean).join(' · ');
      return result(pinnedChecks > 0 ? 'checking' : waitingStage(waiting), RESULT_GRID_COPY.needYou(pinnedChecks > 0 ? pinnedChecks : inputs.needYou ?? run!.held),
        waitingTone(waiting), primary, note || undefined);
    }
    return result(waitingStage(waiting), waiting.label, waitingTone(waiting), primary,
      secondaryWaiting?.label ?? left ?? importNote ?? deliveryNote(delivery), checks);
  }
  if (exportRun?.problem) {
    return result('export-problem', COPY.exportProblem, 'attention',
      exportRun.canRetryRemaining
        ? { kind: 'export', label: PROJECT_BATCH_EXPORT_COPY.resume, retryRemaining: true }
        : { kind: 'export', label: COPY.exportPhotos },
      exportRun.label);
  }
  // A cull does not take the place of a suggested look: the look keeps the band and the cull follow-up sits beside it.
  const suggesting = photoCount > 0 && withLook === 0 && settledTotal === 0 && !delivery && inputs.canChooseLook
    && (inputs.proposal === 'showing' || inputs.proposal === 'dismissed');
  if (cullWaiting && suggesting) {
    return inputs.proposal === 'showing'
      ? result('no-look', '', 'active', undefined, importNote, cullWaiting)
      : result('no-look', COPY.noLook(photoCount), 'quiet', { kind: 'show-proposal', label: COPY.showProposal }, importNote, cullWaiting);
  }
  if (cullWaiting) {
    return result('sorting', cullWaiting.label, 'quiet', { kind: 'waiting', label: catalogueWaitingAction(cullWaiting), waiting: cullWaiting },
      importNote ?? deliveryNote(delivery));
  }
  if (delivery) {
    const last = COPY.lastExport(delivery.when, delivery.summary);
    if (delivery.changed !== null && delivery.changed > 0) {
      const originalsOnly = delivery.originalsToSend === delivery.changed;
      return result('changed-since-export', originalsOnly ? COPY.originalsToSend(delivery.changed) : COPY.changedSince(delivery.changed), 'quiet', {
        kind: 'export-changed', count: delivery.changed,
        label: PROJECT_DELIVERY_LEDGER_COPY.exportChanged(delivery.changed),
        ariaLabel: PROJECT_DELIVERY_LEDGER_COPY.exportChangedLabel(delivery.changed),
      }, importNote ?? [delivery.originalsToSend && !originalsOnly ? COPY.originalsAmong(delivery.originalsToSend) : null, last].filter(Boolean).join(' · '));
    }
    return result('delivered', last, 'quiet', { kind: 'export', label: COPY.exportAgain },
      importNote ?? (delivery.changed === 0 ? COPY.upToDate : undefined));
  }
  const allSettled = photoCount > 0 && (inputs.setAside ?? 0) === 0 && leftAlone === 0 && settledTotal >= photoCount;
  if (allSettled) {
    // Beside results, the words at Export say how many originals go too; with no result at all, only this line does.
    const breakdown = keptTotal > 0 ? null : COPY.settledWithoutResults(originals);
    return result('settled', COPY.allSettled(photoCount), 'quiet', { kind: 'export', label: COPY.exportPhotos },
      [breakdown, importNote].filter(Boolean).join(' · ') || undefined);
  }
  if (photoCount > 0 && keptTotal > 0) {
    return result('settled', COPY.settled(keptTotal), 'quiet', { kind: 'export', label: COPY.exportPhotos }, importNote);
  }
  if (photoCount > 0) {
    // The suggested look under the band speaks for itself, so the band has no headline of its own while it shows.
    if (inputs.canChooseLook && inputs.proposal === 'showing') {
      return result('no-look', '', 'active', undefined, importNote);
    }
    if (inputs.canChooseLook && inputs.proposal === 'dismissed') {
      return result('no-look', COPY.noLook(photoCount), 'quiet', { kind: 'show-proposal', label: COPY.showProposal }, importNote);
    }
    if (inputs.canChooseLook) {
      return result('no-look', COPY.noLookYet, inputs.firstRun === true ? 'active' : 'quiet', { kind: 'open-looks', label: COPY.openLooks },
        importNote ?? COPY.noLookDetail);
    }
    return result('no-look', COPY.noLook(photoCount), 'quiet', undefined, importNote);
  }
  return result('empty', importNote ?? '', importNote ? 'attention' : 'quiet');
}

/**
 * The band shows whenever it has something to say: a headline, or (beside the suggested look, which has no headline)
 * a note or a follow-up. An empty project with nothing to report has none.
 */
export function projectStatusBandShown(stage: CatalogueStage): boolean {
  return stage.headline.length > 0 || Boolean(stage.secondary) || stage.secondaryChecks !== undefined;
}

/** The band's action is an export: the header's own Export Photos… would be a second way in. */
export function projectStatusBandOffersExport(stage: CatalogueStage): boolean {
  return projectStatusBandShown(stage) && (stage.primary?.kind === 'export' || stage.primary?.kind === 'export-changed');
}

/**
 * The band owns the page's one filled primary when its action is an export, Keep All Ready, Look Through the Rest, Looks… before any look, or Review of photos
 * that need a check (the only thing left for the person to do); otherwise the header's Looks… keeps it. Stop,
 * Review of ready or live results, Apply and Show suggestion stay tinted, so the two never both fill. The band and the header both read this, so they cannot drift apart.
 */
export function projectStatusBandFillsPrimary(stage: CatalogueStage): boolean {
  return projectStatusBandOffersExport(stage)
    || (projectStatusBandShown(stage) && (stage.primary?.kind === 'keep-ready' || stage.primary?.kind === 'look-through' || stage.primary?.kind === 'open-looks' || (stage.stage === 'checking' && stage.primary?.kind === 'waiting')));
}

/**
 * The header's Looks… is the page's filled button only while the band offers no step of its own. A band that says
 * Stop, Review, Apply or Suggest a Look is the line the person is reading: its tinted button is then the strongest on
 * the page, and Looks… beside it stays plain instead of outshining it.
 */
export function catalogueHeaderLooksFills(stage: CatalogueStage): boolean {
  return !projectStatusBandFillsPrimary(stage) && !(projectStatusBandShown(stage) && stage.primary !== undefined);
}

/** Where the failures of one running export sit among its photos, read from the counts each progress report carries. */
export interface ExportFailureTrail {
  readonly processed: number;
  readonly failed: number;
  /** Positions (0-based) of handled photos that failed. */
  readonly failedAt: readonly number[];
}

export const NO_EXPORT_FAILURES: ExportFailureTrail = { processed: 0, failed: 0, failedAt: [] };

/**
 * Folds one progress report into the trail. An export reports after every photo, so a rise in `failed` names the photo
 * just handled; a larger jump (a full disk fails the photos already written too) marks the last photos handled. A
 * report that goes backwards is a new run. Handing back the same report returns the same trail.
 */
export function advanceExportFailures(trail: ExportFailureTrail, progress: { readonly processed: number; readonly failed: number }): ExportFailureTrail {
  const base = progress.processed < trail.processed || progress.failed < trail.failed ? NO_EXPORT_FAILURES : trail;
  if (progress.processed === base.processed && progress.failed === base.failed) return base;
  const fresh = progress.failed - base.failed;
  const marked = new Set(base.failedAt);
  for (let at = Math.max(0, progress.processed - fresh); at < progress.processed; at += 1) marked.add(at);
  return { processed: progress.processed, failed: progress.failed, failedAt: [...marked].sort((a, b) => a - b) };
}

/** The batch the band draws for a running export: real counts, and the photos that failed so far. Null once it is not running. */
export function catalogueExportBatch(view: { readonly phase: string; readonly processed: number; readonly total: number } | null,
  trail: ExportFailureTrail): { readonly done: number; readonly total: number; readonly failedAt?: readonly number[] } | null {
  if (!view || (view.phase !== 'running' && view.phase !== 'stopping') || view.total <= 0) return null;
  const done = Math.max(0, Math.min(view.processed, view.total));
  const failedAt = trail.failedAt.filter(at => at < done);
  return failedAt.length > 0 ? { done, total: view.total, failedAt } : { done, total: view.total };
}

/** Settled photos the pace needs before it is shown, so one fast or slow photo does not set it. */
export const RUNNING_PACE_SETTLE = 3;
const PACE_SMOOTHING = 0.3;
/** Quiet time after the first photo before the pace line says the next one is still being worked on. */
export const RUNNING_STALL_MS = 20_000;

export interface RunPace {
  readonly at: number;
  readonly completed: number;
  /** Photos counted since the first progress tick this view saw; the time before that tick is unknown. */
  readonly settled: number;
  readonly msPerPhoto: number | null;
  readonly primed: boolean;
}

/** Exponential moving average of time per photo; a count that goes backwards (a new run) starts over. */
export function nextRunPace(pace: RunPace | null, completed: number, at: number): RunPace {
  if (!pace || completed < pace.completed) return { at, completed, settled: 0, msPerPhoto: null, primed: false };
  if (completed === pace.completed) return pace;
  if (!pace.primed) return { at, completed, settled: 0, msPerPhoto: null, primed: true };
  const delta = completed - pace.completed;
  const sample = Math.max(0, at - pace.at) / delta;
  const msPerPhoto = pace.msPerPhoto === null ? sample : PACE_SMOOTHING * sample + (1 - PACE_SMOOTHING) * pace.msPerPhoto;
  return { at, completed, settled: pace.settled + delta, msPerPhoto, primed: true };
}

const paceSettled = (pace: RunPace | null): pace is RunPace & { msPerPhoto: number } =>
  Boolean(pace?.msPerPhoto) && (pace?.settled ?? 0) >= RUNNING_PACE_SETTLE;

export function runPaceText(pace: RunPace | null, total: number): string {
  if (!paceSettled(pace)) return RUN_COPY.estimating;
  const perMinute = Math.max(1, Math.round(60_000 / pace.msPerPhoto));
  return RUN_COPY.pace(perMinute, Math.max(0, total - pace.completed) * pace.msPerPhoto / 1000);
}

/**
 * The pace beside a live run's count: a starting note before the first photo, "Almost done." when too few photos
 * remain for a pace to settle, the pace once it has, and a still-working note after a quiet spell. Until there is a
 * number it is empty: the slot shows nothing instead of a sentence about working one out.
 */
export function runPaceLine(pace: RunPace | null, completed: number, total: number, stalled: boolean): string {
  if (completed === 0) return RUN_COPY.starting;
  const base = completed < total && paceSettled(pace) ? runPaceText(pace, total) : total - completed < RUNNING_PACE_SETTLE ? RUN_COPY.almostDone : '';
  return stalled ? [base, RUN_COPY.stillOnNext].filter(Boolean).join(' ') : base;
}
