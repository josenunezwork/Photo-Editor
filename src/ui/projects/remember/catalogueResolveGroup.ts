import { smallerLocalMethodCanvas } from '@/lib/automation/generalImage/methodLocalFraming';
import type { GeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import type { ReviewStillHeld } from '@/ui/projects/project-methods-lazy/projectMethodReviewResolve';
import { recordPersonChoices } from './recordChoice';

export type PageChoice = 'keep-size' | 'smaller-result';

type ResolveEntry = typeof import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve').resolveNeedCheckGroupInReview;
type ResolveInput = Parameters<ResolveEntry>[0];

/**
 * Rows of one "Too small" group this choice can act on. Pure. The list only sets the button's count and what is
 * sent: the entry re-checks every photo. It is never wider than Review's own buttons for the same rows
 * (`ProjectMethodNeedCheckGroups.tsx`): Keep Own Size needs the row to carry `keepSizeEligible: true` (Review would
 * otherwise need the look's size profile), and Smaller Result needs the look and the row's source size.
 */
export function pageChoiceOrdinals(
  rows: readonly ProjectMethodResultRow[],
  choice: PageChoice,
  look?: GeneralImageMethodDefinition | null,
): readonly number[] {
  const artifact = look?.schema === 'general-image-method-v6' ? look.artifact : null;
  return rows.filter(row => {
    const failures = row.failure?.failures;
    if (row.state !== 'needs-check' || failures?.length !== 1 || failures[0] !== 'source-enlargement-required') return false;
    if (choice === 'keep-size') return row.failure?.keepSizeEligible === true && artifact?.whenTooSmall !== 'keep-size';
    const source = row.failure?.sourceSize;
    return Boolean(artifact && source && smallerLocalMethodCanvas(artifact.targetProfile, source));
  }).map(row => row.ordinal);
}

export interface PageResolveOutcome {
  readonly requested: number;
  /** Ordinals that now hold a draft made with this choice. */
  readonly promoted: readonly number[];
  readonly stillNeedYou: number;
  /** Why, one entry for every photo that still needs the person; left out unless the entry answered for all of them. */
  readonly why?: readonly ReviewStillHeld[];
}

export interface PageResolvePorts {
  readonly resolve: ResolveEntry;
  readonly database: ResolveInput['database'];
  readonly readSource: ResolveInput['readSource'];
  readonly subjectEvidence?: ResolveInput['subjectEvidence'];
  readonly listItems: (jobId: string) => Promise<{ readonly items: readonly { readonly ordinal: number; readonly status: string; readonly methodResult?: unknown }[] }>;
  readonly refresh: () => Promise<unknown>;
}

/**
 * The page's real ports, loaded on the press so this module stays light. `readSource` may ask for file permission:
 * the call is always a person's press.
 */
async function pagePorts(): Promise<PageResolvePorts> {
  const [{ resolveNeedCheckGroupInReview }, { automationJobsDatabase }, { readSource }, { browserProjectMethodSubjectEvidence }, { useAutomationJobsStore }] = await Promise.all([
    import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve'),
    import('@/lib/automation/project/jobs/database'),
    import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
    import('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject'),
    import('@/state/automationJobsStore'),
  ]);
  return {
    resolve: resolveNeedCheckGroupInReview,
    database: automationJobsDatabase,
    readSource,
    subjectEvidence: browserProjectMethodSubjectEvidence,
    listItems: jobId => automationJobsDatabase.listItems(jobId),
    refresh: () => useAutomationJobsStore.getState().refresh(),
  };
}

type ItemList = Awaited<ReturnType<PageResolvePorts['listItems']>>['items'];
const holdsResult = (items: ItemList, ordinal: number) =>
  items.some(item => item.ordinal === ordinal && item.status === 'succeeded' && item.methodResult !== undefined && item.methodResult !== null);

/**
 * Runs Review's own group entry from the project page with Review closed. Never throws. `promoted` is a before/after
 * diff of the run's items, so a photo that already held a result is never counted as made by this press. The diff is
 * taken also when the entry throws or is stopped part way: drafts it made before that are counted, never lost.
 */
export async function resolveGroupOnPage(input: {
  readonly project: LibraryProject; readonly jobId: string; readonly choice: PageChoice;
  readonly ordinals: readonly number[]; readonly signal?: AbortSignal;
  readonly onProgress?: (done: number, total: number) => void;
  /** Wraps the subject evidence, so the caller hears when a photo needed the look model. */
  readonly watchSubject?: (evidence: PageResolvePorts['subjectEvidence']) => PageResolvePorts['subjectEvidence'];
}, ports?: PageResolvePorts): Promise<PageResolveOutcome> {
  const { project, jobId, choice, ordinals, signal, onProgress, watchSubject } = input;
  const requested = ordinals.length;
  const nothing: PageResolveOutcome = { requested, promoted: [], stillNeedYou: requested };
  if (requested === 0) return nothing;
  let p: PageResolvePorts;
  try { p = ports ?? await pagePorts(); } catch { return nothing; }
  const refresh = () => p.refresh().catch(() => undefined);
  let before: ItemList;
  try { before = (await p.listItems(jobId)).items; } catch { await refresh(); return nothing; }
  const held = new Map<number, ReviewStillHeld>();
  const subjectEvidence = watchSubject ? watchSubject(p.subjectEvidence) : p.subjectEvidence;
  try {
    await p.resolve({
      jobId, ordinals, override: choice, project, database: p.database, readSource: p.readSource,
      onStillHeld: (ordinal, why) => { held.set(ordinal, why); },
      ...(subjectEvidence ? { subjectEvidence } : {}),
      ...(signal ? { signal } : {}), ...(onProgress ? { onProgress } : {}),
    });
  } catch { /* Stopped or failed part way: what it made before that is read below. */ }
  let promoted: number[] = [];
  try {
    const after = (await p.listItems(jobId)).items;
    promoted = ordinals.filter(ordinal => !holdsResult(before, ordinal) && holdsResult(after, ordinal));
  } catch { promoted = []; }
  await refresh();
  const made = new Set(promoted);
  const left = ordinals.filter(ordinal => !made.has(ordinal));
  const why = left.flatMap(ordinal => { const heard = held.get(ordinal); return heard === undefined ? [] : [heard]; });
  const answered = left.length > 0 && why.length === left.length;
  return { requested, promoted, stillNeedYou: requested - promoted.length, ...(answered ? { why } : {}) };
}

/**
 * Runs the choice through `resolveGroupOnPage` and records it, as the person's, for the photos it promoted only (a
 * photo the choice left needing the person, or that already held a result, is not recorded). Never throws; the
 * record write is not awaited, so it never delays the person's result. Review and the page both call this.
 */
export async function resolveAndRecordChoice(input: Parameters<typeof resolveGroupOnPage>[0] & {
  readonly rows: readonly Pick<ProjectMethodResultRow, 'ordinal' | 'documentRefId'>[];
}, ports?: PageResolvePorts, record: typeof recordPersonChoices = recordPersonChoices): Promise<PageResolveOutcome> {
  const { rows, ...resolveInput } = input;
  const outcome = await resolveGroupOnPage(resolveInput, ports);
  const refs = new Map(rows.map(row => [row.ordinal, row.documentRefId]));
  const made = outcome.promoted.flatMap(ordinal => {
    const refId = refs.get(ordinal);
    return refId ? [{ ordinal, refId, reason: 'source-enlargement-required' as const, outcome: input.choice }] : [];
  });
  if (made.length) void record(input.project, input.jobId, made).catch(() => 0);
  return outcome;
}
