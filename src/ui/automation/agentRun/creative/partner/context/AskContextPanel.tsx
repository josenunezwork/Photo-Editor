import { useId } from 'react';
import { ASK_CONTROL_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ContextRecordCard } from './ContextRecordCard';
import { contextConsumptionIsCurrent, contextContainsDependency, contextDependenciesContain, type AskContextPanelProps } from './contextPresentationTypes';
import { CONTEXT_COPY as COPY } from './contextCopy';

/** The host supplies current manifests; mounting never loads, saves or interprets context. */
export function AskContextPanel({ projectId, records, includedManifest, consumedManifest, consumedDependencies = [], forgotten = false, currentness, startFreshAvailability = currentness, operationStatus, brief, sharing,
  needsContextReset = false, startFreshProjectId = null, onInspect, onSetIncluded, onDelete, onStartFresh, onStartFreshWithoutContext, onEditProjectBrief, onReturnToConversation }: AskContextPanelProps) {
  const current = currentness.enabled && includedManifest?.projectId === projectId;
  const consumed = current && contextConsumptionIsCurrent(includedManifest, consumedManifest);
  const freshGuidanceId = useId();
  const resetProjectId = startFreshProjectId?.trim() ?? '';
  const resetFresh = needsContextReset === true && includedManifest === null && resetProjectId.length > 0 && onStartFreshWithoutContext !== undefined;
  const fresh = startFreshAvailability.enabled && (resetFresh || (includedManifest !== null && includedManifest.projectId === projectId));
  return <section aria-label={COPY.title} className="space-y-3" data-testid="ask-context-panel">
    <p className="text-[12px] text-secondary">{COPY.local}</p>
    {brief}
    {!projectId ? <p className="text-[12px] text-secondary">{resetFresh ? COPY.unavailable : COPY.noProject}</p>
      : records.length === 0 ? <p className="text-[12px] text-secondary">{forgotten ? COPY.forgottenState : COPY.empty}</p> : records.map(record => <ContextRecordCard
        key={`${record.dependency.kind}:${record.dependency.id}`} record={currentness.enabled ? record : { ...record, include: currentness }}
        included={contextContainsDependency(includedManifest, projectId, record.dependency)}
        consumed={consumed && contextContainsDependency(consumedManifest, projectId, record.dependency) && contextDependenciesContain(consumedDependencies, record.dependency)}
        onInspect={onInspect} onSetIncluded={onSetIncluded} onDelete={onDelete} />)}
    {!currentness.enabled && <p role="status" className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[currentness.reason]}</p>}
    {operationStatus}
    {sharing}
    <p className="text-[12px] text-secondary">{COPY.deleteMeaning}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!fresh}
        aria-describedby={resetFresh ? freshGuidanceId : undefined}
        onClick={() => { if (!fresh) return; if (resetFresh) onStartFreshWithoutContext?.(); else if (includedManifest) onStartFresh(includedManifest); }}>{COPY.fresh}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!projectId} onClick={() => { if (projectId) onEditProjectBrief(); }}>{COPY.editBrief}</button>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={onReturnToConversation}>{COPY.return}</button>
    </div>
    {resetFresh && <p id={freshGuidanceId} className="text-[12px] text-secondary">{COPY.freshResetMeaning}</p>}
    <p className="text-[12px] text-secondary">{COPY.freshMeaning}</p>
  </section>;
}
