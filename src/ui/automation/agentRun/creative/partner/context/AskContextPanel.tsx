import { useId, type ReactNode } from 'react';
import { ASK_CONTROL_CLASS, ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ContextRecordCard } from './ContextRecordCard';
import { contextConsumptionIsCurrent, contextContainsDependency, contextDependenciesContain, type AskContextPanelProps } from './contextPresentationTypes';
import { CONTEXT_COPY as COPY } from './contextCopy';
import { ProjectContextSelectionControls } from './ProjectContextSelectionControls';

/** The action and its description remain together through pending and settled recovery. */
export function AskContextFreshAction({ enabled, guidance = false, status, onStartFresh }: Readonly<{
  enabled: boolean; guidance?: boolean; status?: ReactNode; onStartFresh: () => void;
}>) {
  const descriptionId = useId();
  return <div className="space-y-2">
    <button type="button" className={ASK_CONTROL_CLASS} disabled={!enabled}
      aria-describedby={`${guidance ? `${descriptionId}-guidance ` : ''}${descriptionId}-meaning`}
      onClick={() => { if (enabled) onStartFresh(); }}>{COPY.fresh}</button>
    {guidance && <p id={`${descriptionId}-guidance`} className="text-[12px] text-secondary">{COPY.freshResetMeaning}</p>}
    <p id={`${descriptionId}-meaning`} className="text-[12px] text-secondary">{COPY.freshMeaning}</p>
    {status}
  </div>;
}

/** The host supplies current manifests; mounting never loads, saves or interprets context. */
export function AskContextPanel({ projectId, records, includedManifest, consumedManifest, consumedDependencies = [], forgotten = false, currentness, startFreshAvailability = currentness, operationStatus, brief, sharing, selection,
  needsContextReset = false, startFreshProjectId = null, showStartFresh = true, onInspect, onSetIncluded, onDelete, onStartFresh, onStartFreshWithoutContext, onEditProjectBrief, onReturnToConversation }: AskContextPanelProps) {
  const current = (currentness.enabled || currentness.reason === 'busy') && includedManifest?.projectId === projectId;
  const consumed = current && contextConsumptionIsCurrent(includedManifest, consumedManifest);
  const resetProjectId = startFreshProjectId?.trim() ?? '';
  const resetFresh = needsContextReset === true && includedManifest === null && resetProjectId.length > 0 && onStartFreshWithoutContext !== undefined;
  const selectionFresh = selection?.active === true && selection.changes?.selected === 0 && projectId !== null && onStartFreshWithoutContext !== undefined;
  const fresh = startFreshAvailability.enabled && (resetFresh || selectionFresh || (includedManifest !== null && includedManifest.projectId === projectId));
  return <section aria-label={COPY.title} className="space-y-3" data-testid="ask-context-panel">
    <p className="text-[12px] text-secondary">{COPY.local}</p>
    {selection && <ProjectContextSelectionControls selection={selection} />}
    {brief}
    {!projectId ? <p className="p-6 text-center text-[12px] text-secondary">{resetFresh ? COPY.unavailable : COPY.noProject}</p>
      : records.length === 0 ? <p className="p-6 text-center text-[12px] text-secondary">{forgotten ? COPY.forgottenState : COPY.empty}</p> : records.map(record => <ContextRecordCard
        key={`${record.dependency.kind}:${record.dependency.id}`} record={currentness.enabled ? record : { ...record, include: currentness }}
        included={contextContainsDependency(includedManifest, projectId, record.dependency)}
        consumed={consumed && contextContainsDependency(consumedManifest, projectId, record.dependency) && contextDependenciesContain(consumedDependencies, record.dependency)}
        selection={selection?.active ? { selected: selection.basis?.rows.some(row => row.id === record.dependency.id && row.selected) === true,
          enabled: selection.editable && record.include.enabled, onChange: selected => selection.setRecord(record.dependency, selected) } : undefined}
        onInspect={onInspect} onSetIncluded={onSetIncluded} onDelete={onDelete} />)}
    {!currentness.enabled && <p role="status" className="text-[12px] text-secondary">{ASK_REFUSAL_COPY[currentness.reason]}</p>}
    {operationStatus}
    {sharing}
    <p className="text-[12px] text-secondary">{COPY.deleteMeaning}</p>
    {showStartFresh && <AskContextFreshAction enabled={fresh && !selection?.pending} guidance={resetFresh}
      onStartFresh={() => { if (resetFresh || selectionFresh) onStartFreshWithoutContext?.(); else if (includedManifest) onStartFresh(includedManifest); }} />}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!projectId || selection?.active}
        onClick={() => { if (projectId && !selection?.active) onEditProjectBrief(); }}>{COPY.editBrief}</button>
      <button type="button" className={ASK_CONTROL_CLASS} onClick={onReturnToConversation}>{COPY.return}</button>
    </div>
  </section>;
}
