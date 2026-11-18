import { AUTOMATION_CURRENT_RUN_TITLE } from '@/ui/automation/jobs/automationCurrentRunCopy';
import { PROJECT_AUTOMATION_LOCAL_COPY as RECIPE_COPY } from '@/ui/automation/projectMission/projectAutomationWorkspaceCopy';
import { automationJobPhotoCountsLabel } from '@/lib/automation/project/jobs/jobOutcomeCopy';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { automationJobBatchProgressLabel } from '@/ui/automation/jobs/automationJobsViewModel';
import { automationJobControlReturnedText } from '@/ui/automation/jobs/automationJobControlOutcomeCopy';

import {
  assertNoViewportOverflow,
  dropImagePngsOnto,
  libraryApi,
  openFreshEditor,
} from './helpers';

type LocalJobInvariants = {
  artifacts: unknown;
  attempts: unknown;
  batchSummary: unknown;
  control: unknown;
  fencingEpoch: unknown;
  lease: unknown;
  outcome: unknown;
  pinned: unknown;
  notBeforeAt: unknown;
  status: unknown;
  updatedAt: unknown;
};

type LocalLibraryCounters = { projects: number; recentAssets: number };

// Every fixture below opens the jobs database WITHOUT a version. The app owns
// AUTOMATION_JOBS_DB_VERSION and opens the same database during boot, so naming
// a version here races it: once the app wins, a lower literal fails the whole
// helper with `VersionError: The requested version (N) is less than the
// existing version (N+1)`. A version-less open attaches to whatever the app
// created, and on a still-empty origin creates version 1 with the stores these
// fixtures write — the app's own upgrade then adds whatever it added later.
// Do not reintroduce a version literal when the schema changes.

async function readLocalJobInvariants(
  page: Page,
  jobId: string,
): Promise<LocalJobInvariants> {
  return page.evaluate(
    (id) =>
      new Promise<LocalJobInvariants>((resolve, reject) => {
        const request = indexedDB.open('gimpshop-automation-jobs');
        request.onerror = () =>
          reject(request.error ?? new Error('Could not open automation jobs.'));
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('jobs', 'readonly');
          const read = transaction.objectStore('jobs').get(id);
          read.onerror = () =>
            reject(read.error ?? new Error('Could not read automation job.'));
          read.onsuccess = () => {
            const record = read.result as LocalJobInvariants | undefined;
            if (!record) {
              reject(new Error(`Automation job ${id} was not found.`));
              return;
            }
            resolve({
              artifacts: record.artifacts,
              attempts: record.attempts,
              batchSummary: record.batchSummary,
              control: record.control,
              fencingEpoch: record.fencingEpoch,
              lease: record.lease,
              outcome: record.outcome,
              pinned: record.pinned,
              notBeforeAt: record.notBeforeAt,
              status: record.status,
              updatedAt: record.updatedAt,
            });
            db.close();
          };
        };
      }),
    jobId,
  );
}

async function readLocalLibraryCounters(
  page: Page,
): Promise<LocalLibraryCounters> {
  return page.evaluate(
    () =>
      new Promise<LocalLibraryCounters>((resolve, reject) => {
        // Version-less on purpose: this helper only reads what the app already
        // created, so pinning a number here means every schema bump breaks a
        // test that has nothing to do with the new store (ADR 0046 added a
        // third one and did exactly that).
        const request = indexedDB.open('gimpshop-library');
        request.onerror = () =>
          reject(
            request.error ?? new Error('Could not open the local library.'),
          );
        request.onsuccess = () => {
          const db = request.result;
          const names = ['projects', 'recentAssets'].filter((name) =>
            db.objectStoreNames.contains(name),
          );
          if (names.length === 0) {
            db.close();
            resolve({ projects: 0, recentAssets: 0 });
            return;
          }
          const transaction = db.transaction(names, 'readonly');
          const counts: LocalLibraryCounters = { projects: 0, recentAssets: 0 };
          for (const name of names) {
            const count = transaction.objectStore(name).count();
            count.onerror = () =>
              reject(
                count.error ??
                  new Error(`Could not count local library store ${name}.`),
              );
            count.onsuccess = () => {
              counts[name as keyof LocalLibraryCounters] = count.result;
            };
          }
          transaction.oncomplete = () => {
            db.close();
            resolve(counts);
          };
          transaction.onerror = () =>
            reject(
              transaction.error ??
                new Error('Could not count local library stores.'),
            );
          transaction.onabort = () =>
            reject(
              transaction.error ??
                new Error('Local library count was aborted.'),
            );
        };
      }),
  );
}

async function installClipboardSpy(page: Page): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eModelActivityWrites?: string[];
    };
    const clipboard = navigator.clipboard;
    observedWindow.__e2eModelActivityWrites = [];
    Object.defineProperty(clipboard, 'writeText', {
      configurable: true,
      value: async (text: string) => {
        observedWindow.__e2eModelActivityWrites?.push(text);
      },
    });
  });
}

async function installDeferredClipboardSpy(page: Page): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eModelActivityWrites?: string[];
      __e2eReleaseModelActivityClipboard?: () => void;
    };
    const clipboard = navigator.clipboard;
    let release: (() => void) | null = null;
    observedWindow.__e2eModelActivityWrites = [];
    observedWindow.__e2eReleaseModelActivityClipboard = () => {
      release?.();
      release = null;
    };
    Object.defineProperty(clipboard, 'writeText', {
      configurable: true,
      value: async (text: string) => {
        observedWindow.__e2eModelActivityWrites?.push(text);
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      },
    });
  });
}

async function releaseDeferredClipboard(page: Page): Promise<void> {
  await page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eReleaseModelActivityClipboard?: () => void;
    };
    observedWindow.__e2eReleaseModelActivityClipboard?.();
  });
}

async function forceClipboardFailure(page: Page): Promise<void> {
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async () => {
        throw new Error('forced clipboard failure');
      },
    });
  });
}

/** Open the Projects section without depending on the current hub section. */
async function openProjects(page: Page): Promise<void> {
  await page.locator('[data-hub-nav="projects"]').click();
  await expect(page.locator('[data-hub-section="projects"]')).toBeVisible();
}

async function openDetail(page: Page, projectId: string): Promise<Locator> {
  const detail = page.locator(`[data-project-detail="${projectId}"]`);
  if (!(await detail.isVisible())) {
    await page.locator(`[data-project-card="${projectId}"]`).click();
  }
  await expect(detail).toBeVisible();
  return detail;
}

/**
 * Seed only the strict, metadata-only v3 envelope the Jobs screen is allowed to
 * read. A foreign, future lease keeps the foreground coordinator from picking
 * up the synthetic running record while this UI journey exercises controls.
 */
