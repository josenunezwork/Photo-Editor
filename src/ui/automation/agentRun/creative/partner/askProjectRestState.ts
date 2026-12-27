import { CATALOGUE_LOOK_PROPOSAL_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { PROJECT_STATUS_BAND_COPY as BAND_COPY } from '@/ui/projects/catalogue-flow/projectStatusBandCopy';
import { catalogueStage, type CatalogueStage, type CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { HAND_BUILT_MAX_MARGIN } from '@/lib/automation/generalImage/methodHandBuiltLimits';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { ASK_PROJECT_REST_COPY as COPY } from './askSetCopy';

export type AskProjectRestStageGroup = 'no-look' | 'running' | 'results-waiting' | 'kept' | 'other';

export interface AskProjectLookOnPage {
  /** Plain one-line description of the look on the page (e.g. "White · Square · Roomy framing"). */
  readonly summary: string;
  /** Current look settings; tunes the 3–4 look-change chips so every chip changes the look. */
  readonly settings?: HandBuiltMethodSettings;
  /** Number of photos the look will run on, without those left alone; defaults to `band.photoCount` when omitted. */
  readonly photoCount?: number;
  /**
   * Every photo the look could run on, those left alone included: the strip's own total, so both buttons say "All" in
   * the same cases. Defaults to `band.photoCount`, which also counts photos a look cannot run on yet.
   */
  readonly photoTotal?: number;
  /** Whether the strip's "Use This Look on …" is ready to start (defaults to true). */
  readonly ready?: boolean;
}

export interface AskProjectRestStateInput {
  /** The same inputs passed to `catalogueStage` for the page band, so Ask and the band never disagree. */
  readonly band: CatalogueStageInputs;
  /**
   * Optional explicit counts from a live or finished run (e.g. held count during a live run, which `ProjectWaiting`
   * does not carry in `secondaryWaiting`). When omitted, counts are read from `band` and `catalogueStage(band)`.
   */
  readonly runCounts?: {
    readonly done?: number;
    readonly total?: number;
    readonly held?: number;
  };
  /** The suggested look currently shown on the page, read in the `no-look` stage. */
  readonly lookOnPage?: AskProjectLookOnPage | null;
  /** Number of selected photos when a selection narrows the scope; 0 or omitted means the whole project. */
  readonly selectedCount?: number;
  /** Group count and need-you reason label when a 1-photo selection came from "Fix with Ask" on a group of >1. */
  readonly heldGroup?: { readonly count: number; readonly reasonLabel: string } | null;
}

export type AskProjectRestStep =
  | { readonly kind: 'apply-look'; readonly label: string; readonly count: number; readonly primary: true }
  | { readonly kind: 'show-proposal'; readonly label: string; readonly primary: boolean }
  | { readonly kind: 'keep-ready'; readonly label: string; readonly count: number; readonly jobId: string; readonly primary: true }
  | { readonly kind: 'show-held'; readonly label: string; readonly count: number; readonly jobId?: string; readonly primary: boolean }
  | { readonly kind: 'export'; readonly label: string; readonly count: number; readonly primary: true }
  | { readonly kind: 'export-changed'; readonly label: string; readonly count: number; readonly primary: true }
  | { readonly kind: 'show-todo'; readonly label: string; readonly count: number; readonly primary: false }
  | { readonly kind: 'use-look-on-new'; readonly label: string; readonly count: number; readonly waiting: ProjectWaiting; readonly primary: boolean }
  | { readonly kind: 'change-look'; readonly label: string; readonly primary: false }
  | { readonly kind: 'open-waiting'; readonly label: string; readonly waiting: ProjectWaiting; readonly primary: boolean }
  | { readonly kind: 'stop-import'; readonly label: string; readonly disabled: boolean; readonly primary: false }
  | { readonly kind: 'stop-export'; readonly label: string; readonly disabled: boolean; readonly primary: false }
  | { readonly kind: 'stop-keep'; readonly label: string; readonly disabled: boolean; readonly primary: false };

export interface AskProjectLookChangeOption {
  readonly id: 'background' | 'room' | 'shadow' | 'size';
  readonly label: string;
  readonly words: string;
}

export interface AskProjectLookRow {
  readonly summary: string;
  readonly primaryLabel: string;
  readonly photoCount: number;
  readonly ready: boolean;
}

export type AskProjectRestScope =
  | { readonly kind: 'project'; readonly count: number }
  | { readonly kind: 'selection'; readonly count: number; readonly label: string };

export interface AskProjectRestState {
  /** The exact stage `catalogueStage(input.band)` returned for the band. */
  readonly bandStage: CatalogueStage;
  readonly group: AskProjectRestStageGroup;
  readonly scope: AskProjectRestScope;
  /** One status sentence for where the project (or selection) stands. */
  readonly sentence: string;
  /** At most three next steps, in priority order. */
  readonly steps: readonly AskProjectRestStep[];
  /** The look on the page as one row; present in `no-look` when a look proposal is active. */
  readonly lookRow: AskProjectLookRow | null;
  /** Three or four one-tap changes to the look on the page; present alongside `lookRow`. */
  readonly lookChanges: readonly AskProjectLookChangeOption[];
}

const PROGRESS_COUNTS = /(\d+)\s+of\s+(\d+)/;
const LEADING_COUNT = /(\d+)/;
const ROOM_STEP = 0.05;
const MAX_STEPS = 3;

function leadingCount(text: string | undefined): number {
  if (!text) return 0;
  const match = LEADING_COUNT.exec(text);
  return match ? Number(match[1]) : 0;
}

function progressCounts(headline: string, runCounts?: AskProjectRestStateInput['runCounts']): { done: number; total: number } | null {
  if (runCounts?.done !== undefined && runCounts?.total !== undefined && runCounts.total > 0) {
    return { done: Math.max(0, Math.min(runCounts.done, runCounts.total)), total: runCounts.total };
  }
  const match = PROGRESS_COUNTS.exec(headline);
  if (!match) return null;
  const done = Number(match[1]);
  const total = Number(match[2]);
  return total > 0 ? { done: Math.max(0, Math.min(done, total)), total } : null;
}

function lookChangeOptions(settings?: HandBuiltMethodSettings): readonly AskProjectLookChangeOption[] {
  const bg = settings?.background.toLowerCase() ?? '#ffffff';
  const margin = settings?.margin ?? 0.075;
  const shadow = settings?.shadow ?? 'keep';
  const size = settings?.size;
  const options: AskProjectLookChangeOption[] = [
    bg === '#ffffff'
      ? { id: 'background', label: COPY.lookChangeChip.lightGrey, words: COPY.lookChangeLightGrey }
      : { id: 'background', label: COPY.lookChangeChip.white, words: COPY.lookChangeWhite },
    margin + ROOM_STEP <= HAND_BUILT_MAX_MARGIN + 1e-9
      ? { id: 'room', label: COPY.lookChangeChip.moreRoom, words: COPY.lookChangeMoreRoom }
      : { id: 'room', label: COPY.lookChangeChip.lessRoom, words: COPY.lookChangeLessRoom },
    shadow === 'add'
      ? { id: 'shadow', label: COPY.lookChangeChip.noShadow, words: COPY.lookChangeNoShadow }
      : { id: 'shadow', label: COPY.lookChangeChip.softShadow, words: COPY.lookChangeSoftShadow },
  ];
  if (!size || size.width !== 2000 || size.height !== 2000) {
    options.push({ id: 'size', label: COPY.lookChangeChip.square2000, words: COPY.lookChangeSquare2000 });
  }
  return options;
}

function newPhotosWaiting(band: CatalogueStageInputs): { readonly waiting: ProjectWaiting; readonly count: number } | null {
  for (const candidate of [band.waiting, band.secondaryWaiting]) {
    if (candidate?.destination.kind === 'new-photos' && candidate.destination.photoIds.length > 0) {
      return { waiting: candidate, count: candidate.destination.photoIds.length };
    }
  }
  return null;
}

function reviewJobId(waiting: ProjectWaiting | null | undefined): string | undefined {
  return waiting?.destination.kind === 'review' ? waiting.destination.jobId : undefined;
}

function stageGroup(bandStage: CatalogueStage, band: CatalogueStageInputs): AskProjectRestStageGroup {
  switch (bandStage.stage) {
    case 'no-look': return 'no-look';
    case 'running': return 'running';
    case 'ready':
    case 'checking': return 'results-waiting';
    case 'settled':
    case 'delivered':
    case 'changed-since-export': return 'kept';
    case 'new-photos': return band.keptCount > 0 ? 'kept' : 'other';
    default: return 'other';
  }
}

/**
 * Derives project Ask's rest state directly from `catalogueStage(band)` so Ask and the page band always report the
 * same stage and counts. When a photo selection narrows the scope, whole-project steps (such as Keep N or Export N)
 * are withheld.
 */
export function askProjectRestState(input: AskProjectRestStateInput): AskProjectRestState {
  const { band, runCounts, lookOnPage = null, selectedCount = 0, heldGroup = null } = input;
  const bandStage = catalogueStage(band);
  const group = stageGroup(bandStage, band);

  // A selection narrows Ask's scope to those photos: never offer whole-project band steps.
  if (selectedCount > 0) {
    const reason = heldGroup?.reasonLabel.trim() ?? '';
    const label = selectedCount === 1 && heldGroup && Number.isInteger(heldGroup.count) && heldGroup.count > 1 && reason.length > 0
      ? COPY.heldGroupScope(heldGroup.count, reason)
      : COPY.selectionScope(selectedCount);
    return {
      bandStage,
      group,
      scope: { kind: 'selection', count: selectedCount, label },
      sentence: label,
      steps: [],
      lookRow: null,
      lookChanges: [],
    };
  }

  const scope: AskProjectRestScope = { kind: 'project', count: band.photoCount };
  const base = (
    sentence: string,
    steps: readonly AskProjectRestStep[],
    lookRow: AskProjectLookRow | null = null,
    lookChanges: readonly AskProjectLookChangeOption[] = [],
  ): AskProjectRestState => ({
    bandStage,
    group,
    scope,
    sentence,
    steps: steps.slice(0, MAX_STEPS),
    lookRow,
    lookChanges,
  });

  if (bandStage.stage === 'no-look') {
    if (lookOnPage) {
      const count = lookOnPage.photoCount ?? band.photoCount;
      const primaryLabel = CATALOGUE_LOOK_PROPOSAL_COPY.applyTo(count, lookOnPage.photoTotal ?? band.photoCount);
      return base(
        COPY.noLookSuggested(count),
        [{ kind: 'apply-look', label: primaryLabel, count, primary: true }],
        { summary: lookOnPage.summary, primaryLabel, photoCount: count, ready: lookOnPage.ready ?? true },
        lookChangeOptions(lookOnPage.settings),
      );
    }
    if (bandStage.primary?.kind === 'show-proposal') {
      return base(COPY.noLookStatus(band.photoCount), [
        { kind: 'show-proposal', label: bandStage.primary.label, primary: true },
      ]);
    }
    return base(
      COPY.noLookStatus(band.photoCount),
      band.canChooseLook ? [{ kind: 'change-look', label: COPY.changeLook, primary: false }] : [],
    );
  }

  if (bandStage.stage === 'running') {
    const counts = progressCounts(bandStage.headline, runCounts);
    const held = runCounts?.held ?? leadingCount(bandStage.secondaryChecks?.label ?? band.secondaryWaiting?.label);
    const sentence = counts ? COPY.running(counts.done, counts.total, held) : bandStage.headline;
    const jobId = reviewJobId(bandStage.secondaryChecks) ?? reviewJobId(band.waiting);
    const steps: AskProjectRestStep[] = held > 0
      ? [{ kind: 'show-held', label: COPY.showHeld(held), count: held, jobId, primary: false }]
      : [];
    return base(sentence, steps);
  }

  if (bandStage.stage === 'ready') {
    // `catalogueStage` maps a stopped/paused run to `'ready'` with `section === 'stopped'`; keep its own action
    // instead of reading its "Stopped at N of M" headline as a ready count.
    if (band.waiting?.destination.kind === 'review' && band.waiting.destination.section === 'stopped') {
      const steps: AskProjectRestStep[] = [];
      if (bandStage.primary?.kind === 'waiting') {
        steps.push({ kind: 'open-waiting', label: bandStage.primary.label, waiting: bandStage.primary.waiting, primary: true });
      }
      steps.push({ kind: 'change-look', label: COPY.changeLook, primary: false });
      return base(bandStage.headline, steps);
    }
    // While drafts are measured at full size Ask says what the band says and offers the band's Keep, or none: Keep
    // takes only measured drafts, so with none measured there is nothing to keep yet.
    const measuring = band.run?.measured !== undefined && band.run.measured < band.run.ready;
    // Keep's count is the band's, whether its Keep leads or sits beside Look Through the Rest; with no Keep on the
    // band there is none here either (a ready count can hold drafts that wait for a spot check).
    const primary = bandStage.primary;
    const bandKeep = primary?.kind === 'keep-ready' ? { count: primary.count, jobId: primary.jobId }
      : primary?.kind === 'look-through' ? { count: primary.keep.count, jobId: primary.jobId } : null;
    const readyCount = measuring ? 0 : band.run?.measured !== undefined ? band.run.ready
      : bandKeep?.count ?? band.waiting?.readyCount ?? leadingCount(bandStage.headline);
    const keepCount = bandKeep?.count ?? 0;
    // The band's own need-you count (the grid's), never a waiting item's label: the two settle at different times.
    const heldCount = runCounts?.held ?? band.needYou ?? leadingCount(bandStage.secondaryChecks?.label ?? band.secondaryWaiting?.label);
    const readyJobId = bandKeep?.jobId ?? reviewJobId(band.waiting) ?? '';
    const heldJobId = reviewJobId(bandStage.secondaryChecks) ?? reviewJobId(band.secondaryWaiting) ?? readyJobId;
    const steps: AskProjectRestStep[] = [];
    if (keepCount > 0 && band.canKeepReady !== false) {
      steps.push({ kind: 'keep-ready', label: COPY.keepReady(keepCount), count: keepCount, jobId: readyJobId, primary: true });
    }
    if (heldCount > 0) {
      steps.push({ kind: 'show-held', label: COPY.showHeld(heldCount), count: heldCount, jobId: heldJobId, primary: steps.length === 0 });
    }
    steps.push({ kind: 'change-look', label: COPY.changeLook, primary: false });
    return base(measuring ? bandStage.headline : COPY.resultsWaiting(readyCount, heldCount), steps);
  }

  if (bandStage.stage === 'checking') {
    const heldCount = runCounts?.held ?? leadingCount(bandStage.headline);
    const heldJobId = reviewJobId(band.waiting);
    const steps: AskProjectRestStep[] = [];
    if (heldCount > 0) {
      steps.push({ kind: 'show-held', label: COPY.showHeld(heldCount), count: heldCount, jobId: heldJobId, primary: true });
    }
    steps.push({ kind: 'change-look', label: COPY.changeLook, primary: false });
    return base(COPY.resultsWaiting(0, heldCount), steps);
  }

  if (bandStage.stage === 'settled' || bandStage.stage === 'delivered' || bandStage.stage === 'changed-since-export'
    || (bandStage.stage === 'new-photos' && band.keptCount > 0)) {
    const { keptCount } = band;
    // The band's Export count, which sends photos left alone too; the sentence still counts the kept ones.
    const exportCount = band.exportCount ?? (keptCount || band.photoCount);
    const fresh = newPhotosWaiting(band);
    const steps: AskProjectRestStep[] = [];
    if (bandStage.primary?.kind === 'export-changed') {
      steps.push({ kind: 'export-changed', label: COPY.exportChanged(bandStage.primary.count), count: bandStage.primary.count, primary: true });
    } else if (bandStage.primary?.kind === 'show-todo') {
      steps.push({ kind: 'show-todo', label: bandStage.primary.label, count: bandStage.primary.count, primary: false });
    } else if (exportCount > 0) {
      steps.push({ kind: 'export', label: COPY.exportCount(exportCount), count: exportCount, primary: true });
    }
    steps.push({ kind: 'change-look', label: COPY.changeLook, primary: false });
    if (fresh) {
      steps.push({ kind: 'use-look-on-new', label: COPY.applyLookToNew(fresh.count), count: fresh.count, waiting: fresh.waiting, primary: false });
    }
    // Results set aside in the run stay on the grid; Ask says so beside the kept count, as the band does.
    const setAside = band.setAside ?? 0;
    // With nothing kept (originals only, all left out, or an export without a look) Ask says the band's own line.
    const standing = bandStage.primary?.kind === 'show-todo' ? bandStage.headline
      : keptCount > 0 ? COPY.kept(keptCount)
      : bandStage.stage === 'settled' && bandStage.secondary ? `${bandStage.headline} · ${bandStage.secondary}` : bandStage.headline;
    const sentence = setAside > 0 ? `${standing} · ${BAND_COPY.setAside(setAside)}` : standing;
    // An Export that also sends photos without the look says the split, as the band's Export does, so "Export 6"
    // beside "5 photos" is never unexplained.
    const split = steps[0]?.kind === 'export' && band.exportSplit ? BAND_COPY.exportSplit(band.exportSplit) : null;
    return base(split ? `${sentence}. ${COPY.exportSplit(exportCount, split)}` : sentence, steps);
  }

  if (bandStage.stage === 'new-photos') {
    const fresh = newPhotosWaiting(band);
    const steps: AskProjectRestStep[] = fresh
      ? [
        { kind: 'use-look-on-new', label: COPY.applyLookToNew(fresh.count), count: fresh.count, waiting: fresh.waiting, primary: true },
        { kind: 'change-look', label: COPY.changeLook, primary: false },
      ]
      : [{ kind: 'change-look', label: COPY.changeLook, primary: false }];
    return base(bandStage.headline, steps);
  }

  if (bandStage.stage === 'importing' && bandStage.primary?.kind === 'stop-import') {
    return base(bandStage.headline, [{ kind: 'stop-import', label: bandStage.primary.label, disabled: bandStage.primary.disabled, primary: false }]);
  }
  if (bandStage.stage === 'exporting' && bandStage.primary?.kind === 'stop-export') {
    return base(bandStage.headline, [{ kind: 'stop-export', label: bandStage.primary.label, disabled: bandStage.primary.disabled, primary: false }]);
  }
  if (bandStage.stage === 'keeping' && bandStage.primary?.kind === 'stop-keep') {
    return base(bandStage.headline, [{ kind: 'stop-keep', label: bandStage.primary.label, disabled: bandStage.primary.disabled, primary: false }]);
  }
  if (bandStage.stage === 'export-problem') {
    const count = band.exportCount ?? (band.keptCount || band.photoCount);
    return base(bandStage.headline, [{ kind: 'export', label: COPY.exportCount(count), count, primary: true }]);
  }
  if (bandStage.stage === 'stale-look' || bandStage.stage === 'sorting') {
    const steps: AskProjectRestStep[] = [];
    if (bandStage.primary?.kind === 'waiting') {
      steps.push({ kind: 'open-waiting', label: bandStage.primary.label, waiting: bandStage.primary.waiting, primary: true });
    }
    if (bandStage.stage === 'stale-look') {
      steps.push({ kind: 'change-look', label: COPY.changeLook, primary: false });
    }
    return base(bandStage.headline, steps);
  }

  return base(bandStage.headline || COPY.empty, []);
}
