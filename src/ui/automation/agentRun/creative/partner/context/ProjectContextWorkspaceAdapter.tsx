import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { BUTTON_DANGER_GHOST } from '@/ui/primitives/buttonStyles';
import { Checkbox } from '@/ui/primitives/Checkbox';
import { Select } from '@/ui/primitives/Select';
import type { ContextDependencyV1, ProjectContextManifestV1, ProjectContextPayloadV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentActionAvailabilityV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AgentProjectBriefEditor } from '@/ui/automation/agentRun/AgentProjectBriefEditor';
import { ReferenceTray } from '@/ui/automation/agentRun/creative/references/ReferenceTray';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import type { AskRequestDraftRefusal, AskRequestDraftResult } from '@/ui/automation/agentRun/creative/partner/askPresentationTypes';
import { useLibraryStore } from '@/state/libraryStore';
import type { ProjectContextHandoffV1 } from '@/lib/shell/projectContextHandoff';
import { AskContextFreshAction, AskContextPanel } from './AskContextPanel';
import { SaveDirectionPanel } from './SaveDirectionPanel';
import { SavePreferencePanel } from './SavePreferencePanel';
import { SaveUnresolvedChoicePanel } from './SaveUnresolvedChoicePanel';
import { ProjectInstructionDiffPanel, type ProjectInstructionListV1, type ProjectInstructionStatusV1 } from './ProjectInstructionDiffPanel';
import { ProjectContextHandoffReview } from './ProjectContextHandoffReview';
import { contextConsumptionIsCurrent, contextDependenciesContain, type ContextRecordCardProps, type ContextRecordPresentation } from './contextPresentationTypes';
import type { ContextRecoveryControlsV1, ProjectContextAdmissionV1, ProjectContextController, ProjectContextControllerOptions, ProjectContextSubmittedDraftReceiptV1, ProjectContextSubmittedRenameReceiptV1 } from './projectContextController';
import { useProjectContextController } from './useProjectContextController';
import { CONTEXT_COPY as COPY } from './contextCopy';
import { CONTEXT_SELECTION_COPY } from './contextSelectionCopy';
import { useProjectContextSelectionReview } from './useProjectContextSelectionReview';
import { SavedContextDraftAction } from './SavedContextDraftAction';
import { useOpenQuestionsProjectChooser, useProjectOpenQuestions } from './useProjectOpenQuestions';
import type { AskOpenQuestion, ObserveAskOpenQuestions } from '@/ui/automation/agentRun/creative/partner/activity/openQuestionTypes';
import { useSavedContextWordsReview } from './useSavedContextWordsReview';
import { SavedContextWordsReview } from './SavedContextWordsReview';
import { SAVED_CONTEXT_WORDS_COPY } from './savedContextWordsCopy';
import { exactTimeText } from '@/lib/shell/timeFormat';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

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
  /** Copies only inspected written words; submission and context inclusion stay separate. */
  readonly onUseWrittenIntentionAsDraft?: (text: string, owner: HTMLButtonElement) => AskRequestDraftResult;
  readonly requestDraftDisabledReason?: AskRequestDraftRefusal | null;
  /** Inert, unsaved fields retained by the Ask host for this selected project only. */
  readonly localDraft?: ProjectContextLocalDraft;
  readonly onLocalDraftChange?: (draft: ProjectContextLocalDraft) => void;
  readonly onOpenQuestions?: ObserveAskOpenQuestions;
  /** The host retires this detached review when Context leaves the foreground. */
  readonly savedWordsReviewActive?: boolean;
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

type NoteDraft = NonNullable<ProjectContextLocalDraft['note']>;
type ChoiceDraft = NonNullable<ProjectContextLocalDraft['choice']>;
type RenameDraft = NonNullable<ProjectContextLocalDraft['renaming']>;
type ChoiceScope = ProjectContextLocalDraft['choiceScope'];
type DraftGeneration = Readonly<{ kind: 'context-draft-generation' }>;
type DraftLifetime = Readonly<{ controller: ProjectContextController }>;
type DeleteFocusRequest = {
  readonly controller: ProjectContextController;
  readonly projectId: string;
  readonly lifetime: DraftLifetime;
  readonly root: HTMLDivElement;
  readonly document: Document;
  readonly trigger: HTMLButtonElement;
  readonly recordId: string;
  readonly recordKind: ContextDependencyV1['kind'];
  ready: boolean;
};

function contextDeleteFocusIsVisible(element: HTMLElement, document: Document): boolean {
  const window = document.defaultView;
  if (!window || element.ownerDocument !== document || !element.isConnected || document.hidden || !document.hasFocus()
    || element.closest('[hidden], [inert], [aria-hidden="true"]') || element.getClientRects().length === 0) return false;
  const visibility = window.getComputedStyle(element).visibility;
  return visibility !== 'hidden' && visibility !== 'collapse';
}