async function seedV3Jobs(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const now = Date.now();
        const request = indexedDB.open('gimpshop-automation-jobs');
        request.onerror = () =>
          reject(request.error ?? new Error('Could not open automation jobs.'));
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('jobs')) {
            const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
            jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
            jobs.createIndex('byUpdatedAt', 'updatedAt');
            jobs.createIndex('byStatus', 'status');
          }
          if (!db.objectStoreNames.contains('events')) {
            const events = db.createObjectStore('events', {
              keyPath: ['jobId', 'sequence'],
            });
            events.createIndex('byJobId', 'jobId');
          }
          if (!db.objectStoreNames.contains('jobItems')) {
            const items = db.createObjectStore('jobItems', {
              keyPath: ['jobId', 'ordinal'],
            });
            items.createIndex('byJobId', 'jobId');
            items.createIndex('byStatus', ['jobId', 'status']);
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction(['jobs', 'jobItems'], 'readwrite');
          const jobs = tx.objectStore('jobs');
          const items = tx.objectStore('jobItems');
          const recipe = {
            id: 'e2e-v3-treatment',
            name: 'V3 Project Treatment',
            description:
              'A reviewed local-only export treatment with raw-provider-output-sentinel and user-goal-sentinel.',
            loop: 'product-cleanup',
            tags: ['e2e'],
            steps: [
              { type: 'apply-photo-action', action: 'denoise' },
              { type: 'export', export: { fileSuffix: 'e2e', format: 'png' } },
            ],
          };
          const plan = (id: string, targetCount: number) => ({
            schemaVersion: 1,
            kind: 'project-batch-v1',
            recipeId: recipe.id,
            recipeVersion: `project-updated-at:${now - 10_000}`,
            recipeSnapshot: recipe,
            target: {
              kind: 'project',
              projectId: `e2e-project-${id}`,
              projectName: 'E2E Batch Project',
            },
            parameters: {},
            attachments: Array.from({ length: targetCount }, (_, ordinal) => ({
              kind: 'project-document',
              id: `${id}-attachment-${ordinal}`,
              projectId: `e2e-project-${id}`,
              documentRefId: `${id}-document-${ordinal}`,
              name: `target-${ordinal + 1}.png`,
            })),
            steps: [
              { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
              {
                id: 'run-batch',
                label: 'Run Project Batch',
                sideEffect: 'external',
              },
              {
                id: 'record-report',
                label: 'Record Batch Report',
                sideEffect: 'none',
              },
            ],
            plannerProvenance:
              id === 'large-artifacts'
                ? {
                    kind: 'ai-treatment-plan-v1',
                    providerLabel: 'Imported archive',
                    modelLabel: 'unknown',
                    planFingerprint: 'fnv1a64:0123456789abcdef',
                    plannedAt: '2026-07-27T12:00:00.000Z',
                    planSource: 'imported-plan',
                    intentMode: 'unknown',
                    plannerRole: 'unknown',
                  }
                : {
                    kind: 'ai-treatment-plan-v1',
                    providerLabel: 'Gemini',
                    modelLabel: 'gemini-3.5-flash-lite',
                    planFingerprint: 'fnv1a64:0123456789abcdef',
                    plannedAt: '2026-07-27T12:00:00.000Z',
                    planSource: 'local-companion',
                    intentMode: 'teach-by-example',
                    plannerRole: 'fast',
                    // The retained activity must match the LIVE fast-profile
                    // budget (3 rounds / 2,048 tokens since the ADR 0025
                    // raise) or the bounded parser drops it as legacy.
                    planningActivity: {
                      kind: 'planning-activity-v1',
                      maxRounds: 3,
                      maxOutputTokens: 2048,
                      observedRound: 2,
                      finalStage: 'plan-validated',
                      thinkingLevel: 'minimal',
                    },
                  },
          });
          const stepsFor = (
            runStatus: 'pending' | 'running' | 'succeeded' | 'uncertain',
          ) => [
            {
              id: 'preflight',
              label: 'Verify Project',
              sideEffect: 'none',
              status: 'succeeded',
              startedAt: now - 180_000,
              endedAt: now - 179_000,
              error: null,
            },
            runStatus === 'pending'
              ? {
                  id: 'run-batch',
                  label: 'Run Project Batch',
                  sideEffect: 'external',
                  status: 'pending',
                  startedAt: null,
                  endedAt: null,
                  error: null,
                }
              : runStatus === 'running'
                ? {
                    id: 'run-batch',
                    label: 'Run Project Batch',
                    sideEffect: 'external',
                    status: 'running',
                    startedAt: now - 120_000,
                    endedAt: null,
                    error: null,
                  }
                : runStatus === 'uncertain'
                  ? {
                      id: 'run-batch',
                      label: 'Run Project Batch',
                      sideEffect: 'external',
                      status: 'uncertain',
                      startedAt: now - 120_000,
                      endedAt: now - 60_000,
                      error: 'Target dispatch was interrupted.',
                    }
                  : {
                      id: 'run-batch',
                      label: 'Run Project Batch',
                      sideEffect: 'external',
                      status: 'succeeded',
                      startedAt: now - 120_000,
                      endedAt: now - 60_000,
                      error: null,
                    },
            {
              id: 'record-report',
              label: 'Record Batch Report',
              sideEffect: 'none',
              status: 'pending',
              startedAt: null,
              endedAt: null,
              error: null,
            },
          ];
          const summary = (
            total: number,
            completed: number,
            activeOrdinal: number | null,
            safety: 'safe' | 'uncertain' = 'safe',
          ) => ({
            total,
            completed,
            processed: completed,
            skipped: 0,
            exported: completed,
            nextOrdinal: completed,
            activeOrdinal,
            activeTimeMs: activeOrdinal === null ? null : now - 120_000,
            resumeSafety: safety,
          });
          const record = (
            id: string,
            status: string,
            createdAt: number,
            targetCount: number,
            completed: number,
            activeOrdinal: number | null,
            stepStatus: 'pending' | 'running' | 'succeeded' | 'uncertain',
            safety: 'safe' | 'uncertain' = 'safe',
            artifacts: unknown[] = [],
          ) => {
            const running = status === 'running';
            const terminal = status === 'cancelled' || status === 'succeeded';
            const steps = stepsFor(stepStatus);
            if (status === 'succeeded') {
              steps[2] = {
                id: 'record-report',
                label: 'Record Batch Report',
                sideEffect: 'none',
                status: 'succeeded',
                startedAt: now - 60_000,
                endedAt: now - 59_000,
                error: null,
              };
            }
            return {
              schemaVersion: 1,
              id,
              dedupeKey: `e2e-${id}`,
              createdAt,
              updatedAt: now - 1_000,
              ...(id === 'queued-first'
                ? { notBeforeAt: now + 60 * 60 * 1_000 }
                : {}),
              pinned: false,
              plan: plan(id, targetCount),
              attempts: running
                ? [
                    {
                      status: 'running',
                      number: 1,
                      ownerId: 'foreign-e2e-runner',
                      fencingEpoch: 7,
                      startedAt: now - 120_000,
                      endedAt: null,
                      error: null,
                    },
                  ]
                : completed > 0
                  ? [
                      {
                        status: 'succeeded',
                        number: 1,
                        ownerId: 'prior-e2e-runner',
                        fencingEpoch: 1,
                        startedAt: now - 180_000,
                        endedAt: now - 60_000,
                        error: null,
                      },
                    ]
                  : [],
              steps,
              artifacts,
              control: { kind: 'none' },
              nextEventSequence: 0,
              fencingEpoch: running ? 7 : completed > 0 ? 1 : 0,
              batchSummary: summary(
                targetCount,
                completed,
                activeOrdinal,
                safety,
              ),
              status,
              lease: running
                ? {
                    ownerId: 'foreign-e2e-runner',
                    fencingEpoch: 7,
                    expiresAt: now + 60 * 60 * 1_000,
                  }
                : null,
              outcome: terminal
                ? status === 'cancelled'
                  ? {
                      kind: 'cancelled',
                      completedAt: now - 1_000,
                      reason: 'Cancelled after an uncertain target dispatch.',
                    }
                  : { kind: 'succeeded', completedAt: now - 1_000 }
                : null,
            };
          };
          const artifacts = Array.from({ length: 51 }, (_, ordinal) => ({
            kind: 'file-export',
            id: `large-artifact-${ordinal}`,
            name: `artifact-${ordinal + 1}.png`,
            mimeType: 'image/png',
            byteLength: 1_024 + ordinal,
            attachmentId: 'large-artifacts-attachment-0',
            createdAt: now - ordinal,
          }));
          const records = [
            record(
              'running-batch',
              'running',
              now - 50_000,
              5,
              2,
              2,
              'running',
            ),
            record(
              'paused-safe',
              'paused',
              now - 40_000,
              4,
              2,
              null,
              'succeeded',
            ),
            record(
              'interrupted-uncertain',
              'interrupted',
              now - 35_000,
              3,
              1,
              null,
              'uncertain',
              'uncertain',
            ),
            record(
              'queued-first',
              'queued',
              now - 30_000,
              3,
              1,
              null,
              'succeeded',
            ),
            record(
              'queued-second',
              'queued',
              now - 20_000,
              2,
              0,
              null,
              'pending',
            ),
            record(
              'cancelled-uncertain',
              'cancelled',
              now - 10_000,
              2,
              1,
              null,
              'uncertain',
              'uncertain',
            ),
            record(
              'large-artifacts',
              'succeeded',
              now - 5_000,
              1,
              1,
              null,
              'succeeded',
              'safe',
              artifacts,
            ),
          ];
          records.forEach((entry) => jobs.put(entry));
          records.forEach((entry) => {
            const targetCount = entry.batchSummary.total;
            for (let ordinal = 0; ordinal < targetCount; ordinal += 1) {
              const isActive =
                entry.status === 'running' &&
                ordinal === entry.batchSummary.activeOrdinal;
              const isComplete = ordinal < entry.batchSummary.completed;
              const uncertain =
                entry.id === 'cancelled-uncertain' && ordinal === 1;
              items.put({
                jobId: entry.id,
                ordinal,
                attachmentId: `${entry.id}-attachment-${ordinal}`,
                documentRefId: `${entry.id}-document-${ordinal}`,
                status: uncertain
                  ? 'uncertain'
                  : isActive
                    ? 'running'
                    : isComplete
                      ? 'succeeded'
                      : 'pending',
                startedAt:
                  uncertain || isActive || isComplete ? now - 120_000 : null,
                endedAt: uncertain
                  ? now - 60_000
                  : isComplete
                    ? now - 60_000
                    : null,
                exportCount: isComplete ? 1 : 0,
                skipReason: uncertain ? 'Interrupted after dispatch.' : null,
                // CR8 — advisory pixel-check evidence rides succeeded targets
                // only. `large-artifacts` carries a finding plus the two
                // perceptual codes as not measured; `paused-safe` mixes one
                // fully-measured clear target with one legacy receipt-free
                // target, which is what an upgraded install actually looks
                // like.
                ...(isComplete && !uncertain && entry.id === 'large-artifacts'
                  ? {
                      criticReceipt: {
                        kind: 'automation-job-critic-v1',
                        executionAuthority: 'none',
                        deltas: [
                          { criticId: 'highlight-clipping-introduced', deltaBp: 240 },
                        ],
                        notMeasured: [
                          'perceptual-change-negligible',
                          'perceptual-change-large',
                        ],
                      },
                    }
                  : {}),
                ...(isComplete && !uncertain && entry.id === 'paused-safe' && ordinal === 0
                  ? {
                      criticReceipt: {
                        kind: 'automation-job-critic-v1',
                        executionAuthority: 'none',
                        deltas: [],
                        notMeasured: [],
                      },
                    }
                  : {}),
              });
            }
          });
          tx.oncomplete = () => {
            db.close();
            const channel = new BroadcastChannel('gimpshop-automation-jobs-v1');
            channel.postMessage({
              type: 'jobs-changed',
              jobId: 'running-batch',
            });
            channel.close();
            resolve();
          };
          tx.onerror = () =>
            reject(tx.error ?? new Error('Could not seed automation jobs.'));
          tx.onabort = () =>
            reject(tx.error ?? new Error('Automation jobs seed was aborted.'));
        };
      }),
  );
}

