/**
 * Which held photos Review may suggest one click for, from the project's own shadow-note record. Pure and gated:
 * it returns data only, never applies anything. A choice exists only when the person's switch is on, the photo is
 * still held for a size reason the project may relax, and the project agreed with that suggestion often enough on
 * earlier jobs (this job never counts toward its own bar).
 */
import { DENIED_ADJUSTMENT_REASONS } from './projectInference';
import { normalizeHoldReason, type ContextHoldReason, type ContextNoteV1 } from './contextTypes';
import { scoreShadowNotes, type ScoredDecisionInput, type ScoredNoteInput } from './shadowNoteScore';

/** Decided notes (agreed + contrary) the earlier jobs must hold for the reason and override. */
export const PRESELECT_MIN_DECIDED = 10;
/** agreed / decided must reach this. */
export const PRESELECT_MIN_PRECISION = 0.9;
/** Distinct earlier jobs that must each have at least one decided note. */
export const PRESELECT_MIN_JOBS = 2;

export type PreselectOverride = 'keep-size' | 'smaller-result';

/** The only hold reason and overrides a suggestion may offer (as `projectInference.ts` relaxes them). */
const PRESELECT_REASON: ContextHoldReason = 'source-enlargement-required';
const OVERRIDES: ReadonlySet<string> = new Set<PreselectOverride>(['keep-size', 'smaller-result']);

/** One job's notes as `readContextNotes` returns them; `updatedAt` is when its notes were last written. */
export interface PreselectNotesJob {
  readonly jobId: string;
  readonly updatedAt: number;
  readonly notes: readonly ContextNoteV1[];
}

/** A row Review still shows as held, with its raw hold failures. */
export interface PreselectHeldRow {
  readonly ordinal: number;
  readonly state: string;
  readonly failures: readonly string[];
  readonly hasFailedCapability?: boolean;
  readonly keepSizeEligible?: boolean;
}

export interface PreselectChoice {
  readonly reason: ContextHoldReason;
  readonly override: PreselectOverride;
  readonly ordinals: readonly number[];
  readonly agreed: number;
  readonly decided: number;
  readonly jobs: number;
}

export interface PreselectInput {
  readonly notes: readonly PreselectNotesJob[];
  readonly events: readonly ScoredDecisionInput[];
  readonly jobId: string;
  readonly heldRows: readonly PreselectHeldRow[];
  readonly switchOn: boolean;
}

const offerable = (reason: string, wouldApply: string): wouldApply is PreselectOverride =>
  reason === PRESELECT_REASON && !DENIED_ADJUSTMENT_REASONS.has(reason) && OVERRIDES.has(wouldApply);

/**
 * The earlier jobs' agreement for one reason and override: notes of every job except `jobId` whose suggestion was
 * that override, scored against the person's later decisions. Each job is scored on its own so jobs can be counted.
 */
export function earlierJobAgreement(notes: readonly PreselectNotesJob[], events: readonly ScoredDecisionInput[],
  jobId: string, reason: ContextHoldReason, override: PreselectOverride) {
  let agreed = 0;
  let decided = 0;
  let jobs = 0;
  for (const job of notes) {
    if (job.jobId === jobId) continue;
    const scored: ScoredNoteInput[] = job.notes
      .filter(note => note.jobId === job.jobId && note.holdReason === reason && note.wouldApply === override)
      .map(note => ({ ...note, recordedAt: job.updatedAt }));
    if (!scored.length) continue;
    const counts = scoreShadowNotes(scored, events.filter(event => event.jobId === job.jobId)).byHoldReason[reason];
    if (!counts) continue;
    const jobDecided = counts.agreed + counts.contrary;
    if (jobDecided > 0) jobs++;
    agreed += counts.agreed;
    decided += jobDecided;
  }
  return { agreed, decided, jobs };
}

export const passesPreselectBar = ({ agreed, decided, jobs }: { agreed: number; decided: number; jobs: number }) =>
  decided >= PRESELECT_MIN_DECIDED && agreed / decided >= PRESELECT_MIN_PRECISION && jobs >= PRESELECT_MIN_JOBS;

/**
 * This job's held rows that a note could turn into a suggestion, grouped by hold reason, before the earlier-jobs bar.
 * A reason whose notes disagree on the override gives nothing. Used to decide whether decisions need reading at all.
 */
export function preselectCandidates({ notes, jobId, heldRows, switchOn }: Omit<PreselectInput, 'events'>):
{ readonly reason: ContextHoldReason; readonly override: PreselectOverride; readonly ordinals: readonly number[] }[] {
  if (!switchOn) return [];
  const current = notes.find(job => job.jobId === jobId);
  if (!current) return [];
  const notesByOrdinal = new Map(current.notes.filter(note => note.jobId === jobId).map(note => [note.ordinal, note] as const));
  const groups = new Map<ContextHoldReason, { overrides: Set<PreselectOverride>; ordinals: Set<number> }>();
  for (const row of heldRows) {
    if (row.state !== 'needs-check' || row.hasFailedCapability || row.failures.length !== 1) continue;
    const note = notesByOrdinal.get(row.ordinal);
    if (!note || !offerable(note.holdReason, note.wouldApply)) continue;
    if (row.failures[0] !== PRESELECT_REASON || normalizeHoldReason(row.failures[0]) !== note.holdReason) continue;
    if (note.wouldApply === 'keep-size' && row.keepSizeEligible === false) continue;
    let group = groups.get(note.holdReason);
    if (!group) { group = { overrides: new Set(), ordinals: new Set() }; groups.set(note.holdReason, group); }
    group.overrides.add(note.wouldApply);
    group.ordinals.add(row.ordinal);
  }
  return [...groups].filter(([, group]) => group.overrides.size === 1)
    .map(([reason, group]) => ({ reason, override: [...group.overrides][0], ordinals: [...group.ordinals].sort((a, b) => a - b) }))
    .sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0));
}

/** Which part of the earlier-jobs bar a candidate still misses. */
export type PreselectShortfall = 'decided' | 'precision' | 'jobs';

/** One candidate with its earlier-jobs agreement, whether it passes the bar, and which parts it misses. */
export interface PreselectStatus extends PreselectChoice {
  readonly passes: boolean;
  readonly short: readonly PreselectShortfall[];
}

/**
 * Every candidate (`preselectCandidates`) scored against the earlier jobs, passing or not, sorted by reason. Pure;
 * Review uses it to say how close the project is when nothing passes yet.
 */
export function preselectStatus(input: PreselectInput): PreselectStatus[] {
  return preselectCandidates(input).map(candidate => {
    const score = earlierJobAgreement(input.notes, input.events, input.jobId, candidate.reason, candidate.override);
    const short: PreselectShortfall[] = [];
    if (score.decided < PRESELECT_MIN_DECIDED) short.push('decided');
    if (!(score.decided > 0 && score.agreed / score.decided >= PRESELECT_MIN_PRECISION)) short.push('precision');
    if (score.jobs < PRESELECT_MIN_JOBS) short.push('jobs');
    return { ...candidate, ...score, passes: passesPreselectBar(score), short };
  });
}

/** The suggestions Review may show, one per hold reason, sorted by reason. Empty unless every gate passes. */
export function preselectChoices(input: PreselectInput): PreselectChoice[] {
  return preselectStatus(input).filter(status => status.passes)
    .map(({ reason, override, ordinals, agreed, decided, jobs }) => ({ reason, override, ordinals, agreed, decided, jobs }));
}
