import { isExactDataRecord } from '@/lib/automation/guards';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import type { SeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { loadProjectStrict, readProjectIncarnationV1, restoreProjectDocumentVersion } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import type { SeriesDraftRecordV1 } from './seriesPersistence';

interface SeriesPutBackIdentityV1 {
  readonly version: 'series-put-back-journal-v1'; readonly operationId: string; readonly jobId: string; readonly manifestDigest: string;
  readonly documentRefId: string; readonly projectId: string; readonly projectIncarnation: string; readonly publicationId: string; readonly versionId: string;
  readonly expectedProjectUpdatedAt: number; readonly expectedHeadTileDocumentId: string; readonly expectedHeadRevisionAtAdd: number | null;
  readonly expectedVersionTileDocumentId: string; readonly expectedVersionRevisionAtSave: number; readonly expectedVersionSavedAt: number;
  readonly archiveVersionId: string; readonly savedAt: number; readonly reviewDigest: string;
}
export type SeriesPutBackJournalV1 = SeriesPutBackIdentityV1 & (
  | Readonly<{ status: 'not-dispatched' | 'dispatching'; projectUpdatedAtAfter: null; reason: null }>
  | Readonly<{ status: 'restored'; projectUpdatedAtAfter: number; reason: null }>
  | Readonly<{ status: 'refused'; projectUpdatedAtAfter: null; reason: 'publication-refused' }>
  | Readonly<{ status: 'uncertain'; projectUpdatedAtAfter: null; reason: 'recovery-required' }>
);
const budget = { maxDepth: 4, maxNodes: 128, maxStringCodeUnits: 8192, maxUtf8Bytes: 16384 };
const identityFields = 'version operationId jobId manifestDigest documentRefId projectId projectIncarnation publicationId versionId expectedProjectUpdatedAt expectedHeadTileDocumentId expectedHeadRevisionAtAdd expectedVersionTileDocumentId expectedVersionRevisionAtSave expectedVersionSavedAt archiveVersionId savedAt reviewDigest'.split(' ');
const semantic = (value: unknown): value is string => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
const tile = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/.test(value);
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const digest = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** Closed metadata only. A parsed restore journal confers no user choice or mutation authority. */
export function parseSeriesPutBackJournalV1(value: unknown): SeriesPutBackJournalV1 | null {
  try {
    const parsed: unknown = JSON.parse(canonicalStableJson(value, budget));
    if (!isExactDataRecord(parsed) || Object.keys(parsed).sort().join(',') !== [...identityFields, 'status', 'projectUpdatedAtAfter', 'reason'].sort().join(',')
      || parsed.version !== 'series-put-back-journal-v1' || !digest(parsed.manifestDigest) || !digest(parsed.reviewDigest)
      || !['operationId', 'jobId', 'documentRefId', 'projectId', 'projectIncarnation', 'publicationId', 'versionId', 'archiveVersionId'].every(key => semantic(parsed[key]))
      || !['expectedProjectUpdatedAt', 'expectedVersionRevisionAtSave', 'expectedVersionSavedAt', 'savedAt'].every(key => integer(parsed[key]))
      || !(parsed.expectedHeadRevisionAtAdd === null || integer(parsed.expectedHeadRevisionAtAdd))
      || !tile(parsed.expectedHeadTileDocumentId) || !tile(parsed.expectedVersionTileDocumentId) || parsed.expectedHeadTileDocumentId === parsed.expectedVersionTileDocumentId
      || new Set([parsed.operationId, parsed.jobId, parsed.publicationId, parsed.versionId, parsed.archiveVersionId]).size !== 5) return null;
    if (parsed.status === 'restored' ? !integer(parsed.projectUpdatedAtAfter) || parsed.projectUpdatedAtAfter <= (parsed.expectedProjectUpdatedAt as number) || parsed.reason !== null
      : parsed.projectUpdatedAtAfter !== null || (parsed.status === 'refused' ? parsed.reason !== 'publication-refused'
        : parsed.status === 'uncertain' ? parsed.reason !== 'recovery-required'
          : !['not-dispatched', 'dispatching'].includes(String(parsed.status)) || parsed.reason !== null)) return null;
    return Object.freeze(parsed) as unknown as SeriesPutBackJournalV1;
  } catch { return null; }
}
export async function digestSeriesPutBackReviewV1(value: unknown): Promise<string | null> {
  const parsed = parseSeriesPutBackJournalV1(value);
  if (!parsed) return null;
  const identity = Object.fromEntries(identityFields.filter(key => key !== 'reviewDigest').map(key => [key, parsed[key as keyof SeriesPutBackIdentityV1]]));
  return sha256Text(canonicalStableJson(identity, budget), { domain: 'series-put-back-review-v1' });
}
export async function verifySeriesPutBackJournalV1(value: unknown): Promise<SeriesPutBackJournalV1 | null> {
  const parsed = parseSeriesPutBackJournalV1(value);
  return parsed && await digestSeriesPutBackReviewV1(parsed) === parsed.reviewDigest ? parsed : null;
}
export function seriesPutBackMayReplaceV1(previous: SeriesPutBackJournalV1, next: SeriesPutBackJournalV1): boolean {
  if (identityFields.some(key => previous[key as keyof SeriesPutBackIdentityV1] !== next[key as keyof SeriesPutBackIdentityV1])) return false;
  return previous.status === 'not-dispatched' ? next.status === 'dispatching'
    : previous.status === 'dispatching' && ['restored', 'refused', 'uncertain'].includes(next.status);
}
export async function projectRecoveredSeriesPutBackV1(value: unknown): Promise<SeriesPutBackJournalV1 | null> {
  const journal = await verifySeriesPutBackJournalV1(value);
  return journal?.status === 'dispatching' ? Object.freeze({ ...journal, status: 'uncertain', reason: 'recovery-required', projectUpdatedAtAfter: null }) : journal;
}
export interface SeriesPutBackPortsV1 {
  readonly database: Pick<AutomationJobsDatabase, 'readSeriesDraftRecordV1' | 'putSeriesDraftRecordV1'>;
  readonly readProject: typeof loadProjectStrict; readonly readIncarnation: typeof readProjectIncarnationV1;
  readonly restore: (...args: Parameters<typeof restoreProjectDocumentVersion>) => ReturnType<typeof restoreProjectDocumentVersion>;
  readonly isOpen: (projectId: string, documentRefId: string) => boolean;
  readonly id: () => string; readonly now: () => number;
}
const matchesReview = (journal: SeriesPutBackJournalV1, project: LibraryProject | null): boolean => {
  const ref = project?.documents.find(ref => ref.id === journal.documentRefId);
  const version = ref?.versions?.find(version => version.id === journal.versionId);
  return !!project && project.id === journal.projectId && project.updatedAt === journal.expectedProjectUpdatedAt && ref?.source.kind === 'snapshot'
    && ref.source.tileDocumentId === journal.expectedHeadTileDocumentId && (ref.revisionAtAdd ?? null) === journal.expectedHeadRevisionAtAdd
    && !!version && version.tileDocumentId === journal.expectedVersionTileDocumentId && version.revisionAtSave === journal.expectedVersionRevisionAtSave
    && version.savedAt === journal.expectedVersionSavedAt && !ref.versions?.some(version => version.id === journal.archiveVersionId);
};
const provesRestore = (journal: SeriesPutBackJournalV1, project: LibraryProject): boolean => {
  const ref = project.documents.find(ref => ref.id === journal.documentRefId);
  const archive = ref?.versions?.find(version => version.id === journal.archiveVersionId);
  return project.id === journal.projectId && project.updatedAt > journal.expectedProjectUpdatedAt && ref?.source.kind === 'snapshot'
    && ref.source.tileDocumentId === journal.expectedVersionTileDocumentId && ref.revisionAtAdd === journal.expectedVersionRevisionAtSave
    && !ref.versions?.some(version => version.id === journal.versionId) && !!archive
    && archive.tileDocumentId === journal.expectedHeadTileDocumentId && archive.revisionAtSave === (journal.expectedHeadRevisionAtAdd ?? 0) && archive.savedAt === journal.savedAt;
};

/** One explicitly displayed restore choice. Hydration never calls execute or restores a pending token. */
export function createSeriesPutBackOwnerV1(ports: SeriesPutBackPortsV1) {
  let disposed = false; let generation = 0; let pending: { token: object; review: SeriesPutBackJournalV1; publication: SeriesPublicationJournalV1 } | null = null;
  let active = false;
  const saved = new Map<string, SeriesDraftRecordV1>();
  const persist = async (journal: SeriesPutBackJournalV1) => {
    const previous = saved.get(journal.operationId);
    const result = await ports.database.putSeriesDraftRecordV1({ id: journal.operationId, projectId: journal.projectId, projectIncarnation: journal.projectIncarnation,
      payload: journal, expected: previous ? { incarnation: previous.incarnation, revision: previous.revision } : null });
    if (result.status !== 'stored') return false;
    saved.set(journal.operationId, result.record); return true;
  };
  return {
    async prepare(jobId: string, documentRefId: string): Promise<Readonly<{ token: object; review: SeriesPutBackJournalV1 }> | null> {
      pending = null; const ownedGeneration = ++generation;
      if (disposed || active) return null;
      const row = await ports.database.readSeriesDraftRecordV1(jobId);
      if (row?.payload.version !== 'series-publication-journal-v1' || !['settled', 'stopped'].includes(row.payload.status)) return null;
      const publication = row.payload; const target = publication.targets.find(target => target.documentRefId === documentRefId);
      const source = publication.manifest.targets.find(target => target.documentRefId === documentRefId)?.sourceHead;
      if (target?.status !== 'committed' || !source || ports.isOpen(row.projectId, documentRefId)) return null;
      const project = await ports.readProject(row.projectId);
      const ref = project?.documents.find(ref => ref.id === documentRefId); const version = ref?.versions?.find(version => version.id === target.versionId);
      if (!project || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== target.nextHeadTileDocumentId
        || !version || version.tileDocumentId !== source.headTileDocumentId || version.revisionAtSave !== (source.headRevisionAtAdd ?? 0)
        || version.savedAt !== target.savedAt || await ports.readIncarnation(row.projectId) !== row.projectIncarnation) return null;
      // A single create-only key per actual publication prevents a second owner or reload
      // from minting a fresh restore after an uncertain prior dispatch.
      const operationId = `putback-${await sha256Text(canonicalStableJson({ jobId, publicationId: target.publicationId, manifestDigest: publication.manifest.manifestDigest }, budget), { domain: 'series-put-back-operation-v1' })}`;
      if (await ports.database.readSeriesDraftRecordV1(operationId)) return null;
      const candidate: SeriesPutBackJournalV1 = { version: 'series-put-back-journal-v1', operationId, jobId, manifestDigest: publication.manifest.manifestDigest,
        documentRefId, projectId: row.projectId, projectIncarnation: row.projectIncarnation, publicationId: target.publicationId, versionId: target.versionId,
        expectedProjectUpdatedAt: project.updatedAt, expectedHeadTileDocumentId: target.nextHeadTileDocumentId, expectedHeadRevisionAtAdd: ref.revisionAtAdd ?? null,
        expectedVersionTileDocumentId: version.tileDocumentId, expectedVersionRevisionAtSave: version.revisionAtSave, expectedVersionSavedAt: version.savedAt,
        archiveVersionId: ports.id(), savedAt: ports.now(), reviewDigest: '0'.repeat(64), status: 'not-dispatched', projectUpdatedAtAfter: null, reason: null };
      const digest = await digestSeriesPutBackReviewV1(candidate); const review = digest && await verifySeriesPutBackJournalV1({ ...candidate, reviewDigest: digest });
      if (!review || disposed || ownedGeneration !== generation || ports.isOpen(row.projectId, documentRefId)) return null;
      const token = Object.freeze({}); pending = { token, review, publication }; return Object.freeze({ token, review });
    },
    async execute(token: object): Promise<Readonly<{ journal: SeriesPutBackJournalV1; durable: boolean }> | null> {
      const accepted = pending;
      if (disposed || active || !accepted || accepted.token !== token) return null;
      pending = null; active = true; const ownedGeneration = generation;
      let journal = accepted.review; let dispatched = false;
      try {
        const publication = await ports.database.readSeriesDraftRecordV1(journal.jobId);
        if (publication?.payload.version !== 'series-publication-journal-v1' || JSON.stringify(publication.payload) !== JSON.stringify(accepted.publication)
          || await ports.readIncarnation(journal.projectId) !== journal.projectIncarnation || !matchesReview(journal, await ports.readProject(journal.projectId))
          || disposed || ownedGeneration !== generation || ports.isOpen(journal.projectId, journal.documentRefId)) return null;
        if (!await persist(journal)) return null;
        journal = { ...journal, status: 'dispatching', projectUpdatedAtAfter: null, reason: null };
        if (!await persist(journal)) return null;
        if (disposed || ownedGeneration !== generation) {
          journal = { ...journal, status: 'refused', reason: 'publication-refused', projectUpdatedAtAfter: null };
          return { journal, durable: await persist(journal) };
        }
        dispatched = true;
        const outcome = await ports.restore(journal.projectId, journal.documentRefId, journal.versionId, journal.archiveVersionId, journal.savedAt, {
          expectedProjectIncarnation: journal.projectIncarnation, expectedProjectUpdatedAt: journal.expectedProjectUpdatedAt,
          expectedHeadTileDocumentId: journal.expectedHeadTileDocumentId, expectedHeadRevisionAtAdd: journal.expectedHeadRevisionAtAdd ?? undefined,
          expectedVersionTileDocumentId: journal.expectedVersionTileDocumentId, expectedVersionRevisionAtSave: journal.expectedVersionRevisionAtSave,
          expectedVersionSavedAt: journal.expectedVersionSavedAt,
        }, () => !disposed && ownedGeneration === generation && !ports.isOpen(journal.projectId, journal.documentRefId));
        journal = outcome.status === 'changed' ? provesRestore(journal, outcome.project)
          ? { ...journal, status: 'restored', projectUpdatedAtAfter: outcome.project.updatedAt, reason: null }
          : { ...journal, status: 'uncertain', projectUpdatedAtAfter: null, reason: 'recovery-required' }
          : { ...journal, status: 'refused', projectUpdatedAtAfter: null, reason: 'publication-refused' };
        const actual = journal;
        try { return { journal: actual, durable: await persist(actual) }; } catch { return { journal: actual, durable: false }; }
      } catch {
        if (!dispatched) return null;
        journal = { ...journal, status: 'uncertain', projectUpdatedAtAfter: null, reason: 'recovery-required' };
        try { return { journal, durable: await persist(journal) }; } catch { return { journal, durable: false }; }
      } finally { active = false; }
    },
    cancel() { generation++; pending = null; },
    dispose() { disposed = true; generation++; pending = null; },
  };
}
