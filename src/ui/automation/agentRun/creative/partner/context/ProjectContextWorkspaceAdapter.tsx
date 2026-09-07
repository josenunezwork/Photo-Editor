import { useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ProjectContextManifestV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AgentProjectBriefEditor } from '@/ui/automation/agentRun/AgentProjectBriefEditor';
import { ReferenceTray } from '@/ui/automation/agentRun/creative/references/ReferenceTray';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { AskContextPanel } from './AskContextPanel';
import { SaveDirectionPanel } from './SaveDirectionPanel';
import { SaveUnresolvedChoicePanel } from './SaveUnresolvedChoicePanel';
import type { ContextRecordPresentation } from './contextPresentationTypes';
import type { ProjectContextController } from './projectContextController';
import { CONTEXT_COPY as COPY } from './contextCopy';

export interface ProjectContextWorkspaceAdapterProps {
  readonly controller: ProjectContextController;
  readonly consumedManifest: ProjectContextManifestV1 | null;
  readonly canCaptureDirection: boolean;
  readonly captureUnavailableReason?: string;
  readonly sharing?: ReactNode;
  readonly onReturnToConversation: () => void;
  readonly allowGlobalErase?: boolean;
}

/** Storage/controller actions are real; native capture and current consumption remain Canvas-owned. */
export function ProjectContextWorkspaceAdapter({ controller, consumedManifest, canCaptureDirection, captureUnavailableReason, sharing,
  onReturnToConversation, allowGlobalErase = false }: ProjectContextWorkspaceAdapterProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [editingBrief, setEditingBrief] = useState(false);
  const [temperatureSelected, setTemperatureSelected] = useState(true);
  const [note, setNote] = useState<Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }> | null>(null);
  const available: CreativeAssignmentActionAvailabilityV1 = state.busy ? { enabled: false, reason: 'busy' }
    : state.inventory?.code === 'ready' ? { enabled: true } : { enabled: false, reason: 'stale-context' };
  const feedback = <div role="status" className="text-[12px] text-secondary">{state.failure ? COPY.storageFailure[state.failure]
    : state.notice === 'erased' ? COPY.erased : state.notice === 'reference-deleted' ? COPY.referenceDeleted
      : state.notice === 'fresh' ? COPY.freshMeaning : state.outcome?.code === 'saved' ? COPY.savedResult
        : state.outcome?.code === 'deleted' ? COPY.deletedResult : state.outcome?.code === 'unchanged' ? COPY.unchanged : null}</div>;
  const records: ContextRecordPresentation[] = state.inventory?.code === 'ready' ? state.inventory.records.flatMap(record => {
    const dependency = state.dependencies[record.id];
    if (!dependency) return [];
    return [{ dependency, payload: record.payload, savedAtLabel: new Date(record.updatedAt).toLocaleString(),
      referenceLabel: record.payload.reference?.exampleId ?? null,
      previewUrl: record.payload.reference ? state.previewUrls[record.payload.reference.exampleId] ?? null : null,
      disposition: <p className="text-[12px] text-secondary">{COPY.disposition[record.disposition]}</p>, inspect: available,
      include: record.disposition === 'usable' || record.disposition === 'unresolved' ? available : { enabled: false, reason: 'stale-context' },
      remove: available, delete: available }];
  }) : [];
  const inspected = state.inventory?.code === 'ready' ? state.inventory.records.find(record => record.id === state.inspectedRecordId) : null;
  return <div className="space-y-3" data-testid="project-context-workspace-adapter">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!canCaptureDirection || state.busy || !available.enabled}
        onClick={() => { if (canCaptureDirection && !state.busy) { setTemperatureSelected(true); void controller.prepareDirection(); } }}>{COPY.saveDirectionOpen}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!available.enabled}
        onClick={() => setNote({ version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice', text: '', reference: null, status: 'unresolved' })}>{COPY.saveNote}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => { void controller.refresh(); }}>{COPY.refresh}</button>
    </div>
    {!canCaptureDirection && captureUnavailableReason && <p className="text-[12px] text-secondary">{captureUnavailableReason}</p>}
    {state.direction && <SaveDirectionPanel payload={state.direction} previewUrl={state.directionPreviewUrl} temperatureSelected={temperatureSelected}
      availability={available} pending={state.busy} feedback={feedback} onNameChange={controller.setDirectionName} onTemperatureSelected={setTemperatureSelected}
      onSave={payload => { void controller.saveDirection(payload); }} onCancel={controller.cancelDirection} />}
    {note && <SaveUnresolvedChoicePanel payload={note} availability={available} pending={state.busy} feedback={feedback}
      onTextChange={text => setNote({ ...note, text })} onSave={payload => { void controller.save(payload).then(saved => { if (saved) setNote(null); }); }} onCancel={() => setNote(null)} />}
    <AskContextPanel projectId={state.project?.id ?? null} records={records} includedManifest={state.includedManifest} consumedManifest={consumedManifest}
      currentness={available} operationStatus={!state.direction && !note ? feedback : undefined} sharing={sharing}
      onInspect={dependency => controller.inspect(dependency.id)} onSetIncluded={(dependency, included) => { void controller.setIncluded(dependency, included); }}
      onDelete={dependency => { void controller.delete(dependency); }} onStartFresh={controller.startFresh}
      onEditProjectBrief={() => setEditingBrief(true)} onReturnToConversation={onReturnToConversation}
      brief={state.project && <section className="space-y-2">
        {editingBrief ? <><AgentProjectBriefEditor project={state.project} consentCopy={COPY.local} />
          <button type="button" className={ASK_CONTROL_CLASS} onClick={() => { setEditingBrief(false); void controller.refresh(); }}>{COPY.closeBrief}</button></>
          : state.inventory?.code === 'ready' && state.inventory.brief && <>
            <p className="text-[12px] text-primary">{state.inventory.brief.objective}</p>
            <label className="flex min-h-11 items-center gap-2 text-[12px] text-primary"><input type="checkbox" disabled={!available.enabled}
              checked={state.includeBrief && state.includedManifest !== null} onChange={event => { void controller.setBriefIncluded(event.target.checked); }} />{COPY.includeBrief}</label>
          </>}
      </section>} />
    {inspected && <section aria-label={COPY.inspect} className="space-y-2 rounded border border-border p-3">
      <p className="text-[12px] text-primary">{inspected.payload.kind === 'direction' ? inspected.payload.name : COPY.kind[inspected.payload.kind]}</p>
      <p className="text-[12px] text-secondary">{COPY.disposition[inspected.disposition]}</p>
      <p className="text-[12px] text-secondary">{COPY.independentReference}</p>
      {inspected.payload.reference && <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { if (inspected.payload.reference) void controller.deleteReference(inspected.payload.reference.exampleId); }}>{COPY.deleteReference}</button>}
      <button type="button" className={ASK_CONTROL_CLASS} onClick={() => controller.inspect(null)}>{COPY.closeInspection}</button>
    </section>}
    <ReferenceTray reference={state.localReference} provenance={state.localReference ? { kind: 'local-image', referenceId: state.localReference.id, digest: state.localReference.sha256 } : null}
      previewUrl={state.localReferenceUrl} busy={state.busy} onSelect={file => { void controller.selectLocalReference(file); }} onRemove={controller.removeLocalReference} />
    {allowGlobalErase && <details className="rounded border border-border p-3"><summary className="focus-ring min-h-11 cursor-pointer text-[12px] text-primary">{COPY.eraseAllTitle}</summary>
      <p className="text-[12px] text-secondary">{COPY.eraseAllMeaning}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { void controller.eraseAllCompanionContext(); }}>{COPY.eraseAllAction}</button></details>}
  </div>;
}
