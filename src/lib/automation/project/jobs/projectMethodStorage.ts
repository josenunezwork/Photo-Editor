import { sha256Text } from '@/lib/automation/core/digest';
import { publishLibraryChange } from '@/lib/library/libraryNotifications';
import {
  AUTOMATION_JOBS_STORE,
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_METHOD_CANDIDATES_STORE,
  AUTOMATION_METHOD_PUBLICATIONS_STORE,
  type AutomationJobLoadResult,
  type AutomationJobMutationResult,
} from './database';
import { methodCandidateByteLength, validateMethodCandidate } from './projectMethodCandidate';
import type { ProjectMethodPublicationData } from './projectMethodLibrary';
import { projectMethodPublicationId } from './projectMethodTypes';
import { methodProductPointDigest, PROJECT_METHOD_JOB_KIND, type ProjectMethodCandidateRecord, type ProjectMethodKeepJournal } from './projectMethodTypes';
import { decodeAutomationJobItem, decodeAutomationJobRecord, type AutomationJobFence, type AutomationJobItem, type AutomationJobRecord } from './types';
import { automationJobPhotoCountsLabel } from './jobOutcomeCopy';

interface ProjectMethodStoragePorts {
  transact<T>(stores: string | string[], mode: IDBTransactionMode, work: (context: { store: (name: string) => IDBObjectStore }) => Promise<T>): Promise<T>;
  load(jobId: string): Promise<AutomationJobLoadResult>;
  requestResult<T>(request: IDBRequest<T>): Promise<T>;
  canonicalJson(value: unknown): string;
  now(): number;
  bumpedTime(record: AutomationJobRecord, now: number): number;
  isLeaseCurrent(record: AutomationJobRecord, fence: AutomationJobFence, now: number): boolean;
  validateRecord(record: AutomationJobRecord): AutomationJobRecord;
}