/**
 * Jobs is intentionally a read-only operations surface. This fixture creates a
 * real snapshot-backed Library project first, then seeds the smallest valid
 * completed project-batch record that carries reviewed Batch Treatment scope provenance. The
 * focused model/coordinator/plan integration tests cover the Batch Treatment scope → AI
 * canary → durable writer chain; the dedicated Mission browser journey covers
 * matching and handoff/manual divergence. Keeping this record terminal
 * prevents the Jobs coordinator from claiming it.
 */
async function seedMissionScopeJobs(
  page: Page,
  project: {
    id: string;
    updatedAt: number;
    documents: readonly { id: string; title: string }[];
  },
): Promise<void> {
  const document = project.documents[0];
  if (!document)
    throw new Error(
      'Mission Scope fixture project did not retain its dropped snapshot.',
    );
  const criteria = {
    match: 'all',
    predicates: [
      {
        field: 'title',
        operator: 'contains',
        value: 'scope-title-literal-sentinel',
      },
      { field: 'source-kind', operator: 'eq', value: 'snapshot' },
    ],
    order: 'project-order',
    take: null,
  };
  const criteriaJson = JSON.stringify({
    match: criteria.match,
    order: criteria.order,
    predicates: criteria.predicates,
    take: criteria.take,
  });
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < criteriaJson.length; index += 1) {
    hash ^= BigInt(criteriaJson.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  const fingerprint = `project-target-criteria-v1:${hash.toString(16).padStart(16, '0')}`;
  await page.evaluate(
    ({ criteria, document, fingerprint, project }) =>
      new Promise<void>((resolve, reject) => {
        const now = Date.now();
        const request = indexedDB.open('gimpshop-automation-jobs');
        request.onerror = () =>
          reject(request.error ?? new Error('Could not open automation jobs.'));
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains('jobs')) {
            const jobs = db.createObjectStore('jobs', { keyPath: 'id' });
            jobs.createIndex('byDedupeKey', 'dedupeKey', { unique: true });
            jobs.createIndex('byUpdatedAt', 'updatedAt');
            jobs.createIndex('byStatus', 'status');
          }
        };
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('jobs', 'readwrite');
          const recipe = {
            id: 'mission-scope-reviewed-look',
            name: 'Mission Scope Reviewed Look',
            description: 'Local reviewed treatment.',
            loop: 'product-cleanup',
            tags: ['reviewed'],
            steps: [{ type: 'apply-photo-action', action: 'denoise' }],
          };
          const plan = {
            schemaVersion: 1,
            kind: 'project-batch-v1',
            recipeId: recipe.id,
            recipeVersion: `project-updated-at:${project.updatedAt}`,
            recipeSnapshot: recipe,
            target: {
              kind: 'project',
              projectId: project.id,
              projectName: 'Mission Scope Fixture',
            },
            parameters: {},
            attachments: [
              {
                kind: 'project-document',
                id: `project-document:${project.id}:${document.id}`,
                projectId: project.id,
                documentRefId: document.id,
                name: document.title,
                approvedCanary: true,
              },
            ],
            steps: [
              { id: 'preflight', label: 'Verify Project', sideEffect: 'none' },
              {
                id: 'run-batch',
                label: 'Run Project Batch',
                sideEffect: 'external',
              },
              {
                id: 'record-report',
                label: 'Record Batch Report',
                sideEffect: 'none',
              },
            ],
            lookPresetSnapshots: [],
            plannerProvenance: {
              kind: 'ai-treatment-plan-v1',
              providerLabel: 'provider-sentinel',
              modelLabel: 'model-sentinel',
              planFingerprint: 'fnv1a64:0123456789abcdef',
              plannedAt: '2026-07-30T12:00:00.000Z',
              planSource: 'local-companion',
              intentMode: 'describe-goal',
              plannerRole: 'fast',
            },
            projectMissionScope: {
              kind: 'project-mission-scope',
              version: 1,
              criteria,
              criteriaFingerprint: fingerprint,
              selectedTargetCount: 1,
              documentRefIds: [document.id],
              representativeDocumentRefId: document.id,
            },
          };
          const completedSteps = plan.steps.map((step) => ({
            ...step,
            status: 'succeeded',
            startedAt: now - 2_000,
            endedAt: now - 1_000,
            error: null,
          }));
          const jobs = tx.objectStore('jobs');
          jobs.put({
            schemaVersion: 1,
            id: 'mission-scope-current',
            dedupeKey: 'mission-scope-current--project-plan-deadbeef',
            createdAt: now - 3_000,
            updatedAt: now - 1_000,
            pinned: false,
            plan,
            attempts: [
              {
                status: 'succeeded',
                number: 1,
                ownerId: 'e2e-reviewed-local-companion',
                fencingEpoch: 1,
                startedAt: now - 2_000,
                endedAt: now - 1_000,
                error: null,
              },
            ],
            steps: completedSteps,
            artifacts: [],
            control: { kind: 'none' },
            nextEventSequence: 0,
            fencingEpoch: 1,
            batchSummary: {
              total: 1,
              completed: 1,
              processed: 1,
              skipped: 0,
              exported: 0,
              nextOrdinal: 1,
              activeOrdinal: null,
              activeTimeMs: null,
              resumeSafety: 'safe',
            },
            status: 'succeeded',
            lease: null,
            outcome: { kind: 'succeeded', completedAt: now - 1_000 },
          });
          tx.oncomplete = () => {
            db.close();
            const channel = new BroadcastChannel('gimpshop-automation-jobs-v1');
            channel.postMessage({
              type: 'jobs-changed',
              jobId: 'mission-scope-current',
            });
            channel.close();
            resolve();
          };
          tx.onerror = () =>
            reject(tx.error ?? new Error('Could not seed Mission Scope jobs.'));
          tx.onabort = () =>
            reject(
              tx.error ?? new Error('Mission Scope job seed was aborted.'),
            );
        };
      }),
    { criteria, document, fingerprint, project },
  );
}

/** Change persisted Library metadata without notifying or refreshing Zustand. */
async function bumpPersistedProjectUpdatedAt(
  page: Page,
  projectId: string,
): Promise<number> {
  return page.evaluate(
    (id) =>
      new Promise<number>((resolve, reject) => {
        // Version-less on purpose: this helper only reads what the app already
        // created, so pinning a number here means every schema bump breaks a
        // test that has nothing to do with the new store (ADR 0046 added a
        // third one and did exactly that).
        const request = indexedDB.open('gimpshop-library');
        request.onerror = () =>
          reject(
            request.error ?? new Error('Could not open the local library.'),
          );
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('projects', 'readwrite');
          const projects = tx.objectStore('projects');
          let nextUpdatedAt = 0;
          const read = projects.get(id);
          read.onerror = () =>
            reject(
              read.error ?? new Error('Could not read the persisted project.'),
            );
          read.onsuccess = () => {
            const record = read.result as
              { id: string; updatedAt: number } | undefined;
            if (!record) {
              reject(
                new Error(
                  'Persisted Mission Scope fixture project was not found.',
                ),
              );
              return;
            }
            nextUpdatedAt = record.updatedAt + 1;
            projects.put({ ...record, updatedAt: nextUpdatedAt });
          };
          tx.oncomplete = () => {
            db.close();
            resolve(nextUpdatedAt);
          };
          tx.onerror = () =>
            reject(
              tx.error ?? new Error('Could not change the persisted project.'),
            );
          tx.onabort = () =>
            reject(
              tx.error ?? new Error('Persisted project change was aborted.'),
            );
        };
      }),
    projectId,
  );
}

async function openJobs(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: /Open automation jobs/ }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  return jobs;
}

