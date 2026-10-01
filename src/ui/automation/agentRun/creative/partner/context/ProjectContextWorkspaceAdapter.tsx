import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AgentProjectBriefEditor } from '@/ui/automation/agentRun/AgentProjectBriefEditor';
import { ReferenceTray } from '@/ui/automation/agentRun/creative/references/ReferenceTray';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectContextHandoffV1 } from '@/lib/shell/projectContextHandoff';
import { AskContextFreshAction, AskContextPanel } from './AskContextPanel';
import { SaveDirectionPanel } from './SaveDirectionPanel';
import { SavePreferencePanel } from './SavePreferencePanel';
import { SaveUnresolvedChoicePanel } from './SaveUnresolvedChoicePanel';
import { ProjectInstructionDiffPanel, type ProjectInstructionListV1, type ProjectInstructionStatusV1 } from './ProjectInstructionDiffPanel';
import type { ContextRecordPresentation } from './contextPresentationTypes';
import type { ContextRecoveryControlsV1, ProjectContextAdmissionV1, ProjectContextController, ProjectContextControllerOptions } from './projectContextController';
import { useProjectContextController } from './useProjectContextController';
import { CONTEXT_COPY as COPY, CONTEXT_FIELD_CLASS } from './contextCopy';

export interface ProjectContextWorkspaceAdapterProps {
  readonly controller: ProjectContextController;
  readonly showStartFresh?: boolean;
  readonly consumedManifest: ProjectContextManifestV1 | null;
  readonly consumedDependencies?: readonly ContextDependencyV1[];
  readonly canCaptureDirection: boolean;
  readonly captureUnavailableReason?: string;
  readonly sharing?: ReactNode;
  readonly onReturnToConversation: () => void;
  readonly allowGlobalErase?: boolean;
  /** Additive: offers this project's Forget action. Storage still owns what survives it. */
  readonly allowProjectForget?: boolean;
  /** Current live request action; no durable record or generalized preference is implied. */
  readonly onUseWrittenIntentionForEdit?: (text: string) => boolean;
  /** Inert, unsaved fields retained by the Ask host for this selected project only. */
  readonly localDraft?: ProjectContextLocalDraft;
  readonly onLocalDraftChange?: (draft: ProjectContextLocalDraft) => void;
}

export interface ProjectContextLocalDraft {
  readonly note: Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }> | null;
  readonly choice: Extract<ProjectContextPayloadV1, { kind: 'veto'; origin: 'written' }> | null;
  readonly choiceScope: 'assignment' | 'project';
  readonly renaming: Readonly<{ dependency: ContextDependencyV1; name: string }> | null;
  readonly instruction: Readonly<{ text: string; list: ProjectInstructionListV1 }> | null;
  /** The record that owns a restored rename or instruction draft. */
  readonly inspectedRecordId: string | null;
}

type InstructionForeground = Readonly<{
  controller: ProjectContextController;
  inspectedRecordId: string | null;
}>;
type InstructionRequest = Readonly<{
  draft: NonNullable<ProjectContextLocalDraft['instruction']>;
  foreground: InstructionForeground;
}>;
type InstructionForm = Readonly<{
  draft: ProjectContextLocalDraft['instruction'];
  status: ProjectInstructionStatusV1 | null;
  request: InstructionRequest | null;
}>;
type InstructionAction =
  | Readonly<{ type: 'reset'; draft: ProjectContextLocalDraft['instruction']; preserveStatus?: true }>
  | Readonly<{ type: 'claim'; request: InstructionRequest }>
  | Readonly<{ type: 'complete'; request: InstructionRequest; status: ProjectInstructionStatusV1 }>;

export type ProjectContextWorkspaceMountProps = Omit<ProjectContextWorkspaceAdapterProps, 'controller'>
  & Omit<ProjectContextControllerOptions, 'projectId' | 'captureDirection'> & {
    readonly admission: ProjectContextAdmissionV1;
    readonly recovery: ContextRecoveryControlsV1;
    readonly captureDirection?: (projectId: string) => ReturnType<NonNullable<ProjectContextControllerOptions['captureDirection']>>;
    /** Explicitly claimed by the Ask host; identity selection remains inert until reviewed inclusion. */
    readonly handoff?: ProjectContextHandoffV1 | null;
  };