type RenameForeground = Readonly<{ controller: ProjectContextController; inspectedRecordId: string }>;
type DraftRequestOwner = Readonly<{
  projectId: string;
  assignmentId: string | null;
  controller: ProjectContextController;
  generation: DraftGeneration;
  lifetime: DraftLifetime | null;
}>;
type NoteRequest = DraftRequestOwner & Readonly<{ field: 'note'; payload: NoteDraft; scope: 'project' }>;
type ChoiceRequest = DraftRequestOwner & Readonly<{ field: 'choice'; payload: ChoiceDraft; scope: ChoiceScope }>;
type SubmittedDraftRequest = NoteRequest | ChoiceRequest;
type RenameRequest = DraftRequestOwner & Readonly<{
  field: 'renaming';
  payload: RenameDraft;
  name: string;
  dependency: ContextDependencyV1;
  recordId: string;
  recordAssignmentId: string | null;
  foreground: RenameForeground | null;
}>;
type DraftRequest = SubmittedDraftRequest | RenameRequest;
type FieldState<Payload, Request> = Readonly<{
  payload: Payload | null;
  generation: DraftGeneration;
  request: Request | null;
}>;
type DraftFields = Readonly<{
  note: FieldState<NoteDraft, NoteRequest>;
  choice: FieldState<ChoiceDraft, ChoiceRequest> & Readonly<{ scope: ChoiceScope }>;
  renaming: FieldState<RenameDraft, RenameRequest>;
}>;
type OtherDraftFields = Pick<ProjectContextLocalDraft, 'instruction' | 'inspectedRecordId'>;
type RetainedProjectDraft = DraftFields & Readonly<{ other: OtherDraftFields }>;
type DraftFieldAction =
  | Readonly<{ type: 'replace-field'; projectId: string; field: 'note'; payload: NoteDraft | null; generation: DraftGeneration }>
  | Readonly<{ type: 'replace-field'; projectId: string; field: 'choice'; payload: ChoiceDraft | null; scope: ChoiceScope; generation: DraftGeneration }>
  | Readonly<{ type: 'replace-field'; projectId: string; field: 'renaming'; payload: RenameDraft | null; generation: DraftGeneration }>
  | Readonly<{ type: 'claim'; request: DraftRequest }>
  | Readonly<{ type: 'complete'; request: DraftRequest; receipt: ProjectContextSubmittedDraftReceiptV1 | ProjectContextSubmittedRenameReceiptV1 | null }>;
type RetainedDraftAction = DraftFieldAction | Readonly<{ type: 'mirror-other'; projectId: string; other: OtherDraftFields }>;
type RetainedDraftMap = Readonly<Record<string, RetainedProjectDraft>>;
type DraftConnection = Readonly<{
  projectId: string;
  fields: DraftFields;
  dispatch: (action: RetainedDraftAction) => void;
}>;

const INITIAL_DRAFT_GENERATION: DraftGeneration = Object.freeze({ kind: 'context-draft-generation' });
const EMPTY_OTHER_DRAFT: OtherDraftFields = Object.freeze({ instruction: null, inspectedRecordId: null });
const EMPTY_RETAINED_DRAFT: RetainedProjectDraft = Object.freeze({
  note: Object.freeze({ payload: null, generation: INITIAL_DRAFT_GENERATION, request: null }),
  choice: Object.freeze({ payload: null, generation: INITIAL_DRAFT_GENERATION, request: null, scope: 'assignment' }),
  renaming: Object.freeze({ payload: null, generation: INITIAL_DRAFT_GENERATION, request: null }),
  other: EMPTY_OTHER_DRAFT,
});
const freshDraftGeneration = (): DraftGeneration => Object.freeze({ kind: 'context-draft-generation' });
const initialDraftFields = (draft: ProjectContextLocalDraft | undefined): DraftFields => ({
  note: { payload: draft?.note ?? null, generation: INITIAL_DRAFT_GENERATION, request: null },
  choice: { payload: draft?.choice ?? null, generation: INITIAL_DRAFT_GENERATION, request: null, scope: draft?.choiceScope ?? 'assignment' },
  renaming: { payload: draft?.renaming ?? null, generation: INITIAL_DRAFT_GENERATION, request: null },
});

/** Exact completion data consumes only the latest field gesture; identity allocation stays in handlers. */
function reduceDraftFields(current: DraftFields, action: DraftFieldAction): DraftFields {
  if (action.type === 'replace-field') {
    if (action.field === 'note') return { ...current, note: { payload: action.payload, generation: action.generation, request: null } };
    if (action.field === 'choice') return { ...current, choice: { payload: action.payload, scope: action.scope, generation: action.generation, request: null } };
    return { ...current, renaming: { payload: action.payload, generation: action.generation, request: null } };
  }
  const request = action.request;
  if (request.field === 'renaming') {
    const field = current.renaming;
    if (field.generation !== request.generation || field.payload === null || field.payload !== request.payload || field.payload.name !== request.name
      || field.payload.dependency !== request.dependency || request.dependency.id !== request.recordId
      || (action.type === 'claim' ? field.request !== null : field.request !== request)) return current;
    const confirmed = action.type === 'complete' && action.receipt !== null && 'recordAssignmentId' in action.receipt
      && action.receipt.projectId === request.projectId && action.receipt.id === request.recordId
      && action.receipt.recordAssignmentId === request.recordAssignmentId;
    return { ...current, renaming: { ...field, payload: confirmed ? null : field.payload, request: action.type === 'claim' ? request : null } };
  }
  const confirmed = action.type === 'complete' && action.receipt !== null
    && 'assignmentId' in action.receipt && action.receipt.projectId === request.projectId && action.receipt.assignmentId === request.assignmentId;
  if (request.field === 'note') {
    const field = current.note;
    if (field.generation !== request.generation || field.payload !== request.payload || request.scope !== request.payload.scope
      || (action.type === 'claim' ? field.request !== null : field.request !== request)) return current;
    return { ...current, note: { ...field, payload: confirmed ? null : field.payload, request: action.type === 'claim' ? request : null } };
  }
  const field = current.choice;
  if (field.generation !== request.generation || field.payload !== request.payload || field.scope !== request.scope
    || (action.type === 'claim' ? field.request !== null : field.request !== request)) return current;
  return { ...current, choice: { ...field, payload: confirmed ? null : field.payload, request: action.type === 'claim' ? request : null } };
}

function retainedDraftReducer(current: RetainedDraftMap, action: RetainedDraftAction): RetainedDraftMap {
  const projectId = action.type === 'claim' || action.type === 'complete' ? action.request.projectId : action.projectId;
  const draft = current[projectId] ?? EMPTY_RETAINED_DRAFT;
  if (action.type === 'mirror-other') {
    if (draft.other.instruction === action.other.instruction
      && draft.other.inspectedRecordId === action.other.inspectedRecordId) return current;
    return { ...current, [projectId]: { ...draft, other: action.other } };
  }
  const fields = reduceDraftFields(draft, action);
  return fields === draft ? current : { ...current, [projectId]: { ...draft, ...fields } };
}