async function observeTargetResultLedgerReads(page: Page): Promise<void> {
  await page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eTargetResultLedgerReads?: () => number;
      __e2eTargetResultExactReads?: () => number;
    };
    const originalTransaction = IDBDatabase.prototype.transaction;
    const originalGet = IDBObjectStore.prototype.get;
    let reads = 0;
    let exactReads = 0;
    IDBDatabase.prototype.transaction = function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      const stores = typeof args[0] === 'string' ? [args[0]] : [...args[0]];
      if (this.name === 'gimpshop-automation-jobs' && stores.includes('jobItems')
        && (args[1] ?? 'readonly') === 'readonly') reads += 1;
      return originalTransaction.apply(this, args);
    };
    IDBObjectStore.prototype.get = function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['get']>
    ) {
      if (this.transaction.db.name === 'gimpshop-automation-jobs' && this.name === 'jobItems'
        && this.transaction.mode === 'readonly' && Array.isArray(args[0])) exactReads += 1;
      return originalGet.apply(this, args);
    };
    observedWindow.__e2eTargetResultLedgerReads = () => reads;
    observedWindow.__e2eTargetResultExactReads = () => exactReads;
  });
}

async function targetResultLedgerReadCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eTargetResultLedgerReads?: () => number;
    };
    return observedWindow.__e2eTargetResultLedgerReads?.() ?? 0;
  });
}

async function targetResultExactReadCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const observedWindow = window as typeof window & {
      __e2eTargetResultExactReads?: () => number;
    };
    return observedWindow.__e2eTargetResultExactReads?.() ?? 0;
  });
}

/** Advance the persisted fixture before a normal Jobs control mutation refreshes the open cache. */
async function advanceSeededRunningBatch(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('gimpshop-automation-jobs');
        request.onerror = () =>
          reject(request.error ?? new Error('Could not open automation jobs.'));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('jobs', 'readwrite');
          const store = tx.objectStore('jobs');
          const read = store.get('running-batch');
          read.onerror = () =>
            reject(
              read.error ?? new Error('Could not read running automation job.'),
            );
          read.onsuccess = () => {
            const record = read.result as
              | {
                  batchSummary: {
                    activeOrdinal: number | null;
                    completed: number;
                    exported: number;
                    nextOrdinal: number;
                    processed: number;
                  };
                  updatedAt: number;
                }
              | undefined;
            if (!record) {
              reject(new Error('Seeded running automation job was not found.'));
              return;
            }
            record.batchSummary = {
              ...record.batchSummary,
              completed: 3,
              processed: 3,
              exported: 3,
              nextOrdinal: 3,
              activeOrdinal: 3,
            };
            record.updatedAt += 1;
            store.put(record);
          };
          tx.oncomplete = () => {
            db.close();
            const channel = new BroadcastChannel('gimpshop-automation-jobs-v1');
            channel.postMessage({
              type: 'jobs-changed',
              jobId: 'running-batch',
            });
            channel.close();
            resolve();
          };
          tx.onerror = () =>
            reject(
              tx.error ??
                new Error('Could not advance running automation job.'),
            );
          tx.onabort = () =>
            reject(
              tx.error ??
                new Error('Running automation job update was aborted.'),
            );
        };
      }),
  );
}

test('queues a project recipe into Jobs with identity and a durable receipt', async ({
  page,
}) => {
  await openFreshEditor(page);

  const project = await libraryApi(page).createProject(
    'Automation Queue Journey',
  );
  await openProjects(page);
  const detail = await openDetail(page, project.id);

  // A real dropped PNG follows the same snapshot ingest path as a user drop and
  // gives the planner a source it can execute without a native file permission.
  await dropImagePngsOnto(page, detail, ['automation-source.png']);
  await expect(page.locator('[data-project-doc-tile]')).toHaveCount(1);

  await detail.getByRole('button', { name: 'Project options' }).click();
  await page.locator('[data-project-automation-open="true"]').click();
  const planner = page.getByRole('dialog', { name: RECIPE_COPY.title });
  await expect(planner).toBeVisible();
  await expect(planner).toContainText('Automation Queue Journey');
  // The durable-recipe journey opens directly on its local scope and recipe review.
  await expect(planner.locator('#project-automation-recipe')).toHaveValue(
    'social-pack-starter',
  );
  await expect(
    planner.getByRole('button', { name: RECIPE_COPY.queue }),
  ).toBeEnabled();

  const enqueueStartedAt = Date.now();
  await planner.getByRole('button', { name: RECIPE_COPY.queue }).click();

  // The planning surface acknowledges a durable queue receipt, rather than
  // claiming that editor work or exports have completed synchronously.
  await expect(
    planner.getByRole('heading', { name: RECIPE_COPY.queued }),
  ).toBeVisible({ timeout: 15_000 });
  expect(Date.now() - enqueueStartedAt).toBeLessThan(15_000);
  await expect(planner).toContainText(RECIPE_COPY.submitted);
  await expect(planner).toContainText('Job ID');
  await expect(
    planner.getByRole('heading', { name: AUTOMATION_CURRENT_RUN_TITLE }),
  ).toBeVisible();

  await planner.getByRole('button', { name: 'View Jobs' }).click();
  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  await expect(jobs).toBeVisible();
  const job = jobs
    .getByRole('article')
    .filter({ hasText: 'Social Pack Starter' });
  await expect(job).toBeVisible({ timeout: 15_000 });
  await expect(job).toContainText('Project: Automation Queue Journey');
  await expect(job).toContainText(
    /Queued|Running|Done|Failed|Cancelled|Interrupted|Paused/,
  );
  await expect(
    jobs.locator('[aria-label="Local automation privacy"]'),
  ).toContainText(/not source or output bytes/i);
  await expect(
    jobs.getByRole('region', { name: 'Planning Receipts' }),
  ).toContainText('0 retained planning receipts');
  const progress = job.getByRole('progressbar');
  await expect(progress).toHaveAccessibleName(
    /^\d+ of \d+ targets? settled: \d+ processed targets? · \d+ skipped targets?$/u,
  );
  await expect(progress).toHaveAttribute('aria-valuemin', '0');
  await expect(progress).toHaveAttribute('aria-valuenow', /\d+/);
  // The spoken channel is milestone-gated now (`automationJobNarration.ts`):
  // a card that mounts on an already-settled job SEEDS WITHOUT SPEAKING, so
  // its polite live region stays empty — the per-target counts live in the
  // visible progress row asserted above. Pin the quiet-on-mount design
  // (invert, don't drop — the old assertion demanded the per-tick spam the
  // narration gate exists to remove).
  await expect(job.getByRole('status')).toHaveText('');

  // A terminal job exposes its durable text report. Capture the actual browser
  // download: this protects the deferred Blob-URL lifecycle used by the Jobs
  // surface, rather than merely asserting that the button exists.
  const reportDownload = jobs.getByRole('button', {
    name: 'Download Report Summary',
  });
  await expect(reportDownload).toBeVisible({ timeout: 15_000 });
  const downloadPromise = page.waitForEvent('download');
  await reportDownload.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^gimpshop-job-.+-summary\.md$/);
  expect(await download.failure()).toBeNull();
  await expect(job).toContainText(
    'Report summary download requested. Confirm it saved.',
  );

  // Pin is safe in every job state and provides a deterministic operational
  // control without trying to race the foreground coordinator's execution.
  await job.getByRole('button', { name: 'Pin' }).click();
  const jobId = await job.getAttribute('data-automation-job');
  expect(jobId).not.toBeNull();
  await expect.poll(async () => (await readLocalJobInvariants(page, jobId!)).pinned).toBe(true);
  await expect(job).toContainText(automationJobControlReturnedText(
    { kind: 'pin', requested: true },
    { status: 'succeeded', control: 'none', pinned: true, notBeforeAt: null, updatedAt: 0, attentionReviewedAt: null, needsAttention: false },
  ));
});

test('opens the global Jobs launcher with Space inside the automation keyboard boundary', async ({
  page,
}) => {
  await openFreshEditor(page);
  await seedV3Jobs(page);

  const launcher = page.getByRole('button', { name: /Open automation jobs/ });
  const canvasWorkspace = page.locator('#canvas-workspace');
  await expect(launcher).toBeVisible();

  await canvasWorkspace.evaluate((element) => {
    const target = element as HTMLElement;
    target.tabIndex = -1;
    target.focus();
  });
  await page.keyboard.down('Space');
  await expect(canvasWorkspace).toHaveClass(/cursor-grab/);
  await launcher.focus();
  await page.keyboard.up('Space');
  await expect(canvasWorkspace).not.toHaveClass(/cursor-grab/);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);

  await launcher.focus();
  await expect(launcher).toBeFocused();
  await page.keyboard.down('Space');
  await expect(canvasWorkspace).not.toHaveClass(/cursor-grab/);
  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toHaveCount(0);
  await page.keyboard.up('Space');

  await expect(
    page.getByRole('dialog', { name: 'Automation Jobs' }),
  ).toBeVisible();
});

