import type { SeriesPreparationStateV1, SeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseSeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { verifySeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentCanonical';

/** Recovery presentation only. A persisted dispatch is uncertain, never a request to execute it again. */
export async function projectRecoveredSeriesJournalV1(value: unknown): Promise<SeriesPublicationJournalV1 | null> {
  const journal = await verifySeriesPublicationJournalV1(value);
  if (!journal) return null;
  const uncertain = journal.targets.some(target => target.status === 'dispatching' || target.status === 'uncertain');
  return Object.freeze({ ...journal, status: uncertain ? 'uncertain' : journal.status === 'running' || journal.status === 'stopping' ? 'stopped' : journal.status,
    targets: Object.freeze(journal.targets.map(target => target.status === 'dispatching'
      ? Object.freeze({ documentRefId: target.documentRefId, publicationId: target.publicationId, versionId: target.versionId,
        nextHeadTileDocumentId: target.nextHeadTileDocumentId, status: 'uncertain' as const, reason: 'recovery-required' as const }) : target)) });
}

/** No recovered row revives a native ticket or privately proves retry eligibility. */
export function projectRecoveredSeriesPreparationV1(value: unknown): SeriesPreparationStateV1 | null {
  const state = parseSeriesPreparationStateV1(value);
  if (!state) return null;
  return parseSeriesPreparationStateV1({ ...state, status: 'stopped', targets: state.targets.map(target => target.phase === 'preparing'
    ? { documentRefId: target.documentRefId, phase: 'needs-decision', reason: 'recovery-required' } : target) });
}
