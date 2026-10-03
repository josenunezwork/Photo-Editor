import type { SeriesPutBackJournalV1 } from '@/lib/automation/agent/creativePartner/series/seriesPutBack';
import type { SeriesDraftManifestV1, SeriesPreparationStateV1, SeriesPublicationJournalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SERIES_COPY as COPY } from './seriesCopy';

export type SeriesFilter = 'all' | 'attention' | 'changed' | 'unchanged' | 'excluded';
/** A captured navigation sequence carries no source proof or selection authority. */
export interface SeriesComparisonSequence {
  readonly identity: object;
  readonly seriesId: string;
  readonly manifestId: string;
  readonly manifestDigest: string;
  readonly filter: SeriesFilter;
  readonly targetRefIds: readonly string[];
  readonly index: number;
}
export type SeriesDisplayStatus = SeriesPreparationStateV1['targets'][number]['phase'] | 'saved' | 'unknown' | 'put-back' | 'saving' | 'save-refused' | 'save-not-started' | 'put-back-refused' | 'putting-back';
/** View-only identity, presentation and scope exceptions; never a second preparation DTO. */
export interface SeriesTargetPresentation {
  readonly documentRefId: string;
  readonly name: string;
  readonly sourceLabel: string;
  readonly thumbnailUrl: string | null;
  readonly groupId: string | null;
  readonly exampleName: string | null;
  readonly changeSummary: string | null;
  readonly preserveColorMood: boolean;
  readonly outsideScope?: Readonly<{ status: 'excluded' | 'unavailable'; reason: string }>;
}
export interface SeriesTargetView extends SeriesTargetPresentation {
  readonly status: SeriesDisplayStatus;
  readonly reason: string | null;
  readonly selected: boolean;
  readonly canSelect: boolean;
  readonly canInspect: boolean;
}
export interface SeriesPublicationPresentation {
  readonly journal: SeriesPublicationJournalV1;
  /** Only an attached live runtime may describe dispatching as in progress. */
  readonly live: boolean;
  readonly putBackJournals?: readonly SeriesPutBackJournalV1[];
}
export interface SeriesCounts {
  readonly total: number; readonly selected: number; readonly attention: number; readonly unchanged: number;
  readonly excluded: number; readonly unavailable: number; readonly pending: number; readonly saved: number;
  readonly ready: number;
}
const ATTENTION: readonly SeriesDisplayStatus[] = ['unknown', 'needs-decision', 'failed', 'save-refused', 'put-back-refused'];

/** Scope order is stable; extra considered exclusions/overflow follow, and absent facts stay visible. */
export function projectSeriesTargets(state: SeriesPreparationStateV1, presentation: readonly SeriesTargetPresentation[],
  selectedIds: readonly string[], publications?: SeriesPublicationPresentation): readonly SeriesTargetView[] {
  const ids = [...state.scope.targetRefIds];
  for (const item of presentation) if (item.documentRefId !== state.scope.exampleRefId && !ids.includes(item.documentRefId)) ids.push(item.documentRefId);
  return ids.map(documentRefId => {
    const metadata = presentation.find(item => item.documentRefId === documentRefId);
    const prepared = state.targets.find(item => item.documentRefId === documentRefId);
    const journal = publications?.journal;
    const scope = journal?.manifest.scope;
    const correlated = scope?.seriesId === state.scope.seriesId && scope.scopeRevision === state.scope.scopeRevision
      && scope.assignmentId === state.scope.assignmentId && scope.projectId === state.scope.projectId && scope.exampleRefId === state.scope.exampleRefId
      && scope.targetRefIds.length === state.scope.targetRefIds.length && scope.targetRefIds.every((id, index) => id === state.scope.targetRefIds[index]);
    const receipt = correlated ? journal?.targets.find(item => item.documentRefId === documentRefId) : undefined;
    const restore = correlated && journal ? correlatedSeriesPutBack(journal, documentRefId, publications?.putBackJournals ?? []) : undefined;
    const status: SeriesDisplayStatus = restore?.status === 'restored' ? 'put-back' : restore?.status === 'uncertain' ? 'unknown'
      : restore?.status === 'dispatching' ? publications?.live ? 'putting-back' : 'unknown' : restore?.status === 'refused' ? 'put-back-refused' : receipt?.status === 'uncertain' || receipt?.status === 'dispatching' && !publications?.live ? 'unknown'
      : receipt?.status === 'committed' ? 'saved' : receipt?.status === 'dispatching' ? 'saving'
      : receipt?.status === 'refused' ? 'save-refused' : receipt?.status === 'not-dispatched' ? 'save-not-started'
      : prepared?.phase ?? metadata?.outsideScope?.status ?? 'unavailable';
    return {
      documentRefId, name: metadata?.name ?? documentRefId, sourceLabel: metadata?.sourceLabel ?? COPY.missingTarget,
      thumbnailUrl: metadata?.thumbnailUrl ?? null, groupId: metadata?.groupId ?? null,
      exampleName: metadata?.exampleName ?? null, changeSummary: metadata?.changeSummary ?? null,
      preserveColorMood: metadata?.preserveColorMood ?? false, status,
      reason: restore?.reason ? ASK_REFUSAL_COPY[restore.reason] : receipt?.status === 'refused' ? ASK_REFUSAL_COPY[receipt.reason] : prepared ? ('reason' in prepared ? ASK_REFUSAL_COPY[prepared.reason] : null) : metadata?.outsideScope?.reason ?? COPY.missingTarget,
      selected: status === 'ready' && selectedIds.includes(documentRefId), canSelect: status === 'ready' && !publications,
      canInspect: prepared?.phase === 'ready' || prepared?.phase === 'unchanged',
    };
  });
}
export function countSeriesTargets(targets: readonly SeriesTargetView[]): SeriesCounts {
  return {
    total: targets.length, selected: targets.filter(target => target.selected && target.canSelect).length,
    attention: targets.filter(target => ATTENTION.includes(target.status)).length,
    unchanged: targets.filter(target => target.status === 'unchanged').length,
    excluded: targets.filter(target => target.status === 'excluded').length,
    unavailable: targets.filter(target => target.status === 'unavailable').length,
    pending: targets.filter(target => target.status === 'not-started' || target.status === 'preparing' || target.status === 'saving' || target.status === 'save-not-started' || target.status === 'putting-back').length,
    saved: targets.filter(target => target.status === 'saved' || target.status === 'put-back').length,
    ready: targets.filter(target => target.status === 'ready').length,
  };
}
export function filterSeriesTargets(targets: readonly SeriesTargetView[], filter: SeriesFilter): readonly SeriesTargetView[] {
  if (filter === 'all') return targets;
  return targets.filter(target => filter === 'attention' ? ATTENTION.includes(target.status) || target.status === 'unavailable'
    : filter === 'changed' ? target.status === 'ready' || target.status === 'saved'
    : target.status === filter);
}
export function projectSeriesComparisonIds(manifest: SeriesDraftManifestV1, targets: readonly SeriesTargetView[], filter: SeriesFilter): readonly string[] {
  const displayed = filterSeriesTargets(targets, filter);
  return manifest.targets.filter(target => manifest.scope.targetRefIds.includes(target.documentRefId)
    && displayed.some(item => item.documentRefId === target.documentRefId && item.canInspect))
    .slice(0, 23).map(target => target.documentRefId);
}
export function exactSeriesSelection(targets: readonly SeriesTargetView[], selectedIds: readonly string[], reviewedIds: readonly string[]): boolean {
  if (!selectedIds.length || selectedIds.length !== new Set(selectedIds).size || selectedIds.length !== reviewedIds.length) return false;
  return selectedIds.every((id, index) => id === reviewedIds[index] && targets.some(target => target.documentRefId === id && target.canSelect));
}
export function seriesStatusCopy(status: SeriesDisplayStatus): string {
  return status === 'unchanged' ? COPY.unchangedResult : status === 'excluded' ? COPY.excludedResult : COPY[status];
}

