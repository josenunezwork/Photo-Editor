import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
} from 'react';

import type { AgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import type { AgentRunWorkspaceHistoryStore } from '@/ui/automation/agentRun/AgentRunWorkspace';
import type { PreparedPreview } from '@/ui/automation/agentRun/workspace/types';
import {
  AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1,
  AGENT_BRIEF_IMAGE_ROLES_V1,
  addAgentBriefAttachmentV1,
  agentBriefGoalContainsDescriptionV1,
  agentBriefAttachmentBudgetItemsV1,
  agentBriefAttachmentOperationIsCurrentV1,
  appendAgentBriefDescriptionToGoalV1,
  bindAgentBriefAttachmentsToDocumentV1,
  countAgentBriefInsertedDescriptionsV1,
  describeAgentBriefAttachmentV1,
  describeAgentBriefWorkedExampleV1,
  getAgentBriefAttachmentDocumentIdV1,
  getAgentBriefAttachmentOperationEpochV1,
  getAgentBriefAttachmentsRevisionV1,
  getAgentBriefAttachmentsSnapshotV1,
  getAgentBriefGoalSnapshotV1,
  removeAgentBriefAttachmentV1,
  setAgentBriefAttachmentCaptionV1,
  setAgentBriefAttachmentRoleV1,
  setAgentBriefGoalSnapshotV1,
  subscribeAgentBriefAttachmentsV1,
  type AgentBriefAttachmentSourceV1,
  type AgentBriefAttachmentV1,
  type AgentBriefImageRoleV1,
} from './agentBriefAttachment';
import {
  admitAgentBriefAttachmentBudgetV1,
  agentBriefAttachmentBudgetLabelV1,
} from './agentBriefAttachmentBudget';
import { agentBriefAttachmentDisclosureV1 } from './agentBriefAttachmentDisclosure';
import {
  agentBriefAttachmentBlobFromDataUrlV1,
  inspectAgentBriefAttachmentImageV1,
  summarizeAgentBriefAttachmentFactsV1,
} from './agentBriefAttachmentFacts';
import {
  AGENT_BRIEF_OUTCOME_CHOICE_BOUNDARY_COPY,
  agentBriefOutcomeChoiceGoal,
  agentBriefOutcomeChoiceTime,
} from './agentBriefOutcomeChoiceCopy';

const EMPTY_ATTACHMENTS: readonly AgentBriefAttachmentV1[] = Object.freeze([]);
const HISTORY_UNAVAILABLE_MESSAGE =
  'Run History is unavailable, so no worked examples were loaded.';

interface HistoryOutcomeChoice {
  readonly id: string;
  readonly endedAt: number;
  readonly goalText: string;
  readonly outcome: AgentOutcomeRecordV1;
}

function useAttachmentsForDocument(
  documentId: string | null,
): readonly AgentBriefAttachmentV1[] {
  useSyncExternalStore(
    subscribeAgentBriefAttachmentsV1,
    getAgentBriefAttachmentsRevisionV1,
    getAgentBriefAttachmentsRevisionV1,
  );
  return getAgentBriefAttachmentDocumentIdV1() === documentId
    ? getAgentBriefAttachmentsSnapshotV1()
    : EMPTY_ATTACHMENTS;
}

function attachmentSourceCounts(
  attachments: readonly AgentBriefAttachmentV1[],
): Readonly<{
  activeDocument: number;
  fileDrop: number;
  libraryThumbnail: number;
}> {
  let activeDocument = 0;
  let fileDrop = 0;
  let libraryThumbnail = 0;
  for (const attachment of attachments) {
    if (attachment.source === 'active-document') activeDocument += 1;
    else if (attachment.source === 'file-drop') fileDrop += 1;
    else if (attachment.source === 'library-thumbnail') libraryThumbnail += 1;
  }
  return Object.freeze({ activeDocument, fileDrop, libraryThumbnail });
}

export function AgentBriefAttachmentConsentDisclosure({
  className = '',
  documentId,
  preparedPreview,
  recipientLabel,
}: {
  readonly className?: string;
  readonly documentId: string | null;
  readonly preparedPreview: boolean;
  readonly recipientLabel: string | null;
}) {
  const attachments = useAttachmentsForDocument(documentId);
  const goal =
    getAgentBriefAttachmentDocumentIdV1() === documentId
      ? getAgentBriefGoalSnapshotV1()
      : '';
  return (
    <p
      className={
        'rounded border border-accent bg-accent-surface p-2 text-[12px] leading-4 text-secondary ' +
        className
      }
      data-testid="agent-brief-attachment-disclosure"
    >
      {agentBriefAttachmentDisclosureV1({
        attachmentCount: attachments.length,
        imageAttachmentCounts: attachmentSourceCounts(attachments),
        insertedDescriptionCount:
          countAgentBriefInsertedDescriptionsV1(goal),
        preparedPreview,
        recipientLabel,
      })}
    </p>
  );
}

function imageCandidate(
  inspection: Extract<
    Awaited<ReturnType<typeof inspectAgentBriefAttachmentImageV1>>,
    { status: 'ready' }
  >,
  source: Exclude<AgentBriefAttachmentSourceV1, 'run-history'>,
  briefRef?: AgentBriefAttachmentV1['briefRef'],
): AgentBriefAttachmentV1 {
  const id = `attachment-${inspection.digest.slice(0, 64)}`;
  return {
    id,
    briefRef: briefRef ?? { kind: 'reference-image', ref: id },
    source,
    role: 'style-reference',
    caption: '',
    width: inspection.width,
    height: inspection.height,
    sourceByteLength: inspection.sourceByteLength,
    decodedByteLength: inspection.decodedByteLength,
    digest: inspection.digest,
    factsText: inspection.factsText,
    summaryText: summarizeAgentBriefAttachmentFactsV1(inspection.facts),
    previewUrl: inspection.previewDataUrl,
    ownsPreviewUrl: false,
  };
}

function roleLabel(role: AgentBriefImageRoleV1): string {
  if (role === 'before-example') return 'Before example';
  if (role === 'after-example') return 'After example';
  return 'Style reference';
}

export function AgentBriefAttachmentStrip({
  goal,
  historyStore,
  onGoalChange,
  readOnly,
  recipientLabel,
  renderedPreview,
}: {
  readonly goal: string;
  readonly historyStore: AgentRunWorkspaceHistoryStore;
  readonly onGoalChange: (nextGoal: string) => void;
  readonly readOnly: boolean;
  readonly recipientLabel: string | null;
  readonly renderedPreview: PreparedPreview | null;
}) {
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const libraryProjects = useLibraryStore((state) => state.projects);
  const attachments = useAttachmentsForDocument(documentId);
  const [historyChoices, setHistoryChoices] = useState<
    readonly HistoryOutcomeChoice[]
  >(Object.freeze([]));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoadState, setHistoryLoadState] = useState<
    'idle' | 'loaded' | 'loading' | 'unavailable'
  >('idle');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [stripOpen, setStripOpen] = useState(attachments.length > 0);
  const [pendingAdmissions, setPendingAdmissions] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const documentIdRef = useRef(documentId);
  const historyStoreRef = useRef(historyStore);
  const historyRequestRef = useRef(0);
  const readOnlyRef = useRef(readOnly);
  const admissionQueueRef = useRef<Promise<void>>(Promise.resolve());
  const nextReservationIdRef = useRef(0);
  const pendingReservationsRef = useRef(
    new Map<
      number,
      Readonly<{
        id: string;
        sourceByteLength: number;
        decodedByteLength: number;
      }>
    >(),
  );

  documentIdRef.current = documentId;
  historyStoreRef.current = historyStore;
  readOnlyRef.current = readOnly;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      historyRequestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    historyRequestRef.current += 1;
    bindAgentBriefAttachmentsToDocumentV1(documentId);
    pendingReservationsRef.current.clear();
    setPendingAdmissions(0);
    setHistoryOpen(false);
    setHistoryLoadState('idle');
    setLibraryOpen(false);
    setStatus(null);
  }, [documentId]);

  useEffect(() => {
    historyRequestRef.current += 1;
    setHistoryOpen(false);
    setHistoryLoadState('idle');
  }, [historyStore]);

  useEffect(() => {
    setAgentBriefGoalSnapshotV1(goal);
  }, [goal]);

  useEffect(() => {
    if (attachments.length > 0) setStripOpen(true);
  }, [attachments.length]);

  const libraryChoices = useMemo(
    () =>
      libraryProjects.flatMap((project) =>
        project.documents.flatMap((document) =>
          document.thumbnail
            ? [
                Object.freeze({
                  dataUrl: document.thumbnail,
                  key: `${project.id}:${document.id}`,
                  label: `${project.name} · ${document.title}`,
                }),
              ]
            : [],
        ),
      ),
    [libraryProjects],
  );

  const queueImageAdmission = (
    blob: Blob,
    source: Exclude<AgentBriefAttachmentSourceV1, 'run-history'>,
    briefRef?: AgentBriefAttachmentV1['briefRef'],
  ): void => {
    if (readOnlyRef.current) {
      setStatus('Attachments cannot change while the run holds the goal read-only.');
      return;
    }
    const capturedDocumentId = documentIdRef.current;
    if (!capturedDocumentId) {
      setStatus('Open or create a document before adding a local reference attachment.');
      return;
    }
    bindAgentBriefAttachmentsToDocumentV1(capturedDocumentId);
    const reservationId = nextReservationIdRef.current;
    nextReservationIdRef.current += 1;
    const reservation = Object.freeze({
      id: `pending-local-image-${reservationId.toString()}`,
      sourceByteLength: blob.size,
      decodedByteLength: 0,
    });
    const reservationAdmission = admitAgentBriefAttachmentBudgetV1(
      [
        ...agentBriefAttachmentBudgetItemsV1(
          getAgentBriefAttachmentsSnapshotV1(),
        ),
        ...pendingReservationsRef.current.values(),
      ],
      reservation,
    );
    if (reservationAdmission.status === 'refused') {
      setStatus(reservationAdmission.reason);
      return;
    }
    pendingReservationsRef.current.set(reservationId, reservation);
    const capturedEpoch = getAgentBriefAttachmentOperationEpochV1();
    setPendingAdmissions(pendingReservationsRef.current.size);

    const admit = async (): Promise<void> => {
      try {
        if (
          !mountedRef.current ||
          !agentBriefAttachmentOperationIsCurrentV1(
            capturedDocumentId,
            capturedEpoch,
          )
        ) {
          return;
        }
        const inspection = await inspectAgentBriefAttachmentImageV1(
          blob,
          blob.type,
          (budget) => {
            const result = admitAgentBriefAttachmentBudgetV1(
              agentBriefAttachmentBudgetItemsV1(
                getAgentBriefAttachmentsSnapshotV1(),
              ),
              {
                id: 'pending-local-image',
                sourceByteLength: budget.sourceByteLength,
                decodedByteLength: budget.decodedByteLength,
              },
            );
            return result.status === 'refused' ? result.reason : null;
          },
        );
        if (
          !mountedRef.current ||
          !agentBriefAttachmentOperationIsCurrentV1(
            capturedDocumentId,
            capturedEpoch,
          )
        ) {
          return;
        }
        if (readOnlyRef.current) {
          setStatus(
            'The run locked the goal before local inspection finished, so the attachment was not added.',
          );
          return;
        }
        if (inspection.status === 'refused') {
          setStatus(inspection.reason);
          return;
        }
        const result = addAgentBriefAttachmentV1(
          imageCandidate(inspection, source, briefRef),
        );
        setStatus(
          result.status === 'accepted'
            ? 'The local reference description is ready. Review this exact text before adding it.'
            : result.reason,
        );
      } finally {
        pendingReservationsRef.current.delete(reservationId);
        if (mountedRef.current) {
          setPendingAdmissions(pendingReservationsRef.current.size);
        }
      }
    };

    const queued = admissionQueueRef.current.then(admit, admit);
    admissionQueueRef.current = queued.then(
      () => undefined,
      () => undefined,
    );
  };

  const attachDataUrl = (
    dataUrl: string,
    source: 'active-document' | 'library-thumbnail',
    briefRef?: AgentBriefAttachmentV1['briefRef'],
  ): void => {
    const blob = agentBriefAttachmentBlobFromDataUrlV1(dataUrl);
    if (!blob) {
      setStatus(
        source === 'library-thumbnail'
          ? 'That local Library thumbnail is not a supported PNG, JPEG, or WebP image.'
          : 'The prepared preview is not a supported PNG, JPEG, or WebP image.',
      );
      return;
    }
    queueImageAdmission(blob, source, briefRef);
  };

  const attachWorkedExample = (choice: HistoryOutcomeChoice): void => {
    if (readOnlyRef.current) {
      setStatus('Attachments cannot change while the run holds the goal read-only.');
      return;
    }
    if (!documentIdRef.current) {
      setStatus('Open or create a document before adding a local reference attachment.');
      return;
    }
    const factsText = describeAgentBriefWorkedExampleV1(choice.outcome);
    const candidate: AgentBriefAttachmentV1 = {
      id: `worked-${choice.id}`,
      briefRef: null,
      source: 'run-history',
      role: 'worked-example',
      caption: '',
      width: null,
      height: null,
      sourceByteLength: new TextEncoder().encode(factsText).byteLength,
      decodedByteLength: 0,
      digest: `worked:${choice.id}`,
      factsText,
      summaryText: `${choice.outcome.verdict === 'pass' ? 'Passed' : choice.outcome.verdict === 'fail' ? 'Failed' : 'Unverified'} outcome · ${choice.outcome.assertions.length.toString()} closed ${choice.outcome.assertions.length === 1 ? 'assertion' : 'assertions'}`,
      previewUrl: null,
      ownsPreviewUrl: false,
    };
    const result = addAgentBriefAttachmentV1(candidate);
    setStatus(
      result.status === 'accepted'
        ? 'The finished outcome is ready as a worked example. Its earlier goal and receipt were not copied.'
        : result.reason,
    );
  };

  const loadHistoryChoices = (): void => {
    const request = ++historyRequestRef.current;
    const requestedDocumentId = documentIdRef.current;
    const requestedStore = historyStore;
    const requestIsCurrent = () =>
      mountedRef.current &&
      historyRequestRef.current === request &&
      documentIdRef.current === requestedDocumentId &&
      historyStoreRef.current === requestedStore;
    setHistoryLoadState('loading');
    setStatus((current) => current === HISTORY_UNAVAILABLE_MESSAGE ? null : current);
    void requestedStore.list().then(
      (result) => {
        if (!requestIsCurrent()) return;
        if (result.status === 'unavailable') {
          setHistoryLoadState('unavailable');
          setStatus(HISTORY_UNAVAILABLE_MESSAGE);
          return;
        }
        setHistoryChoices(
          Object.freeze(
            result.entries.flatMap((entry) =>
              entry.outcome
                ? [Object.freeze({
                    id: entry.id,
                    endedAt: entry.endedAt,
                    goalText: entry.goalText,
                    outcome: entry.outcome,
                  })]
                : [],
            ),
          ),
        );
        setHistoryLoadState('loaded');
      },
      () => {
        if (!requestIsCurrent()) return;
        setHistoryLoadState('unavailable');
        setStatus(HISTORY_UNAVAILABLE_MESSAGE);
      },
    );
  };

  const toggleHistoryChoices = (): void => {
    const nextOpen = !historyOpen;
    setHistoryOpen(nextOpen);
    if (nextOpen) loadHistoryChoices();
    else {
      historyRequestRef.current += 1;
      setHistoryLoadState('idle');
    }
  };

  const fileInputChanged = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    for (const file of files) queueImageAdmission(file, 'file-drop');
  };

  const filesDropped = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (readOnly || documentId === null) return;
    for (const file of Array.from(event.dataTransfer.files)) {
      queueImageAdmission(file, 'file-drop');
    }
  };

  const attachmentsDisabled = readOnly || documentId === null;
  const preparedPreviewForDocument = Boolean(
    renderedPreview && renderedPreview.document.id === documentId,
  );

  return (
    <details
      aria-busy={pendingAdmissions > 0}
      aria-labelledby="agent-brief-attachments-heading"
      className="mt-2 rounded border border-border bg-panel p-2"
      data-testid="agent-brief-attachment-strip"
      onToggle={(event) => setStripOpen(event.currentTarget.open)}
      open={stripOpen}
    >
      <summary className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 rounded px-2 text-[12px] text-secondary hover:bg-hover hover:text-primary">
        <span className="font-medium" id="agent-brief-attachments-heading">
          Local Reference Descriptions
        </span>
        <span className="text-right tabular-nums text-secondary">
          {attachments.length.toString()}/4 · attachment pixels stay local
          {preparedPreviewForDocument ? (
            <span className="block">Prepared preview uses separate consent</span>
          ) : null}
        </span>
      </summary>
      <div className="mt-2 border-t border-border pt-2">
        <p className="text-[12px] leading-4 text-secondary">
          Describe images locally, inspect the exact text, then choose whether
          to add that text to your goal. Source pixels are never attached to the
          run request.
        </p>

      <div
        aria-disabled={attachmentsDisabled}
        className={
          'mt-2 rounded border border-dashed bg-input p-2 text-center text-[12px] leading-4 text-secondary ' +
          (attachmentsDisabled ? 'border-border' : 'border-control')
        }
        data-testid="agent-brief-file-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={filesDropped}
      >
        {documentId === null
          ? 'Open or create a document to add local reference descriptions'
          : readOnly
            ? 'The run holds the goal read-only; local references cannot change'
            : 'Drop PNG, JPEG, or WebP images here to describe them locally'}
        <label className="focus-ring-within mt-2 inline-flex min-h-11 cursor-pointer items-center rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
          Describe Local Images…
          <input
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            data-testid="agent-brief-file-input"
            disabled={attachmentsDisabled}
            multiple
            onChange={fileInputChanged}
            type="file"
          />
        </label>
      </div>

      <div className="mt-2 grid gap-1">
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={attachmentsDisabled || !preparedPreviewForDocument}
          onClick={() => {
            if (renderedPreview) {
              attachDataUrl(renderedPreview.dataUrl, 'active-document');
            }
          }}
          type="button"
        >
          Describe Prepared Preview Locally
        </button>
        <button
          aria-controls="agent-brief-library-choices"
          aria-expanded={libraryOpen}
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] leading-4 text-primary hover:bg-hover"
          onClick={() => setLibraryOpen((open) => !open)}
          type="button"
        >
          Browse Library Thumbnails
        </button>
        <button
          aria-controls="agent-brief-history-choices"
          aria-expanded={historyOpen}
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[12px] leading-4 text-primary hover:bg-hover"
          onClick={toggleHistoryChoices}
          type="button"
        >
          Browse Finished Outcomes
        </button>
      </div>

      {!preparedPreviewForDocument ? (
        <p className="mt-1 text-[12px] leading-4 text-muted">
          Prepare an exact preview to use the active document as a local
          reference. Adding its description later invalidates that preview and
          requires a fresh one.
        </p>
      ) : null}

      {libraryOpen ? (
        <div
          className="mt-2 max-h-40 overflow-y-auto rounded border border-border bg-input p-1"
          id="agent-brief-library-choices"
        >
          {libraryChoices.length === 0 ? (
            <p className="p-2 text-[12px] leading-4 text-secondary">
              No local Library documents have a stored thumbnail. Versions are
              deliberately not attachment sources.
            </p>
          ) : (
            <ul className="grid gap-1">
              {libraryChoices.map((choice) => (
                <li key={choice.key}>
                  <button
                    className="focus-ring flex min-h-11 w-full items-center gap-2 rounded border border-border bg-panel px-2 py-1 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={attachmentsDisabled}
                    onClick={() =>
                      attachDataUrl(choice.dataUrl, 'library-thumbnail', {
                        kind: 'library-document',
                        ref: choice.key,
                      })
                    }
                    type="button"
                  >
                    <img
                      alt=""
                      className="h-10 w-10 shrink-0 rounded border border-border object-cover"
                      src={choice.dataUrl}
                    />
                    <span>
                      {choice.label}
                      <span className="block text-[12px] text-muted">
                        Local thumbnail · at most 192 px on its longest edge
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {historyOpen ? (
        <div
          aria-busy={historyLoadState === 'loading'}
          className="mt-2 max-h-40 overflow-y-auto rounded border border-border bg-input p-1"
          id="agent-brief-history-choices"
        >
          {historyLoadState === 'loading' ? (
            <p className="p-2 text-[12px] leading-4 text-secondary" role="status">
              Loading finished outcomes…
            </p>
          ) : historyLoadState === 'unavailable' ? (
            <div className="grid gap-1 p-1">
              <p className="p-1 text-[12px] leading-4 text-secondary" role="status">
                Run History is unavailable.
              </p>
              <button
                className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
                onClick={loadHistoryChoices}
                type="button"
              >
                Retry Finished Outcomes
              </button>
            </div>
          ) : historyLoadState === 'loaded' && historyChoices.length === 0 ? (
            <p className="p-2 text-[12px] leading-4 text-secondary">
              No finished run has a closed outcome record to attach.
            </p>
          ) : historyLoadState === 'loaded' ? (
            <>
              <p id="agent-brief-history-choice-boundary" className="p-2 text-[12px] leading-4 text-secondary">
                {AGENT_BRIEF_OUTCOME_CHOICE_BOUNDARY_COPY}
              </p>
              <ul className="grid gap-1">
                {historyChoices.map((choice, index) => (
                  <li key={choice.id}>
                    <button
                      aria-describedby="agent-brief-history-choice-boundary"
                      className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 py-1 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={attachmentsDisabled}
                      onClick={() => attachWorkedExample(choice)}
                      type="button"
                    >
                      Finished outcome {(index + 1).toString()} ·{' '}
                      {choice.outcome.verdict}
                      <span className="block whitespace-pre-wrap [overflow-wrap:anywhere] text-[12px] text-secondary">
                        {agentBriefOutcomeChoiceGoal(choice.goalText)}
                      </span>
                      <span className="block text-[12px] text-muted">{agentBriefOutcomeChoiceTime(choice.endedAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}

      <p
        className="mt-2 text-[12px] tabular-nums text-muted"
        data-testid="agent-brief-attachment-ledger"
        role={pendingAdmissions > 0 ? 'status' : undefined}
      >
        {agentBriefAttachmentBudgetLabelV1(
          agentBriefAttachmentBudgetItemsV1(attachments),
        )}
        {pendingAdmissions > 0
          ? ` · ${pendingAdmissions.toString()} inspecting locally`
          : ''}
      </p>

      {attachments.length > 0 ? (
        <ul className="mt-2 grid gap-2">
          {attachments.map((attachment, index) => {
            const ordinal = index + 1;
            const description = describeAgentBriefAttachmentV1(
              attachment,
              ordinal,
            );
            const descriptionIsInGoal = agentBriefGoalContainsDescriptionV1(
              goal,
              description,
            );
            const headingId = `agent-brief-attachment-heading-${index.toString()}`;
            return (
              <li
                aria-labelledby={headingId}
                className="rounded border border-border bg-input p-2"
                data-testid={`agent-brief-attachment-${index.toString()}`}
                key={attachment.id}
              >
                <div className="flex items-start gap-2">
                  {attachment.previewUrl ? (
                    <img
                      alt={`Local reference ${ordinal.toString()} preview`}
                      className="h-14 w-14 shrink-0 rounded border border-border object-cover"
                      src={attachment.previewUrl}
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-border bg-panel">
                      <span className="text-[12px] text-muted">Outcome</span>
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p
                        className="text-[12px] font-medium text-primary"
                        id={headingId}
                      >
                        Reference {ordinal.toString()} ·{' '}
                        {attachment.role === 'worked-example'
                          ? 'Worked example'
                          : roleLabel(attachment.role)}
                        {attachment.width && attachment.height
                          ? ` · ${attachment.width.toString()} × ${attachment.height.toString()} px`
                          : ''}
                      </p>
                      <button
                        aria-label={`Remove local reference ${ordinal.toString()}`}
                        className="focus-ring flex min-h-11 shrink-0 items-center justify-center rounded border border-border px-2 text-[12px] text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                        disabled={readOnly}
                        onClick={() => {
                          removeAgentBriefAttachmentV1(attachment.id);
                          setStatus(
                            'The local attachment was removed. Any description already in your goal was left unchanged; edit the goal directly if you also want to remove that text.',
                          );
                        }}
                        type="button"
                      >
                        Remove
                      </button>
                    </div>
                    <p className="mt-1 break-words text-[12px] leading-4 text-secondary">
                      {attachment.summaryText}
                    </p>
                  </div>
                </div>

                <details className="mt-2 rounded border border-border bg-panel p-2">
                  <summary className="focus-ring min-h-11 cursor-pointer rounded text-[12px] text-secondary">
                    Show Exact Goal Text
                  </summary>
                  <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-[12px] leading-4 text-secondary">
                    {description}
                  </pre>
                </details>

                {attachment.role !== 'worked-example' ? (
                  <label className="mt-2 block text-[12px] text-secondary">
                    Role for reference {ordinal.toString()}
                    <select
                      className="focus-ring mt-1 min-h-11 w-full rounded border border-control bg-panel px-2 text-[12px] text-primary disabled:cursor-not-allowed disabled:opacity-45"
                      disabled={readOnly}
                      onChange={(event) =>
                        setAgentBriefAttachmentRoleV1(
                          attachment.id,
                          event.currentTarget.value as AgentBriefImageRoleV1,
                        )
                      }
                      value={attachment.role}
                    >
                      {AGENT_BRIEF_IMAGE_ROLES_V1.map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <label className="mt-2 block text-[12px] text-secondary">
                  Optional caption for reference {ordinal.toString()} ·{' '}
                  {attachment.caption.length.toString()}/
                  {AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1.toString()}
                  <input
                    className="focus-ring mt-1 min-h-11 w-full rounded border border-control bg-panel px-2 text-[12px] text-primary placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={readOnly}
                    maxLength={AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1}
                    onChange={(event) => {
                      if (
                        !setAgentBriefAttachmentCaptionV1(
                          attachment.id,
                          event.currentTarget.value,
                        )
                      ) {
                        setStatus(
                          'The caption was not changed because it contains unsupported control or normalization characters.',
                        );
                      }
                    }}
                    placeholder="Add context in your own words"
                    type="text"
                    value={attachment.caption}
                  />
                </label>

                <button
                  aria-label={`Add reference ${ordinal.toString()} description to my goal`}
                  className="focus-ring mt-2 min-h-11 w-full rounded border border-action-border bg-action px-2 text-[12px] font-medium text-white hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-45"
                  disabled={readOnly}
                  onClick={() => {
                    const insertion = appendAgentBriefDescriptionToGoalV1(
                      goal,
                      description,
                    );
                    setStatus(insertion.message);
                    if (insertion.status === 'added') {
                      onGoalChange(insertion.nextGoal);
                    }
                  }}
                  type="button"
                >
                  Add This Description to My Goal
                </button>
                {descriptionIsInGoal ? (
                  <p className="mt-1 text-[12px] leading-4 text-secondary">
                    This exact description is already in the goal. Role or
                    caption changes create new text; earlier text stays until
                    you edit the goal.
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {status ? (
        <p
          className="mt-2 rounded border border-border bg-panel-raised p-2 text-[12px] leading-4 text-primary"
          data-testid="agent-brief-attachment-status"
          role="status"
        >
          {status}
        </p>
      ) : null}

      <AgentBriefAttachmentConsentDisclosure
        className="mt-2"
        documentId={documentId}
        preparedPreview={preparedPreviewForDocument}
        recipientLabel={recipientLabel}
      />
      </div>
    </details>
  );
}
