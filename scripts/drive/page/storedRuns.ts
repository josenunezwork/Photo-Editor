/**
 * `seedStoredRun`: one automation run of a chosen kind, left in a chosen end state, so a take can look at the rows,
 * reports and results a person only sees after something went wrong. Loaded into a dev-server page with
 * `await import('/scripts/drive/page/storedRuns.ts')`; a production build serves no `/scripts/` URL and nothing under
 * `src/` imports this file, so the seed cannot exist there.
 *
 * No row, item or report is written by hand: each plan comes from the builder its feature uses, and the run is moved
 * by the same `AutomationJobsDatabase` calls the coordinator makes, so every stored sentence is one the app writes.
 * What differs from a real run: the steps never execute, so no photo changes.
 */
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { AutomationJobFence, AutomationJobPlan, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LibraryProject } from '@/lib/library/types';

export const STORED_RUN_KINDS = ['steps', 'batch', 'look', 'rollout', 'series', 'ask'] as const;
export type StoredRunKind = (typeof STORED_RUN_KINDS)[number];
/** `running` is left with its lease held, as a tab that closed leaves it: the next load recovers it as interrupted. */
export const STORED_RUN_ENDINGS = ['canceled', 'canceled-waiting', 'canceled-uncertain', 'failed', 'interrupted', 'running'] as const;
export type StoredRunEnding = (typeof STORED_RUN_ENDINGS)[number];

export interface StoredRunRequest {
  readonly kind: StoredRunKind;
  readonly ending: StoredRunEnding;
}

export interface StoredRunPorts {
  readonly database: AutomationJobsDatabase;
  /** The seeded project; not read for `steps`, `look` and `ask`. */
  readonly project: LibraryProject | null;
  /** A project of its own, whose photos a look is proved on, and that look's run; called for `look` only. */
  readonly lookRun: () => Promise<{ readonly project: LibraryProject; readonly submission: AutomationJobSubmission }>;
}

export interface StoredRunResult {
  readonly jobId: string;
  /** The project the run belongs to: the seeded one, or a look run's own. */
  readonly projectId: string | null;
}

const LEASE_MS = 60_000;
const ACTOR = 'operator';

const EXPORT_RECIPE: AutomationRecipe = {
  id: 'drive-web-export', name: 'Web Export', description: 'Exports each photo as a PNG.', loop: 'proofing-handoff', tags: ['export'],
  steps: [{ type: 'export', export: { fileSuffix: 'web', format: 'png', scale: 1, background: 'transparent' } }],
};

function stepsPlan(): AutomationJobPlan {
  return {
    schemaVersion: 1, kind: 'generic-v1', recipeId: EXPORT_RECIPE.id, recipeVersion: '1', recipeSnapshot: EXPORT_RECIPE,
    target: { kind: 'attachments' }, parameters: {}, attachments: [],
    steps: [{ id: 'export', label: 'Export', sideEffect: 'external' }],
  };
}

async function rolloutSubmission(project: LibraryProject, key: string, series: boolean): Promise<AutomationJobSubmission> {
  const [{ createProjectLookExecutableRecipeV1 }, { AUTOMATION_MINTED_RECIPE_TAG }, { buildProjectLookRolloutSubmissionV1 }] = await Promise.all([
    import('@/lib/automation/recipe/libraryVersionOutput'),
    import('@/lib/automation/recipe/recipeValidation'),
    import('@/lib/automation/project/jobs/projectLookRolloutPlan'),
  ]);
  const compiled = await createProjectLookExecutableRecipeV1({
    id: 'agent-run-minted', name: 'Brighter', description: 'One exposure change.', loop: 'product-cleanup',
    tags: ['agent-run', AUTOMATION_MINTED_RECIPE_TAG],
    steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } }],
  });
  if (compiled.status !== 'accepted') throw new Error(`seedStoredRun: the rollout recipe was refused (${compiled.reason}).`);
  const [canary, ...rest] = project.documents;
  if (!canary || rest.length < 2) throw new Error('seedStoredRun: a rollout needs at least three photos.');
  const submission = buildProjectLookRolloutSubmissionV1({
    dedupeKey: key, assignmentId: 'drive-assignment', assignmentRecordDigest: 'drive-assignment-digest', project,
    canaryDocumentRefId: canary.id, executable: compiled.executable, excluded: [],
    targets: rest.map((ref, ordinal) => {
      if (ref.source.kind !== 'snapshot') throw new Error('seedStoredRun: a rollout needs stored photos.');
      return { documentRefId: ref.id, ordinal, headTileDocumentId: ref.source.tileDocumentId, versionCount: ref.versions?.length ?? 0 };
    }),
  });
  if (!series) return submission;
  // The evidence is inert text to the store; only a live grant, which a seed never has, would read it.
  return { ...submission, plan: { ...submission.plan, kind: 'creative-series-adaptation-v1',
    creativeSeries: { intentJson: '{}', manifestJson: '{}', acceptanceJson: '{}', manifestDigest: 'a'.repeat(64) } } };
}