/** Detached result storage opens only on a method operation, before any IndexedDB transaction starts. */
export function createProjectMethodStorage(ports: ProjectMethodStoragePorts) {
  const { requestResult, canonicalJson, bumpedTime, isLeaseCurrent, validateRecord } = ports;
  return {
    /** The exact prior row is stored before the Library transaction, never in portable method metadata. */
    async writeMethodPublicationData(data: ProjectMethodPublicationData): Promise<boolean> {
      if (data.priorRef.originalHandle || !['handle', 'snapshot'].includes(data.priorSourceKind)) return false;
      const digest = await sha256Text(canonicalJson(data));
      if (!data.operationId || !data.commandId || !data.nextTileDocumentId || !Number.isSafeInteger(data.nextRevision) || data.nextRevision < 0
        || data.id !== projectMethodPublicationId(data.operationId)) return false;
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const job = decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(data.jobId)));
        const item = decodeAutomationJobItem(await requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([data.jobId, data.ordinal])));
        const target = job?.plan.projectMethod?.targets[data.ordinal];
        if (!job || job.plan.target.kind !== 'project' || job.plan.target.projectId !== data.projectId || !target || item?.methodKeep?.state !== 'intent'
          || item.methodKeep.operationId !== data.operationId || data.priorRef.id !== target.documentRefId
          || data.priorRef.source.kind !== 'snapshot' || (target.headTileDocumentId === null ? data.priorSourceKind !== 'handle' : data.priorSourceKind !== 'snapshot' || data.priorRef.source.tileDocumentId !== target.headTileDocumentId)
          || (data.priorRef.revisionAtAdd ?? null) !== target.revisionAtAdd || (data.priorRef.versions?.length ?? 0) !== target.versionCount) return false;
        const publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
        if (await requestResult(publications.get(data.id))) return false;
        await requestResult(publications.add({ ...data, digest }));
        return true;
      });
    },

    async readMethodPublicationData(operationId: string): Promise<ProjectMethodPublicationData | null> {
      const stored = await ports.transact(AUTOMATION_METHOD_PUBLICATIONS_STORE, 'readonly', async ({ store }) =>
        await requestResult(store(AUTOMATION_METHOD_PUBLICATIONS_STORE).index('byOperationId').get(operationId)) as (ProjectMethodPublicationData & { digest: string }) | undefined);
      if (!stored) return null;
      const { digest, ...data } = stored;
      return data.operationId === operationId && !data.priorRef.originalHandle && await sha256Text(canonicalJson(data)) === digest ? data : null;
    },

    /** Candidate bytes and their successful item receipt settle together, without a Library write. */
    async stageMethodCandidate(jobId: string, authority: AutomationJobFence | { readonly reviewFailure: string }, candidate: ProjectMethodCandidateRecord): Promise<AutomationJobMutationResult> {
      const checked = await ports.load(jobId);
      if (!checked.job || checked.job.plan.kind !== PROJECT_METHOD_JOB_KIND || candidate.jobId !== jobId
        || !await validateMethodCandidate(checked.job.plan, candidate)) return { status: 'invalid-transition' };
      const bytes = methodCandidateByteLength(candidate);
      if (bytes > 1024 * 1024 * 1024) return { status: 'invalid-transition' };
      const planJson = canonicalJson(checked.job.plan);
      return ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const candidates = store(AUTOMATION_METHOD_CANDIDATES_STORE);
        const record = decodeAutomationJobRecord(await requestResult(jobs.get(jobId)));
        const now = ports.now();
        const reviewing = 'reviewFailure' in authority;
        if (!record || (reviewing ? record.lease || record.status !== 'succeeded' : !isLeaseCurrent(record, authority, now))) return { status: 'fenced' };
        const summary = record.batchSummary;
        const item = decodeAutomationJobItem(await requestResult(items.get([jobId, candidate.ordinal])));
        if (canonicalJson(record.plan) !== planJson || !summary || !item
          || item.exportCount || candidate.id !== `method:${jobId}:${candidate.ordinal}`) return { status: 'invalid-transition' };
        if (reviewing) {
          // The user can settle only the same ambiguous row they saw. A competing click or rerun cannot replace it.
          if (item.status !== 'skipped' || !item.needsCheck || item.methodFailureJson !== authority.reviewFailure
            || summary.activeOrdinal !== null || summary.completed !== summary.total || summary.skipped < 1 || !summary.needsCheck
            || candidate.receipt.subject?.route !== 'product-click') return { status: 'invalid-transition' };
          if (methodProductPointDigest(authority.reviewFailure) !== candidate.receipt.pixelDigest) return { status: 'invalid-transition' };
        } else if (summary.activeOrdinal !== candidate.ordinal || item.status !== 'running') return { status: 'invalid-transition' };
        const ledgerRows = await requestResult(items.getAll()) as AutomationJobItem[];
        const storedBytes = ledgerRows.reduce((sum, row) => sum + (decodeAutomationJobItem(row)?.methodResult?.storageBytes ?? 0), 0);
        if (await requestResult(candidates.getKey(candidate.id)) || storedBytes + bytes > 4 * 1024 * 1024 * 1024) return { status: 'invalid-transition' };
        const methodResult = { candidateId: candidate.id, payloadDigest: candidate.payloadDigest, storageBytes: bytes, executionJson: canonicalJson(candidate.receipt) };
        const { methodFailureJson: _failure, needsCheck: _needsCheck, ...previous } = item;
        const nextItem = { ...previous, status: 'succeeded' as const, endedAt: now, skipReason: null, methodResult };
        if (!decodeAutomationJobItem(nextItem)) return { status: 'invalid-transition' };
        const nextSummary = reviewing
          ? { ...summary, processed: summary.processed + 1, skipped: summary.skipped - 1, needsCheck: summary.needsCheck! - 1 }
          : { ...summary, completed: summary.completed + 1, processed: summary.processed + 1, nextOrdinal: candidate.ordinal + 1, activeOrdinal: null, activeTimeMs: null };
        const artifacts = reviewing ? record.artifacts.map(artifact => artifact.kind === 'report' && artifact.id === `report:${jobId}`
          ? { ...artifact, summary: automationJobPhotoCountsLabel(nextSummary, 'prepared'),
            metrics: { processed: nextSummary.processed, skipped: nextSummary.skipped, exported: nextSummary.exported } }
          : artifact) : record.artifacts;
        const next = validateRecord({ ...record, updatedAt: bumpedTime(record, now), batchSummary: nextSummary, artifacts });
        await requestResult(candidates.add(candidate));
        await requestResult(items.put(nextItem));
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
    },

    async readMethodCandidate(jobId: string, ordinal: number): Promise<ProjectMethodCandidateRecord | null> {
      const snapshot = await ports.transact([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE], 'readonly', async ({ store }) => ({
        job: decodeAutomationJobRecord(await requestResult(store(AUTOMATION_JOBS_STORE).get(jobId))),
        item: decodeAutomationJobItem(await requestResult(store(AUTOMATION_JOB_ITEMS_STORE).get([jobId, ordinal]))),
        candidate: await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).get(`method:${jobId}:${ordinal}`)) as ProjectMethodCandidateRecord | undefined,
      }));
      const { job, item, candidate } = snapshot;
      if (!job || !item?.methodResult || !candidate || candidate.jobId !== jobId || candidate.ordinal !== ordinal
        || item.methodResult.candidateId !== candidate.id || item.methodResult.payloadDigest !== candidate.payloadDigest
        || item.methodResult.executionJson !== canonicalJson(candidate.receipt)) return null;
      return await validateMethodCandidate(job.plan, candidate) ? candidate : null;
    },

    /**
     * Withdraws a Keep intent that published nothing. Without a publication receipt the Library head cannot have moved.
     * A receipt is retired with the intent only when the caller proved the Library transaction committed no change;
     * an ambiguous commit keeps both as the no-replay fence.
     */
    async releaseMethodKeepIntent(jobId: string, ordinal: number, expectedJson: string, operationId: string, confirmedNoOp: boolean,
      previous: ProjectMethodKeepJournal | null): Promise<AutomationJobMutationResult> {
      const result = await ports.transact<AutomationJobMutationResult>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE), items = store(AUTOMATION_JOB_ITEMS_STORE), publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
        const record = decodeAutomationJobRecord(await requestResult(jobs.get(jobId)));
        const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
        const intent = item?.methodKeep;
        if (!record || record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.lease || !item || !intent
          || (intent.state !== 'intent' && intent.state !== 'uncertain') || intent.publication
          || intent.operationId !== operationId || canonicalJson(intent) !== expectedJson) return { status: 'invalid-transition' };
        const marker = await requestResult(publications.index('byOperationId').get(operationId)) as ProjectMethodPublicationData | undefined;
        if (marker && (!confirmedNoOp || marker.jobId !== jobId || marker.ordinal !== ordinal || marker.operationId !== operationId)) return { status: 'invalid-transition' };
        if (marker) await requestResult(publications.delete(marker.id));
        const { methodKeep: _withdrawn, ...rest } = item;
        const next = validateRecord({ ...record, updatedAt: bumpedTime(record, ports.now()) });
        await requestResult(items.put(previous ? { ...rest, methodKeep: previous } : rest));
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
      if (result.status === 'updated') publishLibraryChange({ kind: 'look-results-changed', jobId });
      return result;
    },

    /** Compare-and-set journals fence duplicate clicks and uncertain cross-database publication. */
    async writeMethodKeepJournal(jobId: string, ordinal: number, expectedJson: string, captured: ProjectMethodKeepJournal): Promise<AutomationJobMutationResult> {
      const result = await ports.transact<AutomationJobMutationResult>([AUTOMATION_JOBS_STORE, AUTOMATION_JOB_ITEMS_STORE, AUTOMATION_METHOD_CANDIDATES_STORE, AUTOMATION_METHOD_PUBLICATIONS_STORE], 'readwrite', async ({ store }) => {
        const jobs = store(AUTOMATION_JOBS_STORE);
        const items = store(AUTOMATION_JOB_ITEMS_STORE);
        const record = decodeAutomationJobRecord(await requestResult(jobs.get(jobId)));
        const item = decodeAutomationJobItem(await requestResult(items.get([jobId, ordinal])));
        if (!record || record.plan.kind !== PROJECT_METHOD_JOB_KIND || record.lease || !['succeeded', 'interrupted', 'cancelled', 'failed', 'paused'].includes(record.status)
          || !item?.methodResult || item.status !== 'succeeded' || canonicalJson(item.methodKeep ?? null) !== expectedJson) return { status: 'invalid-transition' };
        if (!await requestResult(store(AUTOMATION_METHOD_CANDIDATES_STORE).getKey(item.methodResult.candidateId))) return { status: 'invalid-transition' };
        const from = item.methodKeep;
        const startsKeep = captured.state === 'intent' && captured.retryFrom !== undefined
          && (!from || from.state === 'undone' && from.operationId !== captured.operationId)
          && canonicalJson(captured.retryFrom) === canonicalJson(from?.publication ?? null);
        const sameRetryBase = captured.retryFrom === from?.retryFrom || captured.retryFrom != null && from?.retryFrom != null
          && canonicalJson(captured.retryFrom) === canonicalJson(from.retryFrom);
        const continuesAttempt = from && from.operationId === captured.operationId && (
          from.state === 'intent' && (captured.state === 'kept' || captured.state === 'uncertain' && sameRetryBase)
          || from.state === 'uncertain' && !from.publication && captured.state === 'kept'
          || from.state === 'kept' && captured.state === 'undo-intent'
          || from.state === 'undo-intent' && ['kept', 'undone', 'uncertain'].includes(captured.state));
        if (!startsKeep && (!continuesAttempt || from?.publication && canonicalJson(from.publication) !== canonicalJson(captured.publication))) return { status: 'invalid-transition' };
        // A settled Undo needs only its journal. Retire this attempt's marker in the same transaction.
        if (captured.state === 'undone') {
          const publications = store(AUTOMATION_METHOD_PUBLICATIONS_STORE);
          const marker = await requestResult(publications.get(projectMethodPublicationId(captured.operationId))) as ProjectMethodPublicationData | undefined;
          if (marker?.jobId === jobId && marker.ordinal === ordinal) await requestResult(publications.delete(marker.id));
        }
        const next = validateRecord({ ...record, updatedAt: bumpedTime(record, ports.now()) });
        await requestResult(items.put({ ...item, methodKeep: captured }));
        await requestResult(jobs.put(next));
        return { status: 'updated', job: next };
      });
      // Intent is still in flight across two databases. Peers show the settled transition.
      if (result.status === 'updated' && captured.state !== 'intent' && captured.state !== 'undo-intent') {
        publishLibraryChange({ kind: 'look-results-changed', jobId });
      }
      return result;
    },
  };
}