function localDraftFromRetained(draft: RetainedProjectDraft): ProjectContextLocalDraft {
  return { note: draft.note.payload, choice: draft.choice.payload, choiceScope: draft.choice.scope, renaming: draft.renaming.payload, ...draft.other };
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

/** A placeholder value no stored project id can equal, so a real project id is never masked. */
const chooseProjectValue = (ids: readonly string[]) => {
  let value = '__choose__';
  while (ids.includes(value)) value += '_';
  return value;
};

const RENAME_FIELD_CLASS = TEXT_FIELD_CLASS.panel;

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
  const [localDrafts, dispatchDrafts] = useReducer(retainedDraftReducer, {});
  const handoffProjectId = props.handoff?.projectId, handoffId = props.handoff?.id;
  useEffect(() => { if (handoffProjectId) setProjectId(handoffProjectId); }, [handoffProjectId, handoffId]);
  const selected = projects.find(project => project.id === projectId);
  const retainedDraft = selected ? localDrafts[selected.id] ?? EMPTY_RETAINED_DRAFT : EMPTY_RETAINED_DRAFT;
  const projectChooserRef = useRef<HTMLButtonElement | null>(null);
  useOpenQuestionsProjectChooser(props.onOpenQuestions, selected === undefined, projectChooserRef);
  const chooseValue = chooseProjectValue(projects.map(project => project.id));
  return <div className="space-y-3">
    {upperOwnsFresh && <section className="space-y-2 rounded bg-panel-raised p-3">
      {renderedRetirement && <p className="text-[12px] text-secondary">{COPY.contextRetired}</p>}
      <AskContextFreshAction enabled={renderedRetirement !== null && !recovery.busy} guidance
        status={<p role="status" className="text-[12px] text-secondary">{recoveryStatus}</p>}
        onStartFresh={() => { if (renderedRetirement) void recoveryChannel.startFresh(renderedRetirement); }} />
    </section>}
    <div className="space-y-1 text-[12px] text-primary">
      <span>{COPY.projectSelection}</span>
      <Select
        className="w-full [@media(pointer:coarse)]:min-h-11"
        label={COPY.projectSelection}
        onChange={value => setProjectId(value === chooseValue ? '' : value)}
        options={[
          { value: chooseValue, label: COPY.chooseProject },
          ...projects.map(project => ({ value: project.id, label: project.name })),
        ]}
        triggerRef={projectChooserRef}
        value={selected?.id ?? chooseValue}
      />
    </div>
    {selected ? <SelectedProjectContextWorkspace key={selected.id} {...props} showStartFresh={!upperOwnsFresh} projectId={selected.id}
      savedWordsOperationPending={recovery.busy}
      localDraft={localDraftFromRetained(retainedDraft)}
      draftConnection={{ projectId: selected.id, fields: retainedDraft, dispatch: dispatchDrafts }} />
      : <><p className="p-6 text-center text-[12px] text-secondary">{COPY.noProject}</p>
        <button type="button" className={ASK_CONTROL_CLASS} onClick={props.onReturnToConversation}>{COPY.return}</button></>}
  </div>;
}

function SelectedProjectContextWorkspace({ projectId, assignmentId, installContext, invalidateContext, admission, recovery, captureDirection, handoff, localDraft, draftConnection,
  savedWordsOperationPending, ...presentation }:
  ProjectContextWorkspaceMountProps & { readonly projectId: string; readonly draftConnection: DraftConnection; readonly savedWordsOperationPending: boolean }) {
  const { controller } = useProjectContextController({ projectId, assignmentId, installContext, invalidateContext, admission,
    captureDirection: captureDirection ? () => captureDirection(projectId) : undefined });
  return <ProjectContextWorkspaceAdapterView {...presentation} controller={controller} localDraft={localDraft} draftConnection={draftConnection}
    selectionOwner={admission}
    savedWordsOperationBusy={() => recovery.getView().busy}
    savedWordsOperationPending={savedWordsOperationPending}
    handoffReview={handoff?.projectId === projectId ? <ProjectContextHandoffReview key={handoff.id} controller={controller} handoff={handoff}
      consumedManifest={presentation.consumedManifest} consumedDependencies={presentation.consumedDependencies} /> : undefined} />;
}

/** Storage/controller actions are real; native capture and current consumption remain Canvas-owned. */
export function ProjectContextWorkspaceAdapter(props: ProjectContextWorkspaceAdapterProps) {
  return <ProjectContextWorkspaceAdapterView {...props} />;
}