async function submissionFor(ports: StoredRunPorts, kind: Exclude<StoredRunKind, 'ask'>, key: string): Promise<{ submission: AutomationJobSubmission; project: LibraryProject | null }> {
  if (kind === 'steps') return { submission: { dedupeKey: key, plan: stepsPlan() }, project: null };
  if (kind === 'look') return ports.lookRun();
  const project = ports.project;
  if (!project) throw new Error(`seedStoredRun: a ${kind} run needs a seeded project first.`);
  if (kind === 'batch') {
    const { buildProjectBatchSubmission } = await import('@/lib/automation/project/jobs/projectBatchPlan');
    return { project, submission: buildProjectBatchSubmission({ dedupeKey: key, projectId: project.id, projectUpdatedAt: project.updatedAt,
      documentRefIds: project.documents.map(ref => ref.id), recipe: EXPORT_RECIPE }, project) };
  }
  return { project, submission: await rolloutSubmission(project, key, kind === 'series') };
}

function settled(result: { readonly status: string }, what: string): void {
  if (result.status !== 'updated') throw new Error(`seedStoredRun: ${what} was refused (${result.status}).`);
}

/** Two photos in, where the kind lets a seed say so: one done (or skipped), one skipped, the rest waiting. */
async function partway(db: AutomationJobsDatabase, jobId: string, fence: AutomationJobFence, plan: AutomationJobPlan): Promise<void> {
  if (plan.kind === 'generic-v1') {
    settled(await db.updateStep(jobId, fence, plan.steps[0]!.id, { status: 'running' }), 'starting the step');
    return;
  }
  // A look's plan has no such step.
  if (plan.steps[0]?.id === 'preflight') {
    settled(await db.updateStep(jobId, fence, 'preflight', { status: 'running' }), 'the first step');
    settled(await db.updateStep(jobId, fence, 'preflight', { status: 'succeeded' }), 'the first step');
  }
  settled(await db.updateStep(jobId, fence, 'run-batch', { status: 'running' }), 'the photo step');
  if (plan.kind === 'project-batch-v1') {
    settled(await db.beginItem(jobId, fence, 0), 'photo 1');
    settled(await db.recordItemExport(jobId, fence, 0, { kind: 'file-export', id: `export:${jobId}:0:0`, name: 'photo-1-web.png',
      mimeType: 'image/png', byteLength: 48_213, attachmentId: plan.attachments[0]!.id, createdAt: Date.now() }), 'the export of photo 1');
    settled(await db.finishItem(jobId, fence, 0, 1), 'photo 1');
    settled(await db.beginItem(jobId, fence, 1), 'photo 2');
    settled(await db.skipItem(jobId, fence, 1, 'Project source was unavailable.'), 'photo 2');
    return;
  }
  // A look or rollout photo counts as done only with a stored result, which a seed does not make: only the skip.
  settled(await db.beginItem(jobId, fence, 0), 'photo 1');
  settled(await db.skipItem(jobId, fence, 0, 'Project source was unavailable.'), 'photo 1');
}