test('shows deterministic v3 batch controls, target receipts, and bounded job details', async ({
  page,
}) => {
  await openFreshEditor(page);
  await seedV3Jobs(page);
  const jobs = await openJobs(page);
  const planningReceipts = jobs.getByRole('region', {
    name: 'Planning Receipts',
  });
  await expect(planningReceipts).toContainText(
    '1 retained reviewed planning receipt',
  );
  await expect(planningReceipts).toContainText(
    '2/3 observed/configured planning rounds',
  );
  await expect(planningReceipts).toContainText(
    'Unverified Reported Planner: Gemini · gemini-3.5-flash-lite · Fast Plan (1)',
  );
  await expect(planningReceipts).toContainText(
    'Observed/configured planning activity only—not billing or exact token usage. Configured output token caps are per provider round; actual usage is unavailable.',
  );
  await expect(planningReceipts).toContainText(
    'replay remains local; it makes no per-target provider calls.',
  );
  await expect(planningReceipts).not.toContainText('Imported archive');

  // An eligible local planning record exports only its bounded, unverified
  // planning metadata. The generic filename must not leak a job, project, or
  // target identity into a browser download shelf.
  const copyReceipt = jobs.getByRole('button', {
    name: 'Copy Planning Receipt',
  });
  const downloadReceipt = jobs.getByRole('button', {
    name: 'Download Planning Receipt',
  });
  await expect(
    jobs.getByRole('button', { name: 'Copy Planning Receipt' }),
  ).toHaveCount(1);
  await expect(
    jobs.getByRole('button', { name: 'Download Planning Receipt' }),
  ).toHaveCount(1);
  await expect(copyReceipt).toBeVisible();
  await expect(downloadReceipt).toBeVisible();
  await copyReceipt.focus();
  await expect(copyReceipt).toBeFocused();
  expect(
    await copyReceipt.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
  ).toBeGreaterThanOrEqual(44);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await copyReceipt.click();
  await expect(planningReceipts).toContainText(
    'Planning receipt from a reviewed plan copied. Planner metadata is unverified; actual usage is unavailable.',
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    JSON.stringify({
      schemaVersion: 1,
      kind: 'gimpshop-planning-receipt',
      verification: 'unverified-reported-planner',
      source: 'local-companion',
      planner: {
        providerLabel: 'Gemini',
        modelLabel: 'gemini-3.5-flash-lite',
        plannerRole: 'fast',
        intentMode: 'teach-by-example',
      },
      activity: {
        thinkingLevel: 'minimal',
        // Must match the LIVE fast-profile budget (3 rounds / 2,048 tokens
        // since the ADR 0025 raise) or the bounded reader drops the receipt.
        maxRounds: 3,
        observedRound: 2,
        maxOutputTokens: 2048,
        finalStage: 'plan-validated',
      },
      semantics: {
        actualUsage: 'unavailable',
        notRecordedOrRetained: [
          'raw-provider-output',
          'hidden-reasoning',
          'provider-response-ids',
          'image-data',
          'goal',
          'tool-arguments',
          'credentials',
        ],
      },
    }),
  );
  const planningReceiptDownload = page.waitForEvent('download');
  await downloadReceipt.click();
  const downloadedReceipt = await planningReceiptDownload;
  expect(downloadedReceipt.suggestedFilename()).toBe(
    'gimpshop-planning-receipt.json',
  );
  expect(await downloadedReceipt.failure()).toBeNull();
  await expect(planningReceipts).toContainText(
    'Planning receipt from a reviewed plan download requested. Confirm it saved. Planner metadata is unverified; actual usage is unavailable.',
  );
  const downloadedReceiptPath = await downloadedReceipt.path();
  expect(downloadedReceiptPath).not.toBeNull();
  const receiptText = await readFile(downloadedReceiptPath!, 'utf8');
  const receipt = JSON.parse(receiptText) as Record<string, unknown>;
  expect(Object.keys(receipt)).toEqual([
    'schemaVersion',
    'kind',
    'verification',
    'source',
    'planner',
    'activity',
    'semantics',
  ]);
  expect(receipt).toMatchObject({
    kind: 'gimpshop-planning-receipt',
    verification: 'unverified-reported-planner',
    source: 'local-companion',
  });
  for (const forbidden of [
    'running-batch',
    'e2e-project-running-batch',
    'target-1.png',
    'raw-provider-output-sentinel',
    'user-goal-sentinel',
    'dedupeKey',
    'fnv1a64:',
    '2026-07-27T12:00:00.000Z',
  ]) {
    expect(receiptText).not.toContain(forbidden);
  }

  // Exercise both queued-copy variants before mutating the synthetic running
  // record. Once that blocker is cancelled, the real foreground coordinator is
  // free to claim queued fixtures and their displayed queue positions are no
  // longer stable.
  const queued = jobs
    .getByRole('heading', { name: 'Queued' })
    .locator('..')
    .locator('..');
  await expect(queued).toContainText('Stored queue position 1');
  await expect(queued).toContainText('Stored queue position 2');
  await expect(queued).toContainText('1/3');
  const queuedResumed = queued.getByRole('article').filter({ hasText: '1/3' });
  await expect(queuedResumed).toContainText('Starts no earlier than');
  await queuedResumed.getByRole('button', { name: 'Start Now' }).click();
  await expect(queuedResumed).not.toContainText('Starts no earlier than');
  await expect.poll(async () => (await readLocalJobInvariants(page, 'queued-first')).notBeforeAt ?? null).toBeNull();
  await expect(queuedResumed).toContainText(automationJobControlReturnedText(
    { kind: 'start-now', requested: null },
    { status: 'queued', control: 'none', pinned: false, notBeforeAt: null, updatedAt: 0, attentionReviewedAt: null, needsAttention: false },
  ));
  await queuedResumed.getByRole('button', { name: 'Cancel' }).click();
  const cancelRemaining = page.getByRole('alertdialog', {
    name: 'Cancel Remaining Batch?',
  });
  await expect(cancelRemaining).toContainText(
    'The remaining targets will not start. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  await cancelRemaining
    .getByRole('button', { name: 'Keep Remaining Batch', exact: true })
    .click();

  const queuedSecond = queued.getByRole('article').filter({ hasText: '0/2' });
  await queuedSecond.getByRole('button', { name: 'Cancel' }).click();
  const cancelQueued = page.getByRole('alertdialog', {
    name: 'Cancel Queued Batch?',
  });
  await expect(cancelQueued).toContainText(
    'No target work or browser download requests have begun. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  await cancelQueued
    .getByRole('button', { name: 'Keep Queued', exact: true })
    .click();

  const running = jobs
    .getByRole('region', { name: 'Running' })
    .getByRole('article');
  await expect(running).toContainText('Target progress');
  const expectedRunningProgress = automationJobBatchProgressLabel({ completed: 2, total: 5, processed: 2, skipped: 0 });
  await expect(running.getByRole('progressbar')).toHaveAccessibleName(
    expectedRunningProgress,
  );
  await expect(running).toContainText(
    `${expectedRunningProgress} · 2 browser download requests initiated · Working on target 3`,
  );
  await expect(running).toContainText(
    /active elapsed|Observed serial throughput/,
  );
  // Milestone-gated narration (`automationJobNarration.ts`): a card that
  // mounts on an already-running job seeds without speaking, so its polite
  // live region stays empty — the counts live in the visible progress row
  // asserted above. Invert, don't drop (the old per-tick sentence is the
  // spam the gate exists to remove).
  const runningStatus = running.locator('p.sr-only[role="status"]');
  await expect(runningStatus).toHaveText('');
  const targetResults = running.getByRole('button', {
    name: 'Download Target Results CSV',
  });
  await expect(targetResults).toBeVisible();
  await expect(running).not.toContainText('target-5.png');
  await observeTargetResultLedgerReads(page);
  await expect.poll(() => targetResultLedgerReadCount(page)).toBe(0);
  const targetResultsDownload = page.waitForEvent('download');
  await targetResults.click();
  const downloadedTargetResults = await targetResultsDownload;
  expect(downloadedTargetResults.suggestedFilename()).toBe(
    'gimpshop-job-running-batch-target-results.csv',
  );
  expect(await downloadedTargetResults.failure()).toBeNull();
  await expect(running).toContainText(
    'Target results CSV download requested for 5 targets. Confirm it saved.',
  );
  await expect.poll(() => targetResultLedgerReadCount(page)).toBe(1);
  expect(await targetResultExactReadCount(page)).toBe(5);
  await expect(
    running.getByRole('button', { name: 'Pause After Current Target' }),
  ).toBeVisible();
  await advanceSeededRunningBatch(page);
  // The narration gate throttles progress to once per decile AND once per
  // 20 s from the seed, so a tick this soon after mount stays unspoken; the
  // visible progress row above carries the count. Pausing likewise changes
  // the message, not the job status, so the spoken channel stays quiet.
  await expect(runningStatus).toHaveText('');
  await running
    .getByRole('button', { name: 'Pause After Current Target' })
    .click();
  await expect(runningStatus).toHaveText('');
  await expect.poll(async () => (await readLocalJobInvariants(page, 'running-batch')).control).toMatchObject({ kind: 'pause' });
  await expect(running).toContainText(automationJobControlReturnedText(
    { kind: 'pause', requested: 'pause' },
    { status: 'running', control: 'pause', pinned: false, notBeforeAt: null, updatedAt: 0, attentionReviewedAt: null, needsAttention: false },
  ));

  await running.getByRole('button', { name: 'Cancel' }).click();
  const cancelRunning = page.getByRole('alertdialog', {
    name: 'Cancel Running Batch?',
  });
  await expect(cancelRunning).toBeVisible();
  await expect(cancelRunning).toContainText(
    'Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  await expect(
    cancelRunning.getByRole('button', { name: 'Keep Running', exact: true }),
  ).toBeFocused();
  await cancelRunning
    .getByRole('button', { name: 'Keep Running', exact: true })
    .click();
  await expect(cancelRunning).not.toBeVisible();
  await running.getByRole('button', { name: 'Cancel' }).click();
  // R116: answer the confirmation from the keyboard. ConfirmDialog portals to document.body,
  // a sibling of the automation boundary, and the isolation guard used to cancel Enter there.
  await cancelRunning.getByRole('button', { name: 'Cancel Batch' }).focus();
  await expect(cancelRunning.getByRole('button', { name: 'Cancel Batch' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(running).toContainText(
    'Cancel request pending at the next safe checkpoint.',
  );

  const paused = jobs.locator('[data-automation-job="paused-safe"]');
  await expect(paused.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(paused).toContainText(
    'Resume continues only the remaining targets.',
  );
  await expect(paused.getByRole('button', { name: 'Cancel' })).toBeVisible();
  await paused.getByRole('button', { name: 'Cancel' }).click();
  const cancelPaused = page.getByRole('alertdialog', {
    name: 'Cancel Paused Batch?',
  });
  await expect(cancelPaused).toContainText(
    'The remaining targets will not start. This saved batch will be terminally cancelled. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  await expect(
    cancelPaused.getByRole('button', { name: 'Keep Paused', exact: true }),
  ).toBeFocused();
  await cancelPaused.getByRole('button', { name: 'Cancel Batch' }).click();

  const interrupted = jobs
    .getByRole('region', { name: 'Needs Attention' })
    .getByRole('article')
    .filter({ hasText: '3 selected targets' });
  await expect(interrupted.getByRole('button', { name: 'Resume' })).toHaveCount(
    0,
  );
  await expect(
    interrupted.getByRole('button', { name: 'Cancel' }),
  ).toBeVisible();
  await interrupted.getByRole('button', { name: 'Cancel' }).click();
  const cancelInterrupted = page.getByRole('alertdialog', {
    name: 'Cancel Interrupted Batch?',
  });
  await expect(cancelInterrupted).toContainText(
    'Cancellation terminalizes this saved job. Uncertain work still requires review before another batch. Prior browser download requests cannot be retracted. Confirm any requested files were saved.',
  );
  await cancelInterrupted
    .getByRole('button', { name: 'Keep Interrupted', exact: true })
    .click();

  const attention = jobs.getByRole('region', { name: 'Needs Attention' });
  await expect(attention).toContainText('Cancelled');
  await expect(attention).toContainText(
    'Effects or exports from Run Project Batch are not confirmed.',
  );

  const activity = paused
    .locator('summary')
    .filter({ hasText: 'Model Activity' });
  await activity.click();
  await expect(paused).toContainText(
    'Planning finished once before this job was queued.',
  );
  await expect(paused).toContainText('gemini-3.5-flash-lite');
  await expect(paused).toContainText(
    'Route budget: minimal thinking · 3 max rounds · 2048 output tokens per provider round; actual usage unavailable. Observed round 2/3; final validated stage: plan validated.',
  );
  await expect(paused).toContainText('Frozen recipe:');
  await expect(paused).toContainText('replays locally for each target');
  await expect(paused).toContainText(
    'Hidden reasoning and raw provider output are not recorded or shown.',
  );

  const large = jobs.locator('[data-automation-job="large-artifacts"]');
  await expect(large).toBeVisible();
  await expect(
    large.getByRole('button', { name: 'Copy Planning Receipt' }),
  ).toHaveCount(0);
  await expect(
    large.getByRole('button', { name: 'Download Planning Receipt' }),
  ).toHaveCount(0);
  await large.locator('summary').filter({ hasText: 'Model Activity' }).click();
  await expect(large).toContainText(
    'Planner metadata is unverified. No observed local-companion planning receipt is available.',
  );
  await expect(large).toContainText(
    'This record cannot verify an observed local-companion planning pass.',
  );
  const importedTechnicalDetails = large.getByText('Technical Details');
  await importedTechnicalDetails.focus();
  await expect(importedTechnicalDetails).toBeFocused();
  expect(
    await importedTechnicalDetails.evaluate(
      (element) => element.getBoundingClientRect().height,
    ),
  ).toBeGreaterThanOrEqual(44);
  await large.getByText('Artifacts (51 artifacts)', { exact: true }).click();
  await expect(large).toContainText('Showing 50 entries on page 1 of 2.');
  await expect(large.locator('li')).toHaveCount(50);
  const nextArtifacts = large.getByRole('button', {
    exact: true,
    name: 'Next Artifacts',
  });
  await expect(nextArtifacts).toBeEnabled();
  await nextArtifacts.click();
  await expect(large).toContainText('Showing 1 entry on page 2 of 2.');
  await expect(large.locator('li')).toHaveCount(1);
  await expect(large.getByText('artifact-51.png')).toBeVisible();
  await expect(
    large.getByRole('button', { exact: true, name: 'Previous Artifacts' }),
  ).toBeEnabled();
  await expect(nextArtifacts).toBeDisabled();
});

test('copies only the safe four-line Model Activity brief without changing Jobs or Library state', async ({
  page,
}) => {
  await openFreshEditor(page);
  await seedV3Jobs(page);

  let localProviderPosts = 0;
  const requestListener = (request: {
    method: () => string;
    url: () => string;
  }) => {
    if (
      request.method() === 'POST' &&
      request.url().includes('/__gimpshop/local-ai/')
    )
      localProviderPosts += 1;
  };
  page.on('request', requestListener);

  try {
    const jobs = await openJobs(page);
    const paused = jobs.locator('[data-automation-job="paused-safe"]');
    await expect(paused).toBeVisible();
    const activitySummary = paused
      .locator('summary')
      .filter({ hasText: 'Model Activity' });
    await activitySummary.click();
    const activityDetails = activitySummary.locator('..');
    const copyModelActivity = activityDetails.getByRole('button', {
      name: 'Copy Model Activity',
      exact: true,
    });
    await expect(copyModelActivity).toHaveCount(1);
    await expect(activityDetails.locator('summary')).toHaveText(
      'Model Activity',
    );
    await expect(
      copyModelActivity
        .locator('xpath=ancestor::details[1]')
        .locator('summary'),
    ).toHaveText('Model Activity');
    await expect(copyModelActivity).toHaveCSS('min-height', '44px');
    await copyModelActivity.focus();
    await expect(copyModelActivity).toBeFocused();

    const beforeJob = await readLocalJobInvariants(page, 'paused-safe');
    const beforeRunningJob = await readLocalJobInvariants(
      page,
      'running-batch',
    );
    const beforeLibrary = await readLocalLibraryCounters(page);
    const providerPostsBeforeCopy = localProviderPosts;
    const running = jobs.locator('[data-automation-job="running-batch"]');
    const runningActivitySummary = running
      .locator('summary')
      .filter({ hasText: 'Model Activity' });
    await runningActivitySummary.click();
    const runningActivityDetails = runningActivitySummary.locator('..');
    const runningCopyModelActivity = runningActivityDetails.getByRole(
      'button',
      { name: 'Copy Model Activity', exact: true },
    );
    await expect(runningCopyModelActivity).toHaveCount(1);
    await installDeferredClipboardSpy(page);

    // Two same-turn activations across different rows share the one local
    // clipboard lock. Only the first action may write, while both controls
    // become disabled until that write settles.
    await page.evaluate(() => {
      const clickCopy = (jobId: string) => {
        const row = document.querySelector(`[data-automation-job="${jobId}"]`);
        const button = [...(row?.querySelectorAll('button') ?? [])].find(
          (element) => element.textContent?.trim() === 'Copy Model Activity',
        ) as HTMLButtonElement | undefined;
        button?.click();
      };
      clickCopy('paused-safe');
      clickCopy('running-batch');
    });
    await expect(copyModelActivity).toBeDisabled();
    await expect(runningCopyModelActivity).toBeDisabled();
    const deferredWrites = await page.evaluate(
      () =>
        (window as typeof window & { __e2eModelActivityWrites?: string[] })
          .__e2eModelActivityWrites ?? [],
    );
    expect(deferredWrites).toHaveLength(1);
    expect(deferredWrites[0]?.split('\n')).toHaveLength(4);
    await releaseDeferredClipboard(page);
    await expect(
      paused.getByText(
        'Model activity copied locally. No job authority changed.',
        { exact: true },
      ),
    ).toBeVisible();
    expect(await readLocalJobInvariants(page, 'running-batch')).toEqual(
      beforeRunningJob,
    );
    await installClipboardSpy(page);

    await page.setViewportSize({ width: 375, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    const jobsMain = jobs.getByRole('main');
    await jobsMain.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    if (!(await activityDetails.getAttribute('open')))
      await activitySummary.click();
    await page.evaluate(() => {
      const row = document.querySelector('[data-automation-job="paused-safe"]');
      const button = [...(row?.querySelectorAll('button') ?? [])].find(
        (element) => element.textContent?.trim() === 'Copy Model Activity',
      );
      button?.scrollIntoView({ block: 'center', inline: 'nearest' });
      const main = document.querySelector('[role="dialog"] main');
      if (button && main) {
        const scale =
          main.getBoundingClientRect().height / Math.max(main.clientHeight, 1);
        main.scrollTop +=
          (button.getBoundingClientRect().top - 400) / Math.max(scale, 1);
      }
    });
    const zoomedControl = await page.evaluate(() => {
      const row = document.querySelector('[data-automation-job="paused-safe"]');
      const button = [...(row?.querySelectorAll('button') ?? [])].find(
        (element) => element.textContent?.trim() === 'Copy Model Activity',
      ) as HTMLButtonElement | undefined;
      if (!button)
        throw new Error(
          'Copy Model Activity button was not rendered in the paused-safe row.',
        );
      button.focus();
      const rect = button.getBoundingClientRect();
      return {
        active: document.activeElement === button,
        disabled: button.disabled,
        activeText: document.activeElement?.textContent ?? null,
        height: rect.height,
        width: rect.width,
        x: rect.x,
        y: rect.y,
      };
    });
    await assertNoViewportOverflow(page);
    const zoomedViewport = await page.evaluate(() => ({
      height: window.innerHeight,
      width: window.innerWidth,
    }));
    expect(zoomedControl.x).toBeGreaterThanOrEqual(0);
    expect(zoomedControl.x + zoomedControl.width).toBeLessThanOrEqual(
      zoomedViewport.width,
    );
    expect(zoomedControl.y).toBeGreaterThanOrEqual(0);
    expect(zoomedControl.y + zoomedControl.height).toBeLessThanOrEqual(
      zoomedViewport.height,
    );
    expect(zoomedControl.height).toBeGreaterThanOrEqual(44);

    await page.evaluate(() => {
      const row = document.querySelector('[data-automation-job="paused-safe"]');
      const button = [...(row?.querySelectorAll('button') ?? [])].find(
        (element) => element.textContent?.trim() === 'Copy Model Activity',
      ) as HTMLButtonElement | undefined;
      button?.click();
    });
    const expectedHandoff = [
      'Planner: Planning finished once before this job was queued. Reported planner: Fast Plan · Gemini · gemini-3.5-flash-lite.',
      'Activity: Route budget: minimal thinking · 3 max rounds · 2048 output tokens per provider round; actual usage unavailable. Observed round 2/3; final validated stage: plan validated.',
      'Recipe: Frozen recipe: 2 reviewed steps (photo action, export).',
      'Replay and safety: The reviewed recipe replays locally for each target; this job does not ask the planner again per target. Hidden reasoning and raw provider output are not recorded or shown. This local brief is descriptive only; it does not approve, queue, rerun, or change the job.',
    ].join('\n');
    await expect(
      paused.getByText(
        'Model activity copied locally. No job authority changed.',
        { exact: true },
      ),
    ).toBeVisible();
    const copied = await page.evaluate(
      () =>
        (window as typeof window & { __e2eModelActivityWrites?: string[] })
          .__e2eModelActivityWrites ?? [],
    );
    expect(copied).toEqual([expectedHandoff]);
    expect(copied[0]?.split('\n')).toHaveLength(4);
    for (const forbidden of [
      'raw-provider-output-sentinel',
      'user-goal-sentinel',
      'e2e-project-paused-safe',
      'E2E Batch Project',
      'target-1.png',
      'paused-safe',
      'fnv1a64:',
      'dedupeKey',
      'credential-secret',
      'provider-response-id',
    ]) {
      expect(copied[0]).not.toContain(forbidden);
    }
    expect(localProviderPosts).toBe(providerPostsBeforeCopy);
    expect(await readLocalJobInvariants(page, 'paused-safe')).toEqual(
      beforeJob,
    );
    expect(await readLocalJobInvariants(page, 'running-batch')).toEqual(
      beforeRunningJob,
    );
    expect(await readLocalLibraryCounters(page)).toEqual(beforeLibrary);

    // Clipboard failure is a fixed local recovery path: it reports the failure,
    // leaves the safe Model Activity disclosure visible, and does not mutate authority.
    await forceClipboardFailure(page);
    await page.evaluate(() => {
      const row = document.querySelector('[data-automation-job="paused-safe"]');
      const button = [...(row?.querySelectorAll('button') ?? [])].find(
        (element) => element.textContent?.trim() === 'Copy Model Activity',
      ) as HTMLButtonElement | undefined;
      button?.click();
    });
    await expect(
      paused.getByText(
        'Could not copy model activity. Open Model Activity and select the safe summary instead.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(activityDetails).toContainText(
      'Hidden reasoning and raw provider output are not recorded or shown.',
    );
    expect(localProviderPosts).toBe(providerPostsBeforeCopy);
    expect(await readLocalJobInvariants(page, 'paused-safe')).toEqual(
      beforeJob,
    );
    expect(await readLocalJobInvariants(page, 'running-batch')).toEqual(
      beforeRunningJob,
    );
    expect(await readLocalLibraryCounters(page)).toEqual(beforeLibrary);
  } finally {
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1';
    });
    page.off('request', requestListener);
  }
});

test('acknowledges unresolved Jobs attention without changing its durable review evidence', async ({
  page,
}) => {
  await openFreshEditor(page);
  await seedV3Jobs(page);

  const launcher = page.getByRole('button', {
    name: 'Open automation jobs, 3 need attention',
  });
  await expect(launcher).toBeVisible();
  await launcher.click();

  const jobs = page.getByRole('dialog', { name: 'Automation Jobs' });
  const attention = jobs.getByRole('region', { name: 'Needs Attention' });
  const attentionHeading = attention.getByRole('heading', {
    name: 'Needs Attention',
  });
  await expect(attentionHeading).toBeFocused();

  const interrupted = attention
    .getByRole('article')
    .filter({ hasText: '3 selected targets' });
  await expect(interrupted).toContainText('Interrupted');
  await expect(
    interrupted.getByRole('button', { name: 'Acknowledge Alert' }),
  ).toBeVisible();
  await expect(interrupted).toContainText(
    'Clears this warning only; status, results, and artifacts do not change.',
  );
  await interrupted.getByRole('button', { name: 'Acknowledge Alert' }).click();

  await expect(attention).not.toContainText('3 selected targets');
  await expect(
    jobs
      .getByRole('region', { name: 'Needs Attention' })
      .getByRole('article')
      .first(),
  ).toBeFocused();
  const dialogLiveStatus = jobs.locator('main > div[aria-live="polite"]');
  await expect(dialogLiveStatus).toHaveText(
    'Alert acknowledged. The saved job remains operational.',
  );
  await expect(dialogLiveStatus).toHaveText(
    /\d+ running, \d+ queued, and 2 needing attention\./,
    { timeout: 5_000 },
  );
  await expect(jobs.getByRole('region', { name: 'Job summary' })).toContainText(
    '2 need attention',
  );

  const saved = jobs.getByRole('region', { name: 'Saved' });
  const reviewed = saved
    .getByRole('article')
    .filter({ hasText: '3 selected targets' });
  await expect(reviewed).toContainText('Interrupted');
  await expect(reviewed).toContainText(
    'This run stopped during Run Project Batch. Its effects are not confirmed and it will not restart automatically.',
  );
  await expect(
    reviewed.getByRole('button', { name: 'Acknowledge Alert' }),
  ).toHaveCount(0);
  const targetResultsDownload = page.waitForEvent('download');
  await reviewed
    .getByRole('button', { name: 'Download Target Results CSV' })
    .click();
  expect((await targetResultsDownload).suggestedFilename()).toBe(
    'gimpshop-job-interrupted-uncertain-target-results.csv',
  );

  await jobs.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    page.getByRole('button', {
      name: 'Open automation jobs, 2 need attention',
    }),
  ).toBeVisible();
});

test('renders durable Batch Treatment Scope Jobs disclosure as current provenance only, and retracts it after a project change', async ({
  page,
}) => {
  await openFreshEditor(page);
  const project = await libraryApi(page).createProject('Mission Scope Fixture');
  await openProjects(page);
  const detail = await openDetail(page, project.id);
  await dropImagePngsOnto(page, detail, [
    'scope-title-literal-sentinel-document-name-sentinel.png',
  ]);
  await expect(detail.locator('[data-project-doc-tile]')).toHaveCount(1);
  const currentProject = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.id === project.id,
  );
  if (!currentProject)
    throw new Error(
      'Mission Scope fixture project was not available after snapshot ingest.',
    );
  await seedMissionScopeJobs(page, currentProject);
  await seedV3Jobs(page);

  const jobs = await openJobs(page);
  const mission = jobs.locator('[data-automation-job="mission-scope-current"]');
  const legacy = jobs.locator('[data-automation-job="large-artifacts"]');
  await expect(mission).toBeVisible();
  await expect(legacy).toBeVisible();
  const scopeSummary = mission
    .locator('summary')
    .filter({ hasText: 'Batch Treatment Scope' });
  await expect(scopeSummary).toHaveText(
    'Batch Treatment Scope · 1 frozen target',
  );
  await expect(
    legacy.locator('summary').filter({ hasText: 'Batch Treatment Scope' }),
  ).toHaveCount(0);

  // A native details summary is keyboard reachable and retains an explicit,
  // compact collapsed label before the correlation material is requested.
  await scopeSummary.focus();
  await expect(scopeSummary).toBeFocused();
  await page.keyboard.press('Enter');
  const scope = scopeSummary.locator('..');
  await expect(scope).toHaveAttribute('open', '');
  await expect(scope).toContainText(
    'Loaded Library revalidation: current as of this Jobs opening.',
  );
  await expect(scope).toContainText(
    'Title contains rule included; literal redacted.',
  );
  await expect(scope).toContainText('Source kind is snapshot.');
  await expect(scope).toContainText('Representative: frozen target 1 of 1.');
  await expect(scope).toContainText(
    'Local correlation is retained, but its marker is hidden from this view because criteria can contain private metadata.',
  );
  await expect(scope).toContainText(
    'Descriptive local provenance only. It does not grant execution authority.',
  );
  const renderedScope = await scope.innerText();
  for (const forbidden of [
    'scope-title-literal-sentinel',
    'document-name-sentinel',
    documentPathSentinel(),
    currentProject.documents[0]?.id ?? '',
    'provider-sentinel',
    'model-sentinel',
    'fnv1a64:',
    'projectId',
    'documentRefId',
    'project-target-criteria-v1:3b87b60440f6eb50',
    '3b87b60440f6eb50',
  ])
    expect(renderedScope).not.toContain(forbidden);

  const technicalSummary = mission
    .locator('summary')
    .filter({ hasText: 'Technical Details' });
  await technicalSummary.click();
  const technicalDetails = technicalSummary.locator('..');
  await expect(technicalDetails).toContainText('Internal Correlation');
  await expect(technicalDetails).toContainText(
    'Internal correlation hidden for Mission provenance.',
  );
  const renderedTechnicalDetails = await technicalDetails.innerText();
  for (const forbidden of [
    'Dedupe Key',
    'Plan Fingerprint',
    'mission-scope-current--project-plan-deadbeef',
    'project-plan-deadbeef',
  ]) {
    expect(renderedTechnicalDetails).not.toContain(forbidden);
  }

  // Existing non-Mission/legacy jobs retain their ordinary Technical Details
  // correlation display; hiding is a scope-specific privacy boundary.
  const legacyTechnicalSummary = legacy
    .locator('summary')
    .filter({ hasText: 'Technical Details' });
  await legacyTechnicalSummary.click();
  await expect(legacyTechnicalSummary.locator('..')).toContainText(
    'Dedupe Key',
  );

  try {
    await page.setViewportSize({ width: 375, height: 900 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '2';
    });
    await scopeSummary.focus();
    await expect(scopeSummary).toBeFocused();
    await assertNoViewportOverflow(page);
  } finally {
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1';
    });
  }

  // Simulate another tab changing only durable Library state. The automation
  // bridge confirms this tab's Zustand cache remains at its old version; Jobs
  // must use its fresh per-opening strict snapshot instead of that stale cache.
  await jobs.getByRole('button', { name: 'Close', exact: true }).click();
  const persistedUpdatedAt = await bumpPersistedProjectUpdatedAt(
    page,
    project.id,
  );
  expect(persistedUpdatedAt).toBeGreaterThan(currentProject.updatedAt);
  const staleCachedProject = (await libraryApi(page).listProjects()).find(
    (candidate) => candidate.id === project.id,
  );
  expect(staleCachedProject?.updatedAt).toBe(currentProject.updatedAt);

  const reloadedJobs = await openJobs(page);
  const staleMission = reloadedJobs.locator(
    '[data-automation-job="mission-scope-current"]',
  );
  const staleScope = staleMission
    .locator('summary')
    .filter({ hasText: 'Batch Treatment Scope' });
  // The details may briefly say Checking… while the strict read is pending;
  // waiting for its stable unavailable conclusion avoids timing assertions.
  await expect(staleScope).toHaveText('Batch Treatment Scope · Unavailable');
  await staleScope.focus();
  await page.keyboard.press('Enter');
  const staleDetails = staleScope.locator('..');
  await expect(staleDetails).toContainText(
    'Current local Batch Treatment provenance is unavailable.',
  );
  const staleRendered = await staleDetails.innerText();
  for (const forbidden of [
    'frozen target',
    'Criteria fingerprint',
    'Representative:',
    'scope-title-literal-sentinel',
    currentProject.documents[0]?.id ?? '',
  ]) {
    expect(staleRendered).not.toContain(forbidden);
  }
});

/**
 * CR8 — the advisory pixel-check disclosure.
 *
 * Every assertion here is on quiet ground: the ledger read is triggered by an
 * explicit `<summary>` activation and awaited through the rendered summary
 * sentence, never through a fixed delay. The seeded fixture deliberately mixes
 * a finding-bearing target, a fully measured clear target, and a legacy
 * receipt-free target, because the third is what an upgraded install has.
 */
test('discloses local pixel checks lazily, unsure first, without touching the job result', async ({
  page,
}) => {
  await openFreshEditor(page);
  await seedV3Jobs(page);
  await observeTargetResultLedgerReads(page);
  const jobs = await openJobs(page);

  const large = jobs.locator('[data-automation-job="large-artifacts"]');
  await expect(large).toBeVisible();
  // The outcome sentence precedes the disclosure, which is its
  // immediate next sibling rather than anything above it. This fixture's job
  // carries no report artifact, so `automationJobOutcomeSummary` states the
  // durable photo counts; the adjacent-sibling selector is what proves the
  // ordering, so a disclosure that floated above the sentence would go red.
  await expect(large).toContainText(
    automationJobPhotoCountsLabel({ processed: 1, skipped: 0 }, 'changed'),
  );
  await expect(
    large.locator(
      `p:has-text("${automationJobPhotoCountsLabel({ processed: 1, skipped: 0 }, 'changed')}") + details > summary`,
    ),
  ).toHaveText('Pixel checks');

  // A job that processed nothing has nothing to disclose, so it renders no
  // disclosure at all — and therefore never reads a ledger to discover that.
  const queued = jobs.locator('[data-automation-job="queued-second"]');
  await expect(queued).toBeVisible();
  await expect(
    queued.locator('summary').filter({ hasText: 'Pixel checks' }),
  ).toHaveCount(0);

  // Hydration read no target ledger: the disclosure is closed, and Jobs still
  // never scans ledgers to render a card.
  expect(await targetResultLedgerReadCount(page)).toBe(0);

  const disclosure = large.locator('summary').filter({ hasText: 'Pixel checks' });
  await expect(disclosure).toBeVisible();
  await disclosure.click();

  await expect(large).toContainText(
    'Pixel-check summary: 1 of 1 processed target lacked one or more checks · 0 had measured findings · 0 had none of these measured findings.',
  );
  await expect(large).toContainText(
    'Advisory only. These checks never kept or put back a target.',
  );
  await expect(large).toContainText('Target 1');
  await expect(large).toContainText('perceptual-change-negligible');
  await expect(large).toContainText('highlight-clipping-introduced');
  expect(await targetResultLedgerReadCount(page)).toBe(1);

  // Re-opening the same unchanged record is served from the cache.
  await disclosure.click();
  await disclosure.click();
  await expect(large).toContainText('Pixel-check summary:');
  expect(await targetResultLedgerReadCount(page)).toBe(1);

  // A mixed, still-running batch: one fully measured clear target beside one
  // legacy target this version never measured. The batch is not described as
  // clear, and a job that has not settled says "so far".
  const paused = jobs.locator('[data-automation-job="paused-safe"]');
  const pausedDisclosure = paused.locator('summary').filter({ hasText: 'Pixel checks' });
  await pausedDisclosure.click();
  await expect(paused).toContainText(
    'Pixel-check summary so far: 1 of 2 processed targets lacked one or more checks · 0 had measured findings · 1 had none of these measured findings.',
  );
  await expect(paused).toContainText(
    'Pixel-check summary: this target was not measured by this version.',
  );

  // Advisory means advisory: no finding moved a job into Needs Attention, and
  // the disclosure offers no Keep, Put Back, or retry control of any kind.
  await expect(large.getByRole('button', { name: /Keep|Put Back|Retry/ })).toHaveCount(0);
  await expect(
    jobs.getByRole('region', { name: 'Needs Attention' }).locator('[data-automation-job="large-artifacts"]'),
  ).toHaveCount(0);
});

function documentPathSentinel(): string {
  return '~/private/path-sentinel';
}