function ProjectContextWorkspaceAdapterView({ controller, consumedManifest, consumedDependencies, canCaptureDirection, captureUnavailableReason, sharing,
  onReturnToConversation, showStartFresh = true, allowGlobalErase = false, allowProjectForget = true, onUseWrittenIntentionForEdit,
  onUseWrittenIntentionAsDraft, requestDraftDisabledReason = null, localDraft, onLocalDraftChange, draftConnection, handoffReview, selectionOwner, onOpenQuestions,
  savedWordsReviewActive = true, savedWordsOperationBusy, savedWordsOperationPending = false }:
  ProjectContextWorkspaceAdapterProps & { readonly draftConnection?: DraftConnection; readonly handoffReview?: ReactNode; readonly selectionOwner?: object;
    readonly savedWordsOperationBusy?: () => boolean; readonly savedWordsOperationPending?: boolean }) {
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [editingBrief, setEditingBrief] = useState(false);
  const closeBrief = useCallback(() => {
    setEditingBrief(false);
    void controller.refresh();
  }, [controller]);
  const [temperatureSelected, setTemperatureSelected] = useState(true);
  const [dismissedInspectionId, setDismissedInspectionId] = useState<string | null>(null);
  const restoredInspectionId = localDraft?.inspectedRecordId ?? null;
  const inspectedRecordId = state.inspectedRecordId ?? (restoredInspectionId === dismissedInspectionId ? null : restoredInspectionId);
  const inspected = state.inventory?.code === 'ready' ? state.inventory.records.find(record => record.id === inspectedRecordId) : null;
  const presentInspectionId = inspected?.id ?? null;
  const inspectedResolvedChoice = inspected?.payload.kind === 'unresolved-choice'
    && inspected.payload.status === 'resolved'
    && inspected.disposition === 'unresolved';
  const retainedProjectId = draftConnection?.projectId, retainedDispatch = draftConnection?.dispatch;
  const draftLifetimeRef = useRef<DraftLifetime | null>(null);
  const contextRootRef = useRef<HTMLDivElement | null>(null);
  const refreshContextRef = useRef<HTMLButtonElement | null>(null);
  const deleteFocusRequestRef = useRef<DeleteFocusRequest | null>(null);
  const [, setDeleteFocusCompletionTick] = useState(0);
  const projectId = controller.getProjectId();
  const deleteRecord: ContextRecordCardProps['onDelete'] = (dependency, activation) => {
    deleteFocusRequestRef.current = null;
    const root = contextRootRef.current, lifetime = draftLifetimeRef.current;
    const document = root?.ownerDocument;
    const trigger = activation?.trigger;
    const request: DeleteFocusRequest | null = activation?.detail === 0 && root && document && trigger && lifetime
      && lifetime.controller === controller && contextDeleteFocusIsVisible(root, document)
      && trigger.ownerDocument === document && root.contains(trigger) && !trigger.disabled
      && document.activeElement === trigger
      ? { controller, projectId, lifetime, root, document, trigger, recordId: dependency.id, recordKind: dependency.kind, ready: false }
      : null;
    deleteFocusRequestRef.current = request;
    const complete = (accepted: boolean) => {
      if (!request || deleteFocusRequestRef.current !== request) return;
      if (accepted !== true) { deleteFocusRequestRef.current = null; return; }
      request.ready = true;
      setDeleteFocusCompletionTick(tick => tick + 1);
    };
    try { void controller.delete(dependency).then(complete, () => complete(false)); }
    catch { complete(false); }
  };
  const renameForegroundRef = useRef<RenameForeground | null>(null);
  const draftRequestsRef = useRef<{ note: NoteRequest | null; choice: ChoiceRequest | null; renaming: RenameRequest | null }>({ note: null, choice: null, renaming: null });
  const retireDraftRequests = useCallback(() => {
    draftRequestsRef.current.note = null; draftRequestsRef.current.choice = null; draftRequestsRef.current.renaming = null;
  }, []);
  // Reducer dispatch rechecks the incoming controller when React replays completion data.
  const [standaloneFields, dispatchStandaloneDraft] = useReducer((current: DraftFields, action: DraftFieldAction): DraftFields => {
    if (action.type !== 'replace-field') {
      const request = action.request;
      if (request.controller !== controller || request.projectId !== controller.getProjectId() || request.assignmentId !== controller.getAssignmentId()
        || request.lifetime === null || draftLifetimeRef.current !== request.lifetime || draftRequestsRef.current[request.field] !== request) return current;
      if (request.field === 'renaming' && (request.foreground === null || renameForegroundRef.current !== request.foreground
        || request.foreground.inspectedRecordId !== inspectedRecordId || request.recordId !== presentInspectionId)) return current;
    }
    return reduceDraftFields(current, action);
  }, localDraft, initialDraftFields);
  const draftFields = draftConnection?.fields ?? standaloneFields;
  const note = draftFields.note.payload, choice = draftFields.choice.payload, choiceScope = draftFields.choice.scope, renaming = draftFields.renaming.payload;
  const dispatchDraftField = (action: DraftFieldAction) => {
    if (draftConnection) draftConnection.dispatch(action);
    else dispatchStandaloneDraft(action);
  };
  const replaceNote = (payload: NoteDraft | null) => {
    draftRequestsRef.current.note = null;
    dispatchDraftField({ type: 'replace-field', projectId: draftConnection?.projectId ?? controller.getProjectId(),
      field: 'note', payload, generation: freshDraftGeneration() });
  };
  const replaceChoice = (payload: ChoiceDraft | null, scope: ChoiceScope) => {
    draftRequestsRef.current.choice = null;
    dispatchDraftField({ type: 'replace-field', projectId: draftConnection?.projectId ?? controller.getProjectId(),
      field: 'choice', payload, scope, generation: freshDraftGeneration() });
  };
  const replaceRenaming = useCallback((payload: RenameDraft | null) => {
    draftRequestsRef.current.renaming = null;
    const action: DraftFieldAction = { type: 'replace-field', projectId: retainedProjectId ?? controller.getProjectId(),
      field: 'renaming', payload, generation: freshDraftGeneration() };
    if (retainedDispatch) retainedDispatch(action);
    else dispatchStandaloneDraft(action);
  }, [controller, dispatchStandaloneDraft, retainedDispatch, retainedProjectId]);
  const beginSubmittedSave = (request: SubmittedDraftRequest) => {
    if (request.field === 'note') {
      if (!draftConnection) draftRequestsRef.current.note = request;
      dispatchDraftField({ type: 'replace-field', projectId: request.projectId, field: 'note', payload: request.payload, generation: request.generation });
    } else {
      if (!draftConnection) draftRequestsRef.current.choice = request;
      dispatchDraftField({ type: 'replace-field', projectId: request.projectId, field: 'choice', payload: request.payload,
        scope: request.scope, generation: request.generation });
    }
    dispatchDraftField({ type: 'claim', request });
    const complete = (receipt: ProjectContextSubmittedDraftReceiptV1 | null) => dispatchDraftField({ type: 'complete', request, receipt });
    try {
      const submitted = request.controller.saveSubmittedDraft(request.payload);
      void submitted.acknowledgement.then(complete, () => complete(null));
    } catch { complete(null); }
  };
  const submitNote = (payload: NoteDraft) => {
    const lifetime = draftConnection ? null : draftLifetimeRef.current;
    if (draftFields.note.payload !== payload || (!draftConnection && lifetime?.controller !== controller)) return;
    beginSubmittedSave({ field: 'note', payload, scope: payload.scope, generation: freshDraftGeneration(), lifetime,
      controller, assignmentId: controller.getAssignmentId(), projectId: draftConnection?.projectId ?? controller.getProjectId() });
  };
  const submitChoice = (payload: ChoiceDraft) => {
    const lifetime = draftConnection ? null : draftLifetimeRef.current;
    if (draftFields.choice.payload !== payload || (!draftConnection && lifetime?.controller !== controller)) return;
    beginSubmittedSave({ field: 'choice', payload, scope: choiceScope, generation: freshDraftGeneration(), lifetime,
      controller, assignmentId: controller.getAssignmentId(), projectId: draftConnection?.projectId ?? controller.getProjectId() });
  };
  const submitRenaming = (payload: RenameDraft) => {
    const lifetime = draftConnection ? null : draftLifetimeRef.current;
    const foreground = draftConnection ? null : renameForegroundRef.current;
    if (draftFields.renaming.payload !== payload || inspected?.id !== payload.dependency.id || inspected.payload.kind !== 'direction'
      || (!draftConnection && (lifetime?.controller !== controller || foreground?.controller !== controller
        || foreground.inspectedRecordId !== inspectedRecordId))) return;
    const request: RenameRequest = { field: 'renaming', payload, name: payload.name, dependency: payload.dependency,
      recordId: inspected.id, recordAssignmentId: inspected.assignmentId, generation: freshDraftGeneration(), lifetime, foreground,
      controller, assignmentId: controller.getAssignmentId(), projectId: retainedProjectId ?? controller.getProjectId() };
    if (!draftConnection) draftRequestsRef.current.renaming = request;
    dispatchDraftField({ type: 'replace-field', projectId: request.projectId, field: 'renaming', payload, generation: request.generation });
    dispatchDraftField({ type: 'claim', request });
    const complete = (receipt: ProjectContextSubmittedRenameReceiptV1 | null) => dispatchDraftField({ type: 'complete', request, receipt });
    try {
      const submitted = request.controller.renameSubmittedDraft(request.dependency, request.name);
      void submitted.acknowledgement.then(complete, () => complete(null));
    } catch { complete(null); }
  };
  const [choiceFailure, setChoiceFailure] = useState(false);
  const [confirmingForget, setConfirmingForget] = useState(false);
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
  const forgetAlsoDeletes = COPY.forgetAlsoDeletes(state.forgetScope), unreadableRecords = COPY.unreadableRecords(state.unreadableRecordIds);
  const feedback = <div role="status" className="text-[12px] text-secondary">{state.failure ? COPY.storageFailure[state.failure]
    : state.notice === 'erased' ? COPY.erased : state.notice === 'reference-deleted' ? COPY.referenceDeleted
      : state.notice === 'forgotten' && state.forgotten ? COPY.forgotten(state.forgotten.records, state.forgotten.previews, state.forgotten)
        : state.notice === 'instruction-saved' ? COPY.instructionSaved
          : state.notice === 'fresh' ? COPY.freshMeaning : state.outcome?.code === 'saved' ? COPY.savedResult
            // Deletion states exactly which bytes went and which were kept.
            : state.outcome?.code === 'deleted' ? COPY.deletedPreview[state.outcome.preview]
              : state.outcome?.code === 'unchanged' ? COPY.unchanged : null}</div>;
  const localReferenceStatus = state.localReferencePending ? COPY.referencePending
    : state.localReferenceFailure ? COPY.localReferenceFailure[state.localReferenceFailure]
      : state.localReference !== null && state.localReferenceUrl !== null ? COPY.referenceReady : COPY.referenceEmpty;
  const records: ContextRecordPresentation[] = state.inventory?.code === 'ready' ? state.inventory.records.flatMap(record => {
    const dependency = state.dependencies[record.id];
    if (!dependency) return [];
    const resolvedUnresolvedChoice = record.payload.kind === 'unresolved-choice'
      && record.payload.status === 'resolved'
      && record.disposition === 'unresolved';
    return [{ dependency, payload: record.payload, savedAtLabel: exactTimeText(record.updatedAt),
      referenceLabel: record.payload.reference?.exampleId ?? null,
      previewUrl: record.payload.reference ? state.previewUrls[record.payload.reference.exampleId] ?? null : null,
      ownsPreview: record.ownsPreview === true,
      disposition: resolvedUnresolvedChoice ? null : <p className="text-[12px] text-secondary">{COPY.disposition[record.disposition]}</p>, inspect: available,
      include: record.disposition === 'usable' || record.disposition === 'unresolved' ? available : { enabled: false, reason: 'stale-context' },
      remove: available, delete: available }];
  }) : [];
  const savedWords = useSavedContextWordsReview({ controller, state, inspectedRecordId, foreground: savedWordsReviewActive,
    sessionOwner: selectionOwner ?? controller, root: contextRootRef, fallback: refreshContextRef,
    competingOperation: savedWordsOperationPending,
    competingForm: (): boolean => selection.active || editingBrief || state.direction !== null || note !== null || choice !== null
      || renaming !== null || instruction !== null || confirmingForget || savedWordsOperationBusy?.() === true });
  const retireSavedWords = savedWords.retire;
  useLayoutEffect(() => {
    const lifetime: DraftLifetime = { controller };
    draftLifetimeRef.current = lifetime;
    retireDraftRequests();
    return () => {
      if (draftLifetimeRef.current === lifetime) draftLifetimeRef.current = null;
      retireDraftRequests();
    };
  }, [controller, retireDraftRequests]);
  useLayoutEffect(() => {
    const lifetime = draftLifetimeRef.current, root = contextRootRef.current;
    if (!lifetime || !root) return;
    const document = root.ownerDocument, window = document.defaultView;
    if (!window) return;
    const retire = () => {
      if (deleteFocusRequestRef.current?.lifetime === lifetime) deleteFocusRequestRef.current = null;
    };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (target instanceof Element && target.isConnected && target !== document.body && target !== document.documentElement) retire();
    };
    const departure = () => { retire(); retireSavedWords(); };
    const visibility = () => { if (document.hidden) departure(); };
    document.addEventListener('focusin', focus, true);
    document.addEventListener('pointerdown', retire, true);
    document.addEventListener('keydown', retire, true);
    document.addEventListener('wheel', retire, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('blur', departure);
    return () => {
      retire();
      document.removeEventListener('focusin', focus, true);
      document.removeEventListener('pointerdown', retire, true);
      document.removeEventListener('keydown', retire, true);
      document.removeEventListener('wheel', retire, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('blur', departure);
    };
  }, [controller, projectId, retireSavedWords]);
  useLayoutEffect(() => {
    const request = deleteFocusRequestRef.current;
    if (!request) return;
    if (request.lifetime !== draftLifetimeRef.current || request.controller !== controller || request.projectId !== projectId
      || request.root !== contextRootRef.current || request.document !== contextRootRef.current?.ownerDocument
      || !contextDeleteFocusIsVisible(request.root, request.document)) {
      deleteFocusRequestRef.current = null;
      return;
    }
    if (!request.ready) return;
    deleteFocusRequestRef.current = null;
    const refresh = refreshContextRef.current, focused = request.document.activeElement;
    if (controller.getSnapshot() !== state || state.project?.id !== request.projectId || state.inventory?.code !== 'ready'
      || state.inventory.projectId !== request.projectId || state.busy
      || state.inventory.records.some(record => record.id === request.recordId && record.payload.kind === request.recordKind)
      || request.trigger.isConnected || !refresh || refresh.disabled || !request.root.contains(refresh)
      || !contextDeleteFocusIsVisible(refresh, request.document) || (focused !== null && focused !== request.document.body)) return;
    refresh.focus();
  });
  useLayoutEffect(() => {
    const foreground: RenameForeground | null = inspectedRecordId !== null && presentInspectionId === inspectedRecordId
      ? { controller, inspectedRecordId } : null;
    renameForegroundRef.current = foreground;
    const requests = draftRequestsRef.current;
    requests.renaming = null;
    return () => {
      if (renameForegroundRef.current === foreground) renameForegroundRef.current = null;
      requests.renaming = null;
    };
  }, [controller, inspectedRecordId, presentInspectionId]);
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
  const selection = useProjectContextSelectionReview(controller, state,
    savedWords.active || editingBrief || state.direction !== null || note !== null || choice !== null || renaming !== null || instruction !== null || confirmingForget, selectionOwner);
  const questionInspectionTarget = useCallback((question: AskOpenQuestion) => {
    const heading = contextRootRef.current?.querySelector<HTMLElement>('[data-open-question-inspection]');
    return heading?.dataset.openQuestionInspection === question.recordId ? heading : null;
  }, []);
  useProjectOpenQuestions({ controller, state, observe: onOpenQuestions, getTarget: questionInspectionTarget,
    competingForm: savedWords.active || selection.active || editingBrief || state.direction !== null || note !== null || choice !== null
      || renaming !== null || instruction !== null || confirmingForget });
  const formOpen = savedWords.active || selection.active || state.direction !== null || note !== null || choice !== null || renaming !== null;
  const brief = state.inventory?.code === 'ready' ? state.inventory.brief : null;
  const includedBrief = state.includedManifest?.dependencies.find(item => item.kind === 'project-brief'
    && item.id === projectId && item.revision === brief?.updatedAt);
  const consumedBrief = includedBrief !== undefined && contextConsumptionIsCurrent(state.includedManifest, consumedManifest)
    && contextDependenciesContain(consumedDependencies ?? [], includedBrief);
  const localDraftChangeRef = useRef(onLocalDraftChange);
  localDraftChangeRef.current = onLocalDraftChange;
  const parentOwnsDraft = draftConnection !== undefined;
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
    if (renaming !== null) replaceRenaming(null);
    dispatchInstruction({ type: 'reset', draft: null }); setSavedIntentionFailure(false);
    if (state.inspectedRecordId === inspectedRecordId) controller.inspect(null);
  }, [controller, inspected, inspectedRecordId, renaming, replaceRenaming, state.inspectedRecordId, state.inventory, retireInstructionRequest]);
  useEffect(() => {
    if (retainedDispatch && retainedProjectId !== undefined) {
      retainedDispatch({ type: 'mirror-other', projectId: retainedProjectId, other: { instruction, inspectedRecordId } });
    }
  }, [instruction, inspectedRecordId, retainedDispatch, retainedProjectId]);
  useEffect(() => {
    if (!parentOwnsDraft) localDraftChangeRef.current?.({ note, choice, choiceScope, renaming, instruction, inspectedRecordId });
  }, [choice, choiceScope, instruction, inspectedRecordId, note, parentOwnsDraft, renaming]);
  return <div ref={contextRootRef} className="space-y-3" data-testid="project-context-workspace-adapter">
    {savedWords.active && <SavedContextWordsReview workflow={savedWords} />}
    <fieldset disabled={savedWords.active} className="min-w-0 space-y-3">
    {handoffReview && <fieldset disabled={selection.active} className="min-w-0">{handoffReview}</fieldset>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!canCaptureDirection || state.busy || !available.enabled || formOpen}
        onClick={() => { if (canCaptureDirection && !state.busy) { setTemperatureSelected(true); void controller.prepareDirection(); } }}>{COPY.saveDirectionOpen}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!available.enabled || formOpen}
        onClick={() => replaceNote({ version: 'project-context-payload-v1', scope: 'project', kind: 'unresolved-choice', text: '', reference: null, status: 'unresolved' })}>{COPY.saveNote}</button>
      <button type="button" className={ASK_CONTROL_CLASS} disabled={!available.enabled || formOpen}
        onClick={() => { setChoiceFailure(false); replaceChoice({ version: 'project-context-payload-v1', scope: 'project', kind: 'veto', origin: 'written', text: '', reference: null }, 'assignment'); }}>{COPY.writeVeto}</button>
      <button ref={refreshContextRef} type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => { void controller.refresh(); }}>{COPY.refresh}</button>
    </div>
    {!canCaptureDirection && captureUnavailableReason && <p className="text-[12px] text-secondary">{captureUnavailableReason}</p>}
    {state.direction && <SaveDirectionPanel payload={state.direction} previewUrl={state.directionPreviewUrl} temperatureSelected={temperatureSelected}
      availability={directionAvailability} pending={state.busy} feedback={feedback} onNameChange={controller.setDirectionName} onTemperatureSelected={setTemperatureSelected}
      onSave={payload => { void controller.saveDirection(payload); }} onCancel={controller.cancelDirection} />}
    {note && <SaveUnresolvedChoicePanel payload={note} availability={available} pending={state.busy} feedback={feedback}
      onTextChange={text => replaceNote({ ...note, text })} onSave={submitNote} onCancel={() => replaceNote(null)} />}
    {choice && <SavePreferencePanel payload={choice} scope={choiceScope} onScopeChange={scope => { setChoiceFailure(false); replaceChoice(choice, scope); }}
      availability={canUseChoice ? available : { enabled: false, reason: 'unsupported' }} projectAvailability={available}
      pending={state.busy} feedback={<>{feedback}{!canUseChoice && <p className="text-[12px] text-secondary">{COPY.thisEditUnavailable}</p>}
        {choiceFailure && <p role="status" className="text-[12px] text-secondary">{COPY.stale}</p>}</>}
      onWrittenTextChange={text => { setChoiceFailure(false); replaceChoice({ ...choice, text }, choiceScope); }}
      onUseForEdit={() => { if (onUseWrittenIntentionForEdit?.(choice.text) === true) replaceChoice(null, choiceScope); else setChoiceFailure(true); }}
      onSaveProject={submitChoice} onCancel={() => replaceChoice(null, choiceScope)} />}
    {unreadableRecords && <p className="text-[12px] text-secondary">{unreadableRecords}</p>}
    <AskContextPanel projectId={state.project?.id ?? null} records={records} includedManifest={state.includedManifest} consumedManifest={consumedManifest}
      selection={selection}
      consumedDependencies={consumedDependencies}
      forgotten={state.inventory?.code === 'ready' && Boolean(state.inventory.fence)}
      currentness={available} startFreshAvailability={startFreshAvailability}
      showStartFresh={showStartFresh}
      needsContextReset={state.needsContextReset}
      startFreshProjectId={state.needsContextReset ? controller.getProjectId() : null}
      operationStatus={!state.direction && !note && !choice ? feedback : undefined} sharing={sharing}
      onInspect={dependency => { retireInstructionRequest(); setDismissedInspectionId(null); replaceRenaming(null); setSavedIntentionFailure(false); controller.inspect(dependency.id); }} onSetIncluded={(dependency, included) => { void controller.setIncluded(dependency, included); }}
      onDelete={deleteRecord} onStartFresh={controller.startFresh}
      onStartFreshWithoutContext={state.needsContextReset || selection.active && selection.changes?.selected === 0
        ? () => { void controller.startFresh(); } : undefined}
      onEditProjectBrief={() => { if (!selection.active) setEditingBrief(true); }} onReturnToConversation={onReturnToConversation}
      brief={state.project && <section className="space-y-2">
        {editingBrief ? <AgentProjectBriefEditor project={state.project} consentCopy={COPY.local}
          close={{ onClose: closeBrief, label: COPY.closeBrief, className: ASK_CONTROL_CLASS }} />
          : state.inventory?.code === 'ready' && state.inventory.brief && <>
            <p className="whitespace-pre-wrap break-words text-[12px] text-primary">{state.inventory.brief.objective}</p>
            {selection.active && <>
              <p className="text-[12px] text-secondary">{includedBrief !== undefined
                ? CONTEXT_SELECTION_COPY.briefActualIncluded : CONTEXT_SELECTION_COPY.briefActualExcluded}</p>
              <p className="text-[12px] text-secondary">{consumedBrief ? COPY.consumed : COPY.notConsumed}</p>
            </>}
            {/* Always whole: the box below sends every line, and a restored backup's lines may be someone else's words. */}
            {([['keep', COPY.briefKeep], ['avoid', COPY.briefAvoid], ['successChecks', COPY.briefChecks]] as const).map(([field, label]) =>
              state.inventory?.code === 'ready' && state.inventory.brief && state.inventory.brief[field].length > 0
                && <div key={field} className="text-[12px] text-secondary"><p className="text-primary">{label}</p>
                  <ul className="list-disc space-y-1 pl-4">{state.inventory.brief[field].map((line, index) =>
                    <li key={index} className="whitespace-pre-wrap break-words">{line}</li>)}</ul></div>)}
            <Checkbox rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11" label={selection.active ? CONTEXT_SELECTION_COPY.proposedBrief : COPY.includeBrief}
              disabled={selection.active ? !selection.editable : !available.enabled}
              checked={selection.active ? selection.basis?.briefSelected === true : state.includeBrief && state.includedManifest !== null}
              onChange={event => {
                if (selection.active) selection.setBrief(event.target.checked);
                else void controller.setBriefIncluded(event.target.checked);
              }} />
          </>}
      </section>} />
    {inspected && <section aria-label={COPY.inspect} className="space-y-2 rounded bg-panel-raised p-3">
      <h4 tabIndex={-1} data-open-question-inspection={inspected.payload.kind === 'unresolved-choice' ? inspected.id : undefined}
        className="text-[12px] text-primary outline-none">{inspected.payload.kind === 'direction' ? inspected.payload.name : COPY.kind[inspected.payload.kind]}</h4>
      <p className="text-[12px] text-secondary">{inspectedResolvedChoice ? COPY.resolved : COPY.disposition[inspected.disposition]}</p>
      {inspected.payload.reference && inspected.disposition !== 'missing-reference' && <p className="text-[12px] text-secondary">
        {inspected.payload.kind === 'direction' && inspected.ownsPreview === true
          ? COPY.deleteOwnedDirectionMeaning
          : COPY.independentReference}
      </p>}
      {inspected.payload.kind === 'direction' && <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || formOpen}
        onClick={() => { const dependency = state.dependencies[inspected.id]; if (dependency && inspected.payload.kind === 'direction') replaceRenaming({ dependency, name: inspected.payload.name }); }}>{COPY.renameDirection}</button>}
      {(inspected.payload.kind === 'unresolved-choice' || inspected.payload.kind === 'veto' && inspected.payload.origin === 'written')
        && <button type="button" className={ASK_CONTROL_CLASS}
          disabled={!available.enabled || formOpen || instruction !== null || !savedWordsReviewActive || savedWordsOperationPending
            || !(inspected.disposition === 'usable' || inspected.disposition === 'unresolved')}
          aria-disabled={editingBrief || confirmingForget || undefined}
          onClick={event => { if (!editingBrief && !confirmingForget) savedWords.begin(event.currentTarget); }}>{SAVED_CONTEXT_WORDS_COPY.launch}</button>}
      {renaming && <form className="space-y-2" aria-label={COPY.renameDirection} onSubmit={event => { event.preventDefault();
        if (!state.busy && renaming.name.trim().length > 0 && renaming.name.length <= 80) submitRenaming(renaming); }}>
        <label className="block space-y-1 text-[12px] text-primary">{COPY.directionName}<input className={RENAME_FIELD_CLASS} value={renaming.name} readOnly={state.busy}
          onChange={event => { if (!state.busy) replaceRenaming({ ...renaming, name: event.target.value }); }} /></label>
        <button type="submit" className={ASK_CONTROL_CLASS} disabled={state.busy || !renaming.name.trim() || renaming.name.length > 80}>{COPY.save}</button>
        <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => replaceRenaming(null)}>{COPY.cancel}</button>
      </form>}
      {'text' in inspected.payload && onUseWrittenIntentionForEdit && <button type="button" className={ASK_CONTROL_CLASS}
        disabled={state.busy || formOpen}
        onClick={() => { const text = 'text' in inspected.payload ? inspected.payload.text : '';
          setSavedIntentionFailure(onUseWrittenIntentionForEdit(text) !== true); }}>{COPY.useForThisEdit}</button>}
      {'text' in inspected.payload && onUseWrittenIntentionAsDraft && state.inventory?.code === 'ready'
        && state.dependencies[inspected.id] && <SavedContextDraftAction key={`${inspected.id}:${inspected.revision}`}
          controller={controller} projectId={projectId} projectRevision={state.inventory.projectRevision}
          dependency={state.dependencies[inspected.id]} text={inspected.payload.text}
          disabledReason={state.busy ? COPY.contextBusy : formOpen ? COPY.savedDraftFormOpen
            : requestDraftDisabledReason ? COPY.savedDraftRefusal[requestDraftDisabledReason] : null}
          onStage={onUseWrittenIntentionAsDraft} />}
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
      {inspected.payload.reference && <button type="button" className={BUTTON_DANGER_GHOST} disabled={state.busy || selection.active}
        onClick={() => { if (!selection.active && inspected.payload.reference) void controller.deleteReference(inspected.payload.reference.exampleId); }}>{COPY.deleteReference}</button>}
      <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy}
        onClick={() => { retireInstructionRequest(); setDismissedInspectionId(inspectedRecordId); replaceRenaming(null);
          dispatchInstruction({ type: 'reset', draft: null, preserveStatus: true }); setSavedIntentionFailure(false); controller.inspect(null); }}>{COPY.closeInspection}</button>
    </section>}
    <fieldset disabled={selection.active} className="min-w-0"><ReferenceTray reference={state.localReference} provenance={state.localReference ? { kind: 'local-image', referenceId: state.localReference.id, digest: state.localReference.sha256 } : null}
      previewUrl={state.localReferenceUrl} busy={state.busy} purpose={COPY.referenceWithheld} guidance={COPY.referenceGuidance} status={localReferenceStatus}
      onSelect={file => { if (!selection.active) void controller.selectLocalReference(file); }}
      onRemove={() => { if (!selection.active) controller.removeLocalReference(); }} /></fieldset>
    {allowProjectForget && <details className="space-y-2 rounded bg-panel-raised p-3"><summary className="focus-ring -mx-1.5 min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer rounded px-1.5 py-1 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.forgetTitle}</summary>
      <p className="text-[12px] text-secondary">{COPY.forgetMeaning}</p>
      {forgetAlsoDeletes && <p className="text-[12px] text-primary">{forgetAlsoDeletes}</p>}
      <p className="text-[12px] text-secondary">{COPY.forgetOnlyProject}</p>
      {confirmingForget ? <><p className="text-[12px] text-secondary">{COPY.forgetConfirmMeaning}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy} onClick={() => setConfirmingForget(false)}>{COPY.forgetCancel}</button>
          <button type="button" className={BUTTON_DANGER_GHOST} disabled={state.busy || !available.enabled}
            onClick={() => { setConfirmingForget(false); void controller.forgetProjectContext(); }}>{COPY.forgetConfirm}</button>
        </div></>
        : <button type="button" className={BUTTON_DANGER_GHOST} disabled={state.busy || !available.enabled || selection.active}
          onClick={() => { if (!selection.active) setConfirmingForget(true); }}>{COPY.forgetAction}</button>}
    </details>}
    {allowGlobalErase && <details className="space-y-2 rounded bg-panel-raised p-3"><summary className="focus-ring -mx-1.5 min-h-7 [@media(pointer:coarse)]:min-h-11 cursor-pointer rounded px-1.5 py-1 text-[12px] text-primary transition-colors duration-150 ease-pro hover:bg-button-fill">{COPY.eraseAllTitle}</summary>
      <p className="text-[12px] text-secondary">{COPY.eraseAllMeaning}</p><button type="button" className={ASK_CONTROL_CLASS} disabled={state.busy || selection.active}
        onClick={() => { if (!selection.active) void controller.eraseAllCompanionContext(); }}>{COPY.eraseAllAction}</button></details>}
    </fieldset>
  </div>;
}
