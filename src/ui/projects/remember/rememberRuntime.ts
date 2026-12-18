/**
 * The real ports for remembered choices (ADR draft-ps-m4-remember). The page hook `useRememberedChoices` loads this file
 * with `import()` only; Review's resolve entry, the subject reader and the quiet photo reader load later still, on the
 * first draft a remembered choice makes. Every function takes its reads and writes as `deps` so its test can pass made
 * rows; the page always uses `realRememberDeps()`.
 */
import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { readReviewLedger, type ReviewLedgerEntry } from '@/lib/automation/project/context/reviewLedgerStore';
import { automationJobsDatabase, type AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { projectMethodJobs } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { methodReviewFailureDigest } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import {
  applyRememberedAfterRun, bindRunAtStart, turnOnRememberedChoice,
  type ApplyOutcome, type ApplyPorts, type HeldItem, type RememberedOverride,
} from '@/lib/automation/project/record/applyRememberedFixes';
import { projectRecord } from '@/lib/automation/project/record/projectRecordHandle';
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventType, RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import { isRecordHash, type ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import type { RunBindingV1 } from '@/lib/automation/project/record/recordStores';
import type { RememberedFixV1 } from '@/lib/automation/project/record/rememberedFix';
import type { LibraryProject } from '@/lib/library/types';
import { createProjectMethodGroupDecisions, type GroupDecisionRead } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes, type LoadedFixes } from '@/ui/projects/projectMethodFixes';
import { addHoldKeepingOthers } from '@/ui/projects/projectMethodReviewHolds';

export type { RememberedOverride };

// ── The ledger port. These shapes are the ones `record/rememberLedger.ts` declares; the integrator deletes this copy. ──

export interface RememberOfferV1 {
  readonly lookMethodId: string;
  readonly reason: ContextHoldReason;
  readonly override: RememberedOverride;
  /** The person's own choices of this override for this reason. */
  readonly photos: number;
  /** Runs those choices were made in. */
  readonly runs: number;
  /** `seq` of the contributing 'choice-made' events, ascending, the newest MAX_FIX_SOURCE_EVENTS. */
  readonly fromEventSeqs: readonly number[];
}
export interface AskAgainV1 {
  readonly lookMethodId: string;
  readonly reason: ContextHoldReason;
  readonly outcome: 'original' | 'omit';
  readonly photos: number;
  readonly runs: number;
}
export interface RememberedTouchV1 {
  readonly fixId: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly refId: string;
  readonly reason: ContextHoldReason;
  readonly override: RememberedOverride;
  /** `seq` of the 'choice-made' event written when it was applied. */
  readonly seq: number;
  readonly now: 'draft' | 'kept';
}
export interface LedgerInput {
  readonly lookMethodId: string;
  /** Every 'choice-made' event of the project (other types are ignored). */
  readonly events: readonly RecordEventV1[];
  /** Run id to the look it ran. A run missing here counts for nothing. */
  readonly lookOfJob: ReadonlyMap<string, string>;
  readonly fixes: readonly RememberedFixV1[];
  readonly now: number;
}
/** What the run item holds now. `override` is the stored result's review override, null when it has none. */
export type ResultOf = (jobId: string, ordinal: number) => { readonly state: 'draft' | 'kept' | 'none'; readonly override: RememberedOverride | null };
export interface TouchInput {
  readonly events: readonly RecordEventV1[];
  readonly bindings: ReadonlyMap<string, RunBindingV1>;
  readonly resultOf: ResultOf;
}
export interface ThoughtsInput { readonly events: readonly RecordEventV1[]; readonly bindings: ReadonlyMap<string, RunBindingV1> }

export interface RememberLedgerPort {
  readonly rememberOffers: (input: LedgerInput) => readonly RememberOfferV1[];
  readonly askAgainLines: (input: LedgerInput) => readonly AskAgainV1[];
  readonly rememberedTouches: (input: TouchInput) => readonly RememberedTouchV1[];
  readonly secondThoughts: (input: ThoughtsInput) => ReadonlyMap<string, number>;
}

/** Nothing offered, nothing asked, nothing marked. */
export const NO_LEDGER: RememberLedgerPort = {
  rememberOffers: () => [],
  askAgainLines: () => [],
  rememberedTouches: () => [],
  secondThoughts: () => new Map(),
};

/** The integrator points this at `record/rememberLedger` and keeps NO_LEDGER for a rejected import. */
export async function loadRememberLedger(): Promise<RememberLedgerPort> { return NO_LEDGER; }

// ── Reads and writes, as ports ──

export interface RememberDeps {
  readonly db: Pick<ProjectRecordDb, 'readRememberedFixes' | 'proposeRememberedFix' | 'moveRememberedFix' | 'readEventsOfType'
    | 'appendEvent' | 'writeRunBinding' | 'readRunBinding'>;
  readonly jobs: Pick<AutomationJobsDatabase, 'list' | 'load' | 'listItems' | 'readMethodCandidate'>;
  readonly groupDecisions: (project: LibraryProject) => { load(jobId: string): GroupDecisionRead };
  readonly fixLedger: (project: LibraryProject) => LoadedFixes;
  readonly reviewLedger: (projectId: string, jobId: string) => ReadonlyMap<number, ReviewLedgerEntry>;
  readonly resolve: (project: LibraryProject, ...rest: Parameters<ApplyPorts['resolve']>) => ReturnType<ApplyPorts['resolve']>;
  /** Whether the run's look can ask for the object model. True when the stored version cannot say. */
  readonly runNeedsObjectModel: (job: AutomationJobRecord) => Promise<boolean>;
  /** Whether this browser's cache holds the object model. Never fetches. */
  readonly objectModelOnDevice: () => Promise<boolean>;
  readonly now: () => number;
}

type SubjectEvidence = typeof import('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject').browserProjectMethodSubjectEvidence;

/**
 * The subject port the applier may use: before any call that could ask for the object model, the model must already
 * be in this browser's cache. When it is not, the whole resolve is stopped (`stop`), so nothing downloads the 176 MB
 * model and no draft is made without the subject; the photos stay needing the person.
 */
export function cachedModelSubjectEvidence(inner: SubjectEvidence, needsModel: (definition: Parameters<SubjectEvidence>[0]) => Promise<boolean>,
  onDevice: () => Promise<boolean>, stop: () => void): SubjectEvidence {
  return async (definition, source, signal, options) => {
    if (!source.evidence && await needsModel(definition) && !await onDevice()) {
      stop();
      throw new DOMException('The object model is not on this device.', 'AbortError');
    }
    return inner(definition, source, signal, options);
  };
}

/**
 * Review's own group entry, called with Review closed. Photos are read without a permission prompt: nobody pressed
 * anything, so a photo that cannot be read quietly stays needing the person. The object model is only ever read from
 * this browser's cache: nobody pressed anything, so nothing may start its download.
 */
async function resolveInReview(project: LibraryProject, ...[jobId, override, ordinals, signal, onProgress]: Parameters<ApplyPorts['resolve']>): Promise<readonly number[]> {
  const [{ resolveNeedCheckGroupInReview }, { browserProjectMethodSubjectEvidence }, { readSourceWithoutPrompt }, model] = await Promise.all([
    import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve'),
    import('@/ui/projects/project-methods-lazy/projectMethodBrowserSubject'),
    import('@/ui/projects/catalogue-flow/useProjectLookAuthoring'),
    import('@/ui/projects/away/objectModelAsk'),
  ]);
  const controller = new AbortController();
  const follow = () => controller.abort(signal?.reason);
  if (signal?.aborted) follow();
  else signal?.addEventListener('abort', follow, { once: true });
  try {
    await resolveNeedCheckGroupInReview({
      jobId, project, database: automationJobsDatabase, readSource: readSourceWithoutPrompt,
      subjectEvidence: cachedModelSubjectEvidence(browserProjectMethodSubjectEvidence, model.lookNeedsObjectModel, model.objectModelOnDevice,
        () => controller.abort(new DOMException('The object model is not on this device.', 'AbortError'))),
      override, ordinals, signal: controller.signal, onProgress,
    });
  } finally {
    signal?.removeEventListener('abort', follow);
  }
  const wanted = new Set(ordinals);
  const { items } = await automationJobsDatabase.listItems(jobId);
  return items.filter(item => wanted.has(item.ordinal) && item.status === 'succeeded' && item.methodResult).map(item => item.ordinal);
}

export function realRememberDeps(): RememberDeps {
  return {
    db: projectRecord(),
    jobs: automationJobsDatabase,
    groupDecisions: project => createProjectMethodGroupDecisions(project),
    fixLedger: project => loadFixes(project),
    reviewLedger: (projectId, jobId) => readReviewLedger(projectId, jobId),
    resolve: resolveInReview,
    runNeedsObjectModel: async job => {
      try {
        const [{ parseStoredGeneralImageMethodVersion }, { lookNeedsObjectModel }] = await Promise.all([
          import('@/lib/automation/generalImage/methodProtocol'), import('@/ui/projects/away/objectModelAsk'),
        ]);
        const version = parseStoredGeneralImageMethodVersion(JSON.parse(job.plan.projectMethod?.versionJson ?? 'null'));
        return version ? await lookNeedsObjectModel(version.definition) : true;
      } catch {
        return true;
      }
    },
    objectModelOnDevice: async () => (await import('@/ui/projects/away/objectModelAsk')).objectModelOnDevice(),
    now: Date.now,
  };
}

// ── Pure readings of run items ──

const keyOf = (project: Pick<LibraryProject, 'id' | 'createdAt'>): ProjectKeyV1 => ({ projectId: project.id, projectCreatedAt: project.createdAt });
const isOverride = (value: unknown): value is RememberedOverride => value === 'keep-size' || value === 'smaller-result';

/**
 * The failure as the tokens Review's group action answers to. Review stages a draft only for a failure that is
 * exactly one of these tokens with a valid pixel digest (`methodReviewFailureDigest`); anything else reads as no
 * token, so no remembered choice can match it.
 */
function failureTokensOf(json: string): readonly string[] {
  if (methodReviewFailureDigest(json, 'source-enlargement-required') !== null) return ['source-enlargement-required'];
  if (methodReviewFailureDigest(json, 'margin-text') !== null) return ['margin-text'];
  return [];
}

/** Items that need the person now and have never been kept: an item with any Keep journal, in any state, is left out. */
export function heldItemsOf(items: readonly AutomationJobItem[]): readonly HeldItem[] {
  return items
    .filter(item => item.status === 'skipped' && item.needsCheck && item.methodFailureJson && item.methodKeep === undefined)
    .map(item => ({ ordinal: item.ordinal, refId: item.documentRefId, failureTokens: failureTokensOf(item.methodFailureJson!) }));
}

/** Photos with a kept result: a Keep journal in any state but 'undone' counts, so an unfinished Keep is never touched. */
export function keptRefIdsOf(items: readonly AutomationJobItem[]): ReadonlySet<string> {
  return new Set(items.filter(item => item.methodKeep && item.methodKeep.state !== 'undone').map(item => item.documentRefId));
}

/**
 * What each item of the listed runs holds now. The override is the newest Review ledger entry of the ordinal; when the
 * ledger has no entry, `candidateOverrides` (read only for ordinals a remembered choice marked) answers.
 */
export function resultOfItems(itemsByJob: ReadonlyMap<string, readonly AutomationJobItem[]>,
  ledgerByJob: ReadonlyMap<string, ReadonlyMap<number, ReviewLedgerEntry>>,
  candidateOverrides: ReadonlyMap<string, RememberedOverride | null>): ResultOf {
  const items = new Map<string, AutomationJobItem>();
  for (const [jobId, list] of itemsByJob) for (const item of list) items.set(`${jobId}:${item.ordinal}`, item);
  return (jobId, ordinal) => {
    const item = items.get(`${jobId}:${ordinal}`);
    const state = !item ? 'none'
      : item.methodKeep?.state === 'kept' ? 'kept'
        : item.status === 'succeeded' && item.methodResult ? 'draft' : 'none';
    const entry = ledgerByJob.get(jobId)?.get(ordinal);
    const override = entry ? (isOverride(entry.kind) ? entry.kind : null) : candidateOverrides.get(`${jobId}:${ordinal}`) ?? null;
    return { state, override };
  };
}

// ── The runtime ──

function isLookRunOf(job: AutomationJobRecord | null | undefined, project: Pick<LibraryProject, 'id' | 'createdAt'>): job is AutomationJobRecord {
  return !!job && projectMethodJobs([job], project).length === 1;
}

/** The look a run ran, from the version it was submitted with. Null when the stored version cannot say. */
function lookOfRun(job: AutomationJobRecord): { readonly methodId: string; readonly contentDigest: Sha256Hex } | null {
  try {
    const version = JSON.parse(job.plan.projectMethod?.versionJson ?? 'null') as { methodId?: unknown; contentDigest?: unknown } | null;
    if (!version || version.methodId !== job.plan.recipeId || typeof version.methodId !== 'string' || !isRecordHash(version.contentDigest)) return null;
    return { methodId: version.methodId, contentDigest: version.contentDigest };
  } catch { return null; }
}

async function eventsOf(db: RememberDeps['db'], project: ProjectKeyV1, type: RecordEventType): Promise<RecordEventV1[]> {
  const out: RecordEventV1[] = [];
  for (let afterSeq = 0; ;) {
    const read = await db.readEventsOfType(project, type, { afterSeq });
    out.push(...read.rows);
    const last = read.rows[read.rows.length - 1];
    if (!read.truncated || !last || last.seq <= afterSeq) return out;
    afterSeq = last.seq;
  }
}

const rememberedMarks = (events: readonly RecordEventV1[]) => events.flatMap(event =>
  event.type === 'choice-made' && event.actor === 'remembered' && event.jobId ? [`${event.jobId}:${event.ordinal}`] : []);

async function readResultOf(deps: RememberDeps, project: LibraryProject, jobIds: readonly string[], events: readonly RecordEventV1[]): Promise<ResultOf> {
  const itemsByJob = new Map<string, readonly AutomationJobItem[]>();
  const ledgerByJob = new Map<string, ReadonlyMap<number, ReviewLedgerEntry>>();
  await Promise.all(jobIds.map(async jobId => {
    itemsByJob.set(jobId, (await deps.jobs.listItems(jobId)).items);
    ledgerByJob.set(jobId, deps.reviewLedger(project.id, jobId));
  }));
  const candidateOverrides = new Map<string, RememberedOverride | null>();
  await Promise.all(rememberedMarks(events).map(async key => {
    const [jobId, ordinal] = [key.slice(0, key.lastIndexOf(':')), Number(key.slice(key.lastIndexOf(':') + 1))];
    if (!itemsByJob.has(jobId) || ledgerByJob.get(jobId)?.has(ordinal)) return;
    const override = (await deps.jobs.readMethodCandidate(jobId, ordinal).catch(() => null))?.reviewOverride;
    candidateOverrides.set(key, isOverride(override) ? override : null);
  }));
  return resultOfItems(itemsByJob, ledgerByJob, candidateOverrides);
}

async function bindingsOf(deps: RememberDeps, jobIds: readonly string[]): Promise<Map<string, RunBindingV1>> {
  const out = new Map<string, RunBindingV1>();
  await Promise.all(jobIds.map(async jobId => {
    const read = await deps.db.readRunBinding(jobId);
    if (read.row) out.set(jobId, read.row);
  }));
  return out;
}

export interface RememberedState {
  readonly offers: readonly RememberOfferV1[];
  readonly askAgain: readonly AskAgainV1[];
  /** Active choices of the shown run's look, with how many results of the shown run carry each. */
  readonly active: readonly { readonly fixId: string; readonly reason: ContextHoldReason; readonly override: RememberedOverride; readonly usedOn: number }[];
  /** Results of the shown run that carry a remembered choice now. */
  readonly touches: readonly RememberedTouchV1[];
  readonly secondThoughts: ReadonlyMap<string, number>;
}

export const EMPTY_REMEMBERED_STATE: RememberedState = { offers: [], askAgain: [], active: [], touches: [], secondThoughts: new Map() };

/** Everything the page shows about remembered choices for the shown run. Empty for a run that is not a look run. */
export async function readRememberedState(input: {
  readonly project: LibraryProject; readonly job: AutomationJobRecord | null; readonly jobs: readonly AutomationJobRecord[];
}, deps: RememberDeps = realRememberDeps(), ledger?: RememberLedgerPort): Promise<RememberedState> {
  const { project, job } = input;
  if (!isLookRunOf(job, project)) return EMPTY_REMEMBERED_STATE;
  const port = ledger ?? await loadRememberLedger();
  const key = keyOf(project);
  const lookMethodId = job.plan.recipeId;
  const runs = projectMethodJobs([...input.jobs], project);
  const lookOfJob = new Map(runs.map(run => [run.id, run.plan.recipeId] as const));
  const sameLook = runs.filter(run => run.plan.recipeId === lookMethodId).map(run => run.id);
  if (!sameLook.includes(job.id)) sameLook.push(job.id);
  const [fixes, choices, undos, bindings] = await Promise.all([
    deps.db.readRememberedFixes(key).then(read => read.rows),
    eventsOf(deps.db, key, 'choice-made'), eventsOf(deps.db, key, 'result-undone'), bindingsOf(deps, sameLook),
  ]);
  const events = [...choices, ...undos].sort((a, b) => a.seq - b.seq);
  const ledgerInput: LedgerInput = { lookMethodId, events: choices, lookOfJob, fixes, now: deps.now() };
  const shownBinding = bindings.get(job.id);
  const resultOf = await readResultOf(deps, project, [job.id], choices);
  // Only active choices: a forgotten one's drafts (put back, or left by Forget Only) no longer carry "Your usual choice".
  const activeIds = new Set(fixes.filter(fix => fix.state === 'active').map(fix => fix.id));
  const touches = port.rememberedTouches({ events: choices, bindings: new Map(shownBinding ? [[job.id, shownBinding]] : []), resultOf })
    .filter(touch => activeIds.has(touch.fixId));
  const active = fixes.flatMap(fix => fix.state === 'active' && fix.scope.kind === 'hold-reason' && fix.scope.lookMethodId === lookMethodId
    && fix.action.kind === 'override' && isOverride(fix.action.override)
    ? [{ fixId: fix.id, reason: fix.scope.reason, override: fix.action.override, usedOn: touches.filter(touch => touch.fixId === fix.id).length }]
    : []);
  return {
    offers: port.rememberOffers(ledgerInput),
    // A run nobody started is never followed by the question: the press it asks for is a person's.
    askAgain: shownBinding && shownBinding.limits.startedBy !== 'person' ? [] : port.askAgainLines(ledgerInput),
    active,
    touches,
    secondThoughts: port.secondThoughts({ events, bindings }),
  };
}

/** Every result one choice still carries, across all runs of its look. */
export async function touchesOfFix(project: LibraryProject, jobs: readonly AutomationJobRecord[], fixId: string,
  deps: RememberDeps = realRememberDeps(), ledger?: RememberLedgerPort): Promise<readonly RememberedTouchV1[]> {
  const port = ledger ?? await loadRememberLedger();
  const key = keyOf(project);
  const fix = (await deps.db.readRememberedFixes(key)).rows.find(row => row.id === fixId);
  if (!fix || fix.scope.kind !== 'hold-reason') return [];
  const { lookMethodId } = fix.scope;
  const jobIds = projectMethodJobs([...jobs], project).filter(run => run.plan.recipeId === lookMethodId).map(run => run.id);
  const [choices, bindings] = await Promise.all([eventsOf(deps.db, key, 'choice-made'), bindingsOf(deps, jobIds)]);
  const resultOf = await readResultOf(deps, project, jobIds, choices);
  return port.rememberedTouches({ events: choices, bindings, resultOf }).filter(touch => touch.fixId === fixId);
}

/** A person's tick on an offer. True when the choice is on. */
export async function turnOnOffer(project: LibraryProject, offer: RememberOfferV1, deps: RememberDeps = realRememberDeps()): Promise<boolean> {
  const outcome = await turnOnRememberedChoice({
    project: keyOf(project), lookMethodId: offer.lookMethodId, reason: offer.reason, override: offer.override,
    fromEventSeqs: offer.fromEventSeqs, now: deps.now(),
  }, deps.db);
  return outcome.ok;
}

/**
 * The binding of a run a person started that stays on this device. The stored plan is read back and must say so
 * itself (`browserOnly`): a binding states the run's limits, and this one may state only these.
 */
export async function bindRun(project: LibraryProject, jobId: string, deps: RememberDeps = realRememberDeps()): Promise<boolean> {
  const { job } = await deps.jobs.load(jobId);
  if (!isLookRunOf(job, project) || job.plan.projectMethod?.browserOnly !== true) return false;
  const look = lookOfRun(job);
  if (!look) return false;
  const outcome = await bindRunAtStart({
    project: keyOf(project), jobId, lookMethodId: look.methodId, lookContentDigest: look.contentDigest,
    limits: { startedBy: 'person', leavesDevice: false, spendCeilingMicros: 0 }, now: deps.now(),
  }, deps.db);
  return outcome.status === 'bound';
}

/** The applier with the real ports. Decided photos are read from the same stores Review and the need-you row use. */
export async function applyAfterRun(project: LibraryProject, jobId: string,
  options: { readonly signal?: AbortSignal; readonly onProgress?: (done: number, total: number) => void } = {},
  deps: RememberDeps = realRememberDeps()): Promise<ApplyOutcome> {
  const { job } = await deps.jobs.load(jobId);
  // The stored plan must say itself that the run stays on this device, whatever the binding says.
  if (!isLookRunOf(job, project) || job.plan.projectMethod?.browserOnly !== true) return { status: 'no-binding', applied: [], skipped: 0 };
  // Nobody pressed anything: a look that can ask for the object model runs only when the model is already here.
  if (await deps.runNeedsObjectModel(job) && !await deps.objectModelOnDevice()) return { status: 'model-not-on-device', applied: [], skipped: 0 };
  const ports: ApplyPorts = {
    db: deps.db,
    heldItems: async id => heldItemsOf((await deps.jobs.listItems(id)).items),
    keptRefIds: async () => {
      const runs = projectMethodJobs((await deps.jobs.list()).jobs, project);
      const lists = await Promise.all(runs.map(async run => (await deps.jobs.listItems(run.id)).items));
      return keptRefIdsOf(lists.flat());
    },
    decidedOrdinals: async id => {
      // Unreadable stores fail closed: the applier stops before writing anything rather than guess who decided.
      const decisions = deps.groupDecisions(project).load(id);
      const fixes = deps.fixLedger(project);
      if (!decisions.ok || !fixes.ok) throw new Error('Saved decisions could not be read.');
      return new Set([...[...decisions.records.values()].map(record => record.ordinal),
        ...fixes.fixes.filter(fix => fix.jobId === id).map(fix => fix.ordinal)]);
    },
    resolve: (...args) => deps.resolve(project, ...args),
    hold: (id, ordinal, refId) => addHoldKeepingOthers({ id: project.id, createdAt: project.createdAt }, id, ordinal, refId),
  };
  return applyRememberedAfterRun({ project: keyOf(project), jobId, signal: options.signal, onProgress: options.onProgress }, ports);
}