/** Unsaved editor documents have no implicit project; choosing one is an explicit context action. */
export function ProjectContextWorkspaceMount(props: ProjectContextWorkspaceMountProps) {
  const projects = useLibraryStore(state => state.projects);
  const recoveryChannel = props.recovery;
  const recovery = useSyncExternalStore(recoveryChannel.subscribe, recoveryChannel.getView, recoveryChannel.getView);
  const upperOwnsFresh = recovery.retirement !== null || recovery.failure !== null || recovery.notice !== null;
  const renderedRetirement = recovery.retirement;
  const recoveryFailure = recovery.failure;
  const recoveryStatus = recovery.busy ? COPY.contextBusy : recoveryFailure === false ? COPY.storageFailure['fresh-unconfirmed']
    : recoveryFailure ? recoveryFailure.reason === 'busy' ? COPY.storageFailure['fresh-busy']
      : recoveryFailure.reason === 'publication-uncertain' ? COPY.storageFailure['fresh-publication-uncertain']
        : recoveryFailure.reason === 'stale-context' ? COPY.storageFailure['fresh-superseded'] : COPY.storageFailure['fresh-unconfirmed']
      : recovery.notice === 'fresh' ? COPY.freshConfirmed : null;
  const [projectId, setProjectId] = useState(props.handoff?.projectId ?? '');
  const [localDrafts, setLocalDrafts] = useState<Readonly<Record<string, ProjectContextLocalDraft>>>({});
  const retainLocalDraft = useCallback((selectedProjectId: string, draft: ProjectContextLocalDraft) => {
    setLocalDrafts(current => current[selectedProjectId] === draft ? current : { ...current, [selectedProjectId]: draft });
  }, []);
  const handoffProjectId = props.handoff?.projectId, handoffId = props.handoff?.id;
  useEffect(() => { if (handoffProjectId) setProjectId(handoffProjectId); }, [handoffProjectId, handoffId]);
  const selected = projects.find(project => project.id === projectId);
  return <div className="space-y-3">
    {upperOwnsFresh && <section className="space-y-2 rounded border border-border p-3">
      {renderedRetirement && <p className="text-[12px] text-secondary">{COPY.contextRetired}</p>}
      <AskContextFreshAction enabled={renderedRetirement !== null && !recovery.busy} guidance
        status={<p role="status" className="text-[12px] text-secondary">{recoveryStatus}</p>}
        onStartFresh={() => { if (renderedRetirement) void recoveryChannel.startFresh(renderedRetirement); }} />
    </section>}
    <label className="block space-y-1 text-[12px] text-primary">{COPY.projectSelection}
      <select className={CONTEXT_FIELD_CLASS} value={selected?.id ?? ''} onChange={event => setProjectId(event.target.value)}>
        <option value="">{COPY.chooseProject}</option>
        {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
      </select>
    </label>
    {selected ? <SelectedProjectContextWorkspace key={selected.id} {...props} showStartFresh={!upperOwnsFresh} projectId={selected.id}
      localDraft={localDrafts[selected.id]}
      onLocalDraftChange={draft => retainLocalDraft(selected.id, draft)} />
      : <><p className="text-[12px] text-secondary">{COPY.noProject}</p>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={props.onReturnToConversation}>{COPY.return}</button></>}
  </div>;
}

function SelectedProjectContextWorkspace({ projectId, assignmentId, installContext, invalidateContext, admission, recovery: _recovery, captureDirection, handoff, localDraft, onLocalDraftChange, ...presentation }:
  ProjectContextWorkspaceMountProps & { readonly projectId: string; readonly localDraft?: ProjectContextLocalDraft; readonly onLocalDraftChange: (draft: ProjectContextLocalDraft) => void }) {
  const { controller, snapshot } = useProjectContextController({ projectId, assignmentId, installContext, invalidateContext, admission,
    captureDirection: captureDirection ? () => captureDirection(projectId) : undefined });
  return <>
    {handoff?.projectId === projectId && <section className="space-y-2 rounded border border-border p-3">
      <p className="text-[12px] text-secondary">{handoff.mode === 'fresh' ? COPY.freshMeaning : COPY.reviewHandoff}</p>
      {handoff.mode === 'preview' && <button type="button" className={ASK_CONTROL_CLASS} disabled={snapshot.busy || snapshot.inventory?.code !== 'ready'}
        onClick={() => { void controller.includeReviewed(handoff); }}>{COPY.includeReviewed}</button>}
    </section>}
    <ProjectContextWorkspaceAdapter {...presentation} controller={controller} localDraft={localDraft} onLocalDraftChange={onLocalDraftChange} />
  </>;
}

/** Storage/controller actions are real; native capture and current consumption remain Canvas-owned. */
export function ProjectContextWorkspaceAdapter({ controller, consumedManifest, consumedDependencies, canCaptureDirection, captureUnavailableReason, sharing,
  onReturnToConversation, showStartFresh = true, allowGlobalErase = false, allowProjectForget = true, onUseWrittenIntentionForEdit, localDraft, onLocalDraftChange }: ProjectContextWorkspaceAdapterProps) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [editingBrief, setEditingBrief] = useState(false);
  const closeBrief = useCallback(() => {
    setEditingBrief(false);
    void controller.refresh();
  }, [controller]);
  const [temperatureSelected, setTemperatureSelected] = useState(true);
  const [note, setNote] = useState<Extract<ProjectContextPayloadV1, { kind: 'unresolved-choice' }> | null>(localDraft?.note ?? null);
  const [choice, setChoice] = useState<Extract<ProjectContextPayloadV1, { kind: 'veto'; origin: 'written' }> | null>(localDraft?.choice ?? null);
  const [choiceScope, setChoiceScope] = useState<'assignment' | 'project'>(localDraft?.choiceScope ?? 'assignment');
  const [renaming, setRenaming] = useState<Readonly<{ dependency: ContextDependencyV1; name: string }> | null>(localDraft?.renaming ?? null);
  const [choiceFailure, setChoiceFailure] = useState(false);
  const [confirmingForget, setConfirmingForget] = useState(false);
  const [dismissedInspectionId, setDismissedInspectionId] = useState<string | null>(null);
  const restoredInspectionId = localDraft?.inspectedRecordId ?? null;
  const inspectedRecordId = state.inspectedRecordId ?? (restoredInspectionId === dismissedInspectionId ? null : restoredInspectionId);
  const inspected = state.inventory?.code === 'ready' ? state.inventory.records.find(record => record.id === inspectedRecordId) : null;
  const presentInspectionId = inspected?.id ?? null;
  const inspectedResolvedChoice = inspected?.payload.kind === 'unresolved-choice'
    && inspected.payload.status === 'resolved'
    && inspected.disposition === 'unresolved';
  const instructionForegroundRef = useRef<InstructionForeground | null>(null);
  const instructionRequestRef = useRef<InstructionRequest | null>(null);
  const retireInstructionRequest = useCallback(() => { instructionRequestRef.current = null; }, []);
  const instructionRequestIsCurrent = (request: InstructionRequest) => instructionRequestRef.current === request
    && instructionForegroundRef.current === request.foreground;
  // Replayed completion data is checked against this render's scope and the committed owner.
  const [instructionForm, dispatchInstruction] = useReducer((current: InstructionForm, action: InstructionAction): InstructionForm => {
    if (action.type === 'reset') return { draft: action.draft, status: action.preserveStatus ? current.status : null, request: null };
    const request = action.request;
    if (request.foreground.controller !== controller || request.foreground.inspectedRecordId !== inspectedRecordId
      || request.foreground.inspectedRecordId !== presentInspectionId || !instructionRequestIsCurrent(request)
      || current.draft !== request.draft) return current;
    if (action.type === 'claim') return { ...current, request };
    if (current.request !== request) return current;
    return { draft: action.status === 'saved' ? null : current.draft, status: action.status, request: null };
  }, { draft: localDraft?.instruction ?? null, status: null, request: null });
  const { draft: instruction, status: instructionStatus } = instructionForm;
  const [savedIntentionFailure, setSavedIntentionFailure] = useState(false);
  const available: CreativeAssignmentActionAvailabilityV1 = state.busy ? { enabled: false, reason: 'busy' }
    : state.inventory?.code === 'ready' ? { enabled: true } : { enabled: false, reason: 'stale-context' };
  const startFreshAvailability: CreativeAssignmentActionAvailabilityV1 = state.busy
    ? { enabled: false, reason: 'busy' }
    : { enabled: true };
  const directionAvailability: CreativeAssignmentActionAvailabilityV1 =
    available.enabled && !controller.isDirectionCaptureCurrent()
      ? { enabled: false, reason: 'stale-attempt' }
      : available;
  const feedback = <div role="status" className="text-[12px] text-secondary">{state.failure ? COPY.storageFailure[state.failure]
    : state.notice === 'erased' ? COPY.erased : state.notice === 'reference-deleted' ? COPY.referenceDeleted
      : state.notice === 'forgotten' && state.forgotten ? COPY.forgotten(state.forgotten.records, state.forgotten.previews)
        : state.notice === 'instruction-saved' ? COPY.instructionSaved
          : state.notice === 'fresh' ? COPY.freshMeaning : state.outcome?.code === 'saved' ? COPY.savedResult
            // Deletion states exactly which bytes went and which were kept.
            : state.outcome?.code === 'deleted' ? COPY.deletedPreview[state.outcome.preview]
              : state.outcome?.code === 'unchanged' ? COPY.unchanged : null}</div>;
  const records: ContextRecordPresentation[] = state.inventory?.code === 'ready' ? state.inventory.records.flatMap(record => {
    const dependency = state.dependencies[record.id];
    if (!dependency) return [];
    const resolvedUnresolvedChoice = record.payload.kind === 'unresolved-choice'
      && record.payload.status === 'resolved'
      && record.disposition === 'unresolved';
    return [{ dependency, payload: record.payload, savedAtLabel: new Date(record.updatedAt).toLocaleString(),
      referenceLabel: record.payload.reference?.exampleId ?? null,
      previewUrl: record.payload.reference ? state.previewUrls[record.payload.reference.exampleId] ?? null : null,
      ownsPreview: record.ownsPreview === true,
      disposition: resolvedUnresolvedChoice ? null : <p className="text-[12px] text-secondary">{COPY.disposition[record.disposition]}</p>, inspect: available,
      include: record.disposition === 'usable' || record.disposition === 'unresolved' ? available : { enabled: false, reason: 'stale-context' },
      remove: available, delete: available }];
  }) : [];
  // Cleanup retires queued replies before passive missing-record cleanup. IDs
  // keep healthy inventory refreshes from replacing this form's owner.
  useLayoutEffect(() => {
    const foreground: InstructionForeground = { controller, inspectedRecordId };
    instructionForegroundRef.current = presentInspectionId === inspectedRecordId ? foreground : null;
    retireInstructionRequest();
    return () => {
      if (instructionForegroundRef.current === foreground) instructionForegroundRef.current = null;
      retireInstructionRequest();
    };
  }, [controller, inspectedRecordId, presentInspectionId, retireInstructionRequest]);
  const canUseChoice = onUseWrittenIntentionForEdit !== undefined;
  const formOpen = state.direction !== null || note !== null || choice !== null || renaming !== null;
  const localDraftChangeRef = useRef(onLocalDraftChange);
  localDraftChangeRef.current = onLocalDraftChange;
  useEffect(() => {
    if (inspected && state.inspectedRecordId !== inspectedRecordId) controller.inspect(inspectedRecordId);
  }, [controller, inspected, inspectedRecordId, state.inspectedRecordId]);
  useEffect(() => {
    // A rename or instruction draft belongs to the inspected record. Once a settled inventory no
    // longer contains that record, retaining either draft hides the form while continuing to block
    // new actions. Independent note and preference drafts are deliberately outside this cleanup.
    if (state.inventory?.code !== 'ready' || inspectedRecordId === null || inspected) return;
    retireInstructionRequest();
    setDismissedInspectionId(inspectedRecordId);
    setRenaming(null); dispatchInstruction({ type: 'reset', draft: null }); setSavedIntentionFailure(false);
    if (state.inspectedRecordId === inspectedRecordId) controller.inspect(null);
  }, [controller, inspected, inspectedRecordId, state.inspectedRecordId, state.inventory, retireInstructionRequest]);
  useEffect(() => { localDraftChangeRef.current?.({ note, choice, choiceScope, renaming, instruction, inspectedRecordId }); }, [choice, choiceScope, instruction, inspectedRecordId, note, renaming]);
  return <div className="space-y-3" data-testid="project-context-workspace-adapter">
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!canCaptureDirection || state.busy || !available.enabled || formOpen}
        onClick={() => { if (canCaptureDirection && !state.busy) { setTemperatureSelected(true); void controller.prepareDirection(); } }}>{COPY.saveDirectionOpen}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!available.enabled || formOpen}
        onClick={() => setNote({ version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice', text: '', reference: null, status: 'unresolved' })}>{COPY.saveNote}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!available.enabled || formOpen}
        onClick={() => { setChoiceScope('assignment'); setChoiceFailure(false); setChoice({ version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: '', reference: null }); }}>{COPY.writeVeto}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => { void controller.refresh(); }}>{COPY.refresh}</button>
    </div>
    {!canCaptureDirection && captureUnavailableReason && <p className="text-[12px] text-secondary">{captureUnavailableReason}</p>}
    {state.direction && <SaveDirectionPanel payload={state.direction} previewUrl={state.directionPreviewUrl} temperatureSelected={temperatureSelected}
      availability={directionAvailability} pending={state.busy} feedback={feedback} onNameChange={controller.setDirectionName} onTemperatureSelected={setTemperatureSelected}
      onSave={payload => { void controller.saveDirection(payload); }} onCancel={controller.cancelDirection} />}
    {note && <SaveUnresolvedChoicePanel payload={note} availability={available} pending={state.busy} feedback={feedback}
      onTextChange={text => setNote({ ...note, text })} onSave={payload => { void controller.save(payload).then(saved => { if (saved) setNote(null); }); }} onCancel={() => setNote(null)} />}
    {choice && <SavePreferencePanel payload={choice} scope={choiceScope} onScopeChange={scope => { setChoiceFailure(false); setChoiceScope(scope); }}
      availability={canUseChoice ? available : { enabled: false, reason: 'unsupported' }} projectAvailability={available}
      pending={state.busy} feedback={<>{feedback}{!canUseChoice && <p className="text-[12px] text-secondary">{COPY.thisEditUnavailable}</p>}
        {choiceFailure && <p role="status" className="text-[12px] text-secondary">{COPY.stale}</p>}</>}
      onWrittenTextChange={text => { setChoiceFailure(false); setChoice({ ...choice, text }); }}
      onUseForEdit={() => { if (onUseWrittenIntentionForEdit?.(choice.text) === true) setChoice(null); else setChoiceFailure(true); }}
      onSaveProject={payload => { void controller.save(payload).then(saved => { if (saved) setChoice(null); }); }} onCancel={() => setChoice(null)} />}
    <AskContextPanel projectId={state.project?.id ?? null} records={records} includedManifest={state.includedManifest} consumedManifest={consumedManifest}
      consumedDependencies={consumedDependencies}
      forgotten={state.inventory?.code === 'ready' && Boolean(state.inventory.fence)}
      currentness={available} startFreshAvailability={startFreshAvailability}
      showStartFresh={showStartFresh}
      needsContextReset={state.needsContextReset}
      startFreshProjectId={state.needsContextReset ? controller.getProjectId() : null}
      operationStatus={!state.direction && !note && !choice ? feedback : undefined} sharing={sharing}
      onInspect={dependency => { retireInstructionRequest(); setDismissedInspectionId(null); setRenaming(null); controller.inspect(dependency.id); }} onSetIncluded={(dependency, included) => { void controller.setIncluded(dependency, included); }}
      onDelete={dependency => { void controller.delete(dependency); }} onStartFresh={controller.startFresh}
      onStartFreshWithoutContext={state.needsContextReset ? () => { void controller.startFresh(); } : undefined}
      onEditProjectBrief={() => setEditingBrief(true)} onReturnToConversation={onReturnToConversation}
      brief={state.project && <section className="space-y-2">
        {editingBrief ? <AgentProjectBriefEditor project={state.project} consentCopy={COPY.local}
          close={{ onClose: closeBrief, label: COPY.closeBrief, className: ASK_CONTROL_CLASS }} />
          : state.inventory?.code === 'ready' && state.inventory.brief && <>
            <p className="text-[12px] text-primary">{state.inventory.brief.objective}</p>
            <label className="flex min-h-11 items-center gap-2 text-[12px] text-primary"><input type="checkbox" disabled={!available.enabled}
              checked={state.includeBrief && state.includedManifest !== null} onChange={event => { void controller.setBriefIncluded(event.target.checked); }} />{COPY.includeBrief}</label>
          </>}
      </section>} />
    {inspected && <section aria-label={COPY.inspect} className="space-y-2 rounded border border-border p-3">
      <p className="text-[12px] text-primary">{inspected.payload.kind === 'direction' ? inspected.payload.name : COPY.kind[inspected.payload.kind]}</p>
      <p className="text-[12px] text-secondary">{inspectedResolvedChoice ? COPY.resolved : COPY.disposition[inspected.disposition]}</p>
      {inspected.payload.reference && inspected.disposition !== 'missing-reference' && <p className="text-[12px] text-secondary">
        {inspected.payload.kind === 'direction' && inspected.ownsPreview === true
          ? COPY.deleteOwnedDirectionMeaning
          : COPY.independentReference}
      </p>}
      {inspected.payload.kind === 'direction' && <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || formOpen}
        onClick={() => { const dependency = state.dependencies[inspected.id]; if (dependency && inspected.payload.kind === 'direction') setRenaming({ dependency, name: inspected.payload.name }); }}>{COPY.renameDirection}</button>}
      {renaming && <form className="space-y-2" aria-label={COPY.renameDirection} onSubmit={event => { event.preventDefault();
        if (!state.busy && renaming.name.trim().length > 0 && renaming.name.length <= 80) void controller.renameDirection(renaming.dependency, renaming.name).then(saved => { if (saved) setRenaming(null); }); }}>
        <label className="block text-[12px] text-primary">{COPY.directionName}<input className={CONTEXT_FIELD_CLASS} value={renaming.name} readOnly={state.busy}
          onChange={event => { if (!state.busy) setRenaming({ ...renaming, name: event.target.value }); }} /></label>
        <button type="submit" className={ASK_CONTROL_CLASS} disabled={state.busy || !renaming.name.trim() || renaming.name.length > 80}>{COPY.save}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => setRenaming(null)}>{COPY.cancel}</button>
      </form>}
      {'text' in inspected.payload && onUseWrittenIntentionForEdit && <button type="button" className={ASK_CONTROL_CLASS}
        disabled={state.busy || formOpen}
        onClick={() => { const text = 'text' in inspected.payload ? inspected.payload.text : '';
          setSavedIntentionFailure(onUseWrittenIntentionForEdit(text) !== true); }}>{COPY.useForThisEdit}</button>}
      {inspected.payload.kind === 'unresolved-choice' && inspected.payload.status === 'unresolved' && <button type="button" className={ASK_CONTROL_CLASS}
        disabled={state.busy || formOpen} onClick={() => { const dependency = state.dependencies[inspected.id];
          if (dependency) void controller.resolveUnresolvedChoice(dependency); }}>{COPY.markResolved}</button>}
      {'text' in inspected.payload && <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || formOpen}
        onClick={() => { retireInstructionRequest();
          dispatchInstruction({ type: 'reset', draft: { text: 'text' in inspected.payload ? inspected.payload.text : '',
            list: inspected.payload.kind === 'veto' ? 'avoid' : 'keep' } }); }}>{COPY.useAsInstruction}</button>}
      {savedIntentionFailure && <p role="status" className="text-[12px] text-secondary">{COPY.thisEditUnavailable}</p>}
      {instruction && <ProjectInstructionDiffPanel text={instruction.text} list={instruction.list}
        brief={state.inventory?.code === 'ready' ? state.inventory.brief : null} pending={state.busy} status={instructionStatus}
        onListChange={list => { retireInstructionRequest(); dispatchInstruction({ type: 'reset', draft: { ...instruction, list } }); }}
        onSave={() => {
          const foreground = instructionForegroundRef.current;
          if (!foreground || foreground.controller !== controller || foreground.inspectedRecordId !== inspectedRecordId) return;
          const request: InstructionRequest = { draft: instruction, foreground };
          instructionRequestRef.current = request;
          dispatchInstruction({ type: 'claim', request });
          void foreground.controller.saveProjectInstruction(request.draft.list, request.draft.text).then(result => {
            if (!instructionRequestIsCurrent(request)) return;
            dispatchInstruction({ type: 'complete', request, status: result });
          });
        }}
        onCancel={() => { retireInstructionRequest(); dispatchInstruction({ type: 'reset', draft: null }); }} />}
      {inspected.payload.reference && <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { if (inspected.payload.reference) void controller.deleteReference(inspected.payload.reference.exampleId); }}>{COPY.deleteReference}</button>}
      <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { retireInstructionRequest(); setDismissedInspectionId(inspectedRecordId); setRenaming(null);
          dispatchInstruction({ type: 'reset', draft: null, preserveStatus: true }); setSavedIntentionFailure(false); controller.inspect(null); }}>{COPY.closeInspection}</button>
    </section>}
    <ReferenceTray reference={state.localReference} provenance={state.localReference ? { kind: 'local-image', referenceId: state.localReference.id, digest: state.localReference.sha256 } : null}
      previewUrl={state.localReferenceUrl} busy={state.busy} onSelect={file => { void controller.selectLocalReference(file); }} onRemove={controller.removeLocalReference} />
    {state.localReference && <p className="text-[12px] text-secondary">{COPY.referenceWithheld}</p>}
    {allowProjectForget && <details className="rounded border border-border p-3"><summary className="focus-ring min-h-11 cursor-pointer text-[12px] text-primary">{COPY.forgetTitle}</summary>
      <p className="text-[12px] text-secondary">{COPY.forgetMeaning}</p>
      <p className="text-[12px] text-secondary">{COPY.forgetOnlyProject}</p>
      {confirmingForget ? <><p className="text-[12px] text-secondary">{COPY.forgetConfirmMeaning}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || !available.enabled}
            onClick={() => { setConfirmingForget(false); void controller.forgetProjectContext(); }}>{COPY.forgetConfirm}</button>
          <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => setConfirmingForget(false)}>{COPY.forgetCancel}</button>
        </div></>
        : <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || !available.enabled}
          onClick={() => setConfirmingForget(true)}>{COPY.forgetAction}</button>}
    </details>}
    {allowGlobalErase && <details className="rounded border border-border p-3"><summary className="focus-ring min-h-11 cursor-pointer text-[12px] text-primary">{COPY.eraseAllTitle}</summary>
      <p className="text-[12px] text-secondary">{COPY.eraseAllMeaning}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { void controller.eraseAllCompanionContext(); }}>{COPY.eraseAllAction}</button></details>}
  </div>;
}