/** Historical manifest facts only; no budget, source preview, or live capability is invented. */
export function projectSavedSeriesManifestTargets(manifest: SeriesDraftManifestV1,
  presentation: readonly SeriesTargetPresentation[], journal: SeriesPublicationJournalV1 | null, putBackJournals: readonly SeriesPutBackJournalV1[] = []): readonly SeriesTargetView[] {
  const correlated = journal?.manifest.manifestId === manifest.manifestId && journal.manifest.manifestDigest === manifest.manifestDigest;
  return manifest.targets.map(target => {
    const metadata = presentation.find(item => item.documentRefId === target.documentRefId);
    const receipt = correlated ? journal?.targets.find(item => item.documentRefId === target.documentRefId) : undefined;
    const restore = correlated && journal ? correlatedSeriesPutBack(journal, target.documentRefId, putBackJournals) : undefined;
    const status: SeriesDisplayStatus = restore?.status === 'restored' ? 'put-back' : restore?.status === 'uncertain' || restore?.status === 'dispatching' ? 'unknown'
      : restore?.status === 'refused' ? 'put-back-refused' : receipt?.status === 'uncertain' || receipt?.status === 'dispatching' ? 'unknown'
      : receipt?.status === 'committed' ? 'saved' : receipt?.status === 'refused' ? 'save-refused'
      : receipt?.status === 'not-dispatched' ? 'save-not-started' : target.disposition;
    return { documentRefId: target.documentRefId, name: metadata?.name ?? target.documentRefId,
      sourceLabel: COPY.savedRecord, thumbnailUrl: null, groupId: manifest.groups.find(group => group.targetRefIds.includes(target.documentRefId))?.groupId ?? null,
      exampleName: null, changeSummary: null, preserveColorMood: false, status,
      reason: restore?.reason ? ASK_REFUSAL_COPY[restore.reason] : receipt?.status === 'refused' ? ASK_REFUSAL_COPY[receipt.reason] : null,
      selected: false, canSelect: false, canInspect: false };
  });
}

/** Correlates a separate observed restore receipt; a Library head match alone proves nothing. */
export function correlatedSeriesPutBack(journal: SeriesPublicationJournalV1, documentRefId: string, restores: readonly SeriesPutBackJournalV1[]) {
  const target = journal.targets.find(item => item.documentRefId === documentRefId);
  const source = journal.manifest.targets.find(item => item.documentRefId === documentRefId)?.sourceHead;
  return target?.status === 'committed' && source ? restores.find(restore => restore.jobId === journal.jobId
    && restore.projectId === journal.manifest.scope.projectId && restore.projectIncarnation === journal.manifest.projectIncarnation
    && restore.manifestDigest === journal.manifest.manifestDigest && restore.documentRefId === documentRefId
    && restore.publicationId === target.publicationId && restore.versionId === target.versionId
    && restore.expectedHeadTileDocumentId === target.nextHeadTileDocumentId && restore.expectedVersionTileDocumentId === source.headTileDocumentId
    && restore.expectedVersionRevisionAtSave === (source.headRevisionAtAdd ?? 0) && restore.expectedVersionSavedAt === target.savedAt) : undefined;
}