async function askRun(db: AutomationJobsDatabase): Promise<string> {
  const { digestCanonicalJson } = await import('@/lib/automation/core');
  const {
    INTERACTIVE_RUN_CHECKPOINT_KIND,
    INTERACTIVE_RUN_CHECKPOINT_VERSION,
    MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
  } = await import('@/lib/automation/project/jobs/interactiveRunCheckpoint');
  const digest = (digit: string) => digit.repeat(64);
  const body = {
    version: INTERACTIVE_RUN_CHECKPOINT_VERSION,
    kind: INTERACTIVE_RUN_CHECKPOINT_KIND,
    digests: { plan: digest('1'), source: digest('2'), catalog: digest('3'), engine: digest('4') },
    cursor: { nextTurn: 1, nextPlanStep: 0, nextJournalSequence: 0 },
    counters: { turns: 0, mutationAuthorityConsumed: 0, provenMutations: 0, visualObservations: 0, externalEffectsInitiated: 0 },
    mutationSettlement: { proofClass: 'no-mutation-recorded' as const, settledMutations: 0, lastKnownRevision: null, proofDigest: null },
    reload: { phase: 'needs-source-reopen' as const, executionAuthority: 'none' as const, uncertainQuarantine: false },
    journal: [] as const,
  };
  const checkpointDigest = await digestCanonicalJson(body, {
    maxDepth: 6, maxNodes: 512, maxStringCodeUnits: 16_384, maxUtf8Bytes: MAX_INTERACTIVE_RUN_CHECKPOINT_BYTES,
  }, { domain: 'gimpshop/interactive-run-checkpoint/v1' });
  const created = await db.createInteractiveRunJob({ ...body, checkpointDigest });
  if (created.status !== 'created') throw new Error(`seedStoredRun: the Ask run was ${created.status}.`);
  return created.run.job.id;
}

/** The seed against any store; `seedStoredRun` binds the page's. Exported for the test. */
export async function seedStoredRunWith(ports: StoredRunPorts, { kind, ending }: StoredRunRequest): Promise<StoredRunResult> {
  const db = ports.database;
  if (kind === 'ask') {
    if (ending !== 'interrupted') throw new Error('seedStoredRun: an Ask run is only stored cut off by a reload, as interrupted.');
    return { jobId: await askRun(db), projectId: null };
  }
  const { submission, project } = await submissionFor(ports, kind, `drive-${kind}-${ending}-${crypto.randomUUID()}`);
  const submitted = await db.submit(submission);
  if (submitted.status !== 'created') throw new Error(`seedStoredRun: the run was ${submitted.status}.`);
  const { id: jobId, plan } = submitted.job;
  const result: StoredRunResult = { jobId, projectId: project?.id ?? null };
  if (ending === 'canceled-waiting') {
    settled(await db.requestControl(jobId, 'cancel', ACTOR), 'canceling');
    return result;
  }
  const claim = await db.claim(jobId, 'app-drive-seed', LEASE_MS);
  if (claim.status !== 'claimed') throw new Error(`seedStoredRun: the run could not be claimed (${claim.status}); is another run going?`);
  const { fence } = claim;
  await partway(db, jobId, fence, plan);
  switch (ending) {
    case 'running':
      break;
    case 'canceled':
    case 'canceled-uncertain': {
      const checkpointed = claim.job.batchSummary !== undefined;
      if (ending === 'canceled-uncertain' && checkpointed) settled(await db.beginItem(jobId, fence, claim.job.plan.kind === 'project-batch-v1' ? 2 : 1), 'the photo being worked on');
      settled(await db.requestControl(jobId, 'cancel', ACTOR), 'canceling');
      settled(checkpointed
        ? await db.finalizeProjectBatchCancellation(jobId, fence, 'Canceled at a confirmed target boundary.', project?.name)
        : await db.transition(jobId, fence, { status: 'cancelled', reason: 'The automation job was canceled.' }), 'canceling');
      break;
    }
    case 'failed':
      settled(await db.transition(jobId, fence, { status: 'failed', error: 'The automation job lease could not be renewed.' }), 'failing');
      break;
    case 'interrupted':
      settled(await db.transition(jobId, fence, { status: 'interrupted', error: 'Lease expired; running work may have produced an external side effect.' }), 'interrupting');
      break;
  }
  return result;
}

/** Seeds the run in this page's own store. `projectId` is the project the take seeded, or null. */
export async function seedStoredRun(request: StoredRunRequest, projectId: string | null): Promise<StoredRunResult> {
  const [{ automationJobsDatabase }, { useLibraryStore }] = await Promise.all([
    import('@/lib/automation/project/jobs/database'),
    import('@/state/libraryStore'),
  ]);
  const project = useLibraryStore.getState().projects.find(candidate => candidate.id === projectId) ?? null;
  return seedStoredRunWith({
    database: automationJobsDatabase, project,
    lookRun: async () => (await import('../../standin/pageSeed')).provenLookSubmission('Studio photos', 6),
  }, request);
}
