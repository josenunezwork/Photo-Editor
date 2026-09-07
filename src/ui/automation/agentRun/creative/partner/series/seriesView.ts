import type { SeriesPreparationStateV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { AutomationJobItem } from '@/lib/automation/project/jobs/types';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { SERIES_COPY as COPY } from './seriesCopy';

export type SeriesFilter = 'all' | 'attention' | 'changed' | 'unchanged' | 'excluded';
export type SeriesDisplayStatus = SeriesPreparationStateV1['targets'][number]['phase'] | 'saved' | 'unknown' | 'put-back';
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
  readonly seriesId: string; readonly scopeRevision: number; readonly jobId: string;
  readonly items: readonly AutomationJobItem[];
}
export interface SeriesCounts {
  readonly total: number; readonly selected: number; readonly attention: number; readonly unchanged: number;
  readonly excluded: number; readonly unavailable: number; readonly pending: number; readonly saved: number;
  readonly ready: number;
}
const ATTENTION: readonly SeriesDisplayStatus[] = ['unknown', 'needs-decision', 'failed'];

/** Scope order is stable; extra considered exclusions/overflow follow, and absent facts stay visible. */
export function projectSeriesTargets(state: SeriesPreparationStateV1, presentation: readonly SeriesTargetPresentation[],
  selectedIds: readonly string[], publications?: SeriesPublicationPresentation): readonly SeriesTargetView[] {
  const ids = [...state.scope.targetRefIds];
  for (const item of presentation) if (item.documentRefId !== state.scope.exampleRefId && !ids.includes(item.documentRefId)) ids.push(item.documentRefId);
  return ids.map(documentRefId => {
    const metadata = presentation.find(item => item.documentRefId === documentRefId);
    const prepared = state.targets.find(item => item.documentRefId === documentRefId);
    const receipt = publications?.seriesId === state.scope.seriesId && publications.scopeRevision === state.scope.scopeRevision
      ? publications.items.find(item => item.jobId === publications.jobId && item.documentRefId === documentRefId) : undefined;
    const unknown = receipt?.status === 'uncertain' || receipt?.libraryReviewJournal?.state === 'uncertain'
      || receipt?.libraryReviewJournal?.state === 'intent' || receipt?.libraryVersion?.state === 'intent' || receipt?.libraryVersion?.state === 'prepared';
    const status: SeriesDisplayStatus = unknown ? 'unknown' : receipt?.libraryVersion?.state === 'committed' ? 'saved'
      : receipt?.libraryVersion?.state === 'put-back' ? 'put-back'
      : prepared?.phase ?? metadata?.outsideScope?.status ?? 'unavailable';
    return {
      documentRefId, name: metadata?.name ?? documentRefId, sourceLabel: metadata?.sourceLabel ?? COPY.missingTarget,
      thumbnailUrl: metadata?.thumbnailUrl ?? null, groupId: metadata?.groupId ?? null,
      exampleName: metadata?.exampleName ?? null, changeSummary: metadata?.changeSummary ?? null,
      preserveColorMood: metadata?.preserveColorMood ?? false, status,
      reason: prepared && 'reason' in prepared ? ASK_REFUSAL_COPY[prepared.reason] : metadata?.outsideScope?.reason ?? (!prepared ? COPY.missingTarget : null),
      selected: status === 'ready' && selectedIds.includes(documentRefId), canSelect: status === 'ready',
      canInspect: status === 'ready' || status === 'unchanged',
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
    pending: targets.filter(target => target.status === 'not-started' || target.status === 'preparing').length,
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
export function exactSeriesSelection(targets: readonly SeriesTargetView[], selectedIds: readonly string[], reviewedIds: readonly string[]): boolean {
  if (!selectedIds.length || selectedIds.length !== new Set(selectedIds).size || selectedIds.length !== reviewedIds.length) return false;
  return selectedIds.every((id, index) => id === reviewedIds[index] && targets.some(target => target.documentRefId === id && target.canSelect));
}
export function seriesStatusCopy(status: SeriesDisplayStatus): string {
  return status === 'unchanged' ? COPY.unchangedResult : status === 'excluded' ? COPY.excludedResult : COPY[status];
}
