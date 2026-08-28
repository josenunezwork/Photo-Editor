import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
} from 'react';

import { FileImage, History, Images, X } from 'lucide-react';

import type { AgentOutcomeRecordV1 } from '@/lib/automation/agent/agentOutcomeRecord';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';

import type { AgentRunWorkspaceHistoryStore } from '../AgentRunWorkspace';
import { IntakeDisclosure } from '../runWorkspace/intakeDisclosure';
import type { PreparedPreview } from '../runWorkspace/types';
import {
  AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1,
  AGENT_BRIEF_IMAGE_ROLES_V1,
  addAgentBriefAttachmentV1,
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
} from './agentBriefAttachmentFacts';

const EMPTY_ATTACHMENTS: readonly AgentBriefAttachmentV1[] = Object.freeze([]);

interface HistoryOutcomeChoice {
  readonly id: string;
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
        'rounded border border-accent bg-accent-surface p-2 text-[11px] leading-4 text-secondary ' +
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
): AgentBriefAttachmentV1 {
  const id = `attachment-${inspection.digest.slice(0, 64)}`;
  return {
    id,
    briefRef: { kind: 'reference-image', ref: id },
    source,
    role: 'style-reference',
    caption: '',
    width: inspection.width,
    height: inspection.height,
    sourceByteLength: inspection.sourceByteLength,
    decodedByteLength: inspection.decodedByteLength,
    digest: inspection.digest,
    factsText: inspection.factsText,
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
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [pendingAdmissions, setPendingAdmissions] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const documentIdRef = useRef(documentId);
  const readOnlyRef = useRef(readOnly);
  const admissionQueueRef = useRef<Promise<void>>(Promise.resolve());

  documentIdRef.current = documentId;
  readOnlyRef.current = readOnly;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    bindAgentBriefAttachmentsToDocumentV1(documentId);
    setAgentBriefGoalSnapshotV1(goal);
    setStatus(null);
  }, [documentId, goal]);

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
    const capturedEpoch = getAgentBriefAttachmentOperationEpochV1();
    setPendingAdmissions((count) => count + 1);

    const admit = async (): Promise<void> => {
      try {
        if (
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
          imageCandidate(inspection, source),
        );
        setStatus(
          result.status === 'accepted'
            ? 'The local reference attachment is ready. Review its facts before adding them to your goal.'
            : result.reason,
        );
      } finally {
        if (mountedRef.current) {
          setPendingAdmissions((count) => Math.max(0, count - 1));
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
    queueImageAdmission(blob, source);
  };

  const attachWorkedExample = (choice: HistoryOutcomeChoice): void => {
    if (readOnlyRef.current) {
      setStatus('Attachments cannot change while the run holds the goal read-only.');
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
    if (historyLoaded) return;
    setHistoryLoaded(true);
    void historyStore.list().then((result) => {
      if (!mountedRef.current) return;
      if (result.status === 'unavailable') {
        setStatus('Run History is unavailable, so no worked examples were loaded.');
        return;
      }
      setHistoryChoices(
        Object.freeze(
          result.entries.flatMap((entry) =>
            entry.outcome
              ? [Object.freeze({ id: entry.id, outcome: entry.outcome })]
              : [],
          ),
        ),
      );
    });
  };

  const fileInputChanged = (event: ChangeEvent<HTMLInputElement>): void => {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    for (const file of files) queueImageAdmission(file, 'file-drop');
  };

  const filesDropped = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault();
    for (const file of Array.from(event.dataTransfer.files)) {
      queueImageAdmission(file, 'file-drop');
    }
  };

  return (
    // Collapsed by default, via the same shared disclosure the four sibling
    // intake controls use. Rendering this strip always-expanded pushed the
    // primary action below the fold at 390x720 and broke the shipped
    // first-screen guarantee (`agent-run.browser.spec.ts`'s "keeps the Agent
    // Run goal and current next action together on the first screen"), which
    // no unit test covers. Progressive disclosure keeps every word of the
    // explanation rather than trimming copy to win back vertical space.
    <IntakeDisclosure
      className="mt-2"
      meta={<Images aria-hidden="true" className="h-4 w-4 text-muted" />}
      summaryLabel="Reference attachments"
      supporting="Inspect images locally, review the bounded description, then choose whether to append it to your goal."
      testId="agent-brief-attachment-strip"
      title="Reference Attachments"
    >
      <div
        className="mt-2 rounded border border-dashed border-control bg-input p-2 text-center text-[11px] leading-4 text-secondary"
        data-testid="agent-brief-file-drop"
        onDragOver={(event) => event.preventDefault()}
        onDrop={filesDropped}
      >
        <FileImage aria-hidden="true" className="mx-auto mb-1 h-4 w-4" />
        Drop PNG, JPEG, or WebP files here
        <label className="focus-within:focus-ring mt-2 inline-flex min-h-11 cursor-pointer items-center rounded border border-border bg-panel px-3 text-[12px] text-primary hover:bg-hover has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-45">
          Choose Local Images…
          <input
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            data-testid="agent-brief-file-input"
            disabled={readOnly || documentId === null}
            multiple
            onChange={fileInputChanged}
            type="file"
          />
        </label>
      </div>

      <div className="mt-2 grid gap-1 sm:grid-cols-3">
        <button
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={
            readOnly ||
            !renderedPreview ||
            renderedPreview.document.id !== documentId
          }
          onClick={() => {
            if (renderedPreview) {
              attachDataUrl(renderedPreview.dataUrl, 'active-document');
            }
          }}
          type="button"
        >
          Attach Prepared Preview
        </button>
        <button
          aria-expanded={libraryOpen}
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={readOnly || documentId === null}
          onClick={() => setLibraryOpen((open) => !open)}
          type="button"
        >
          <Images aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />
          Library Thumbnails
        </button>
        <button
          aria-expanded={historyLoaded}
          className="focus-ring min-h-11 rounded border border-border bg-input px-2 text-[11px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
          disabled={readOnly || documentId === null}
          onClick={loadHistoryChoices}
          type="button"
        >
          <History aria-hidden="true" className="mr-1 inline h-3.5 w-3.5" />
          Finished Outcomes
        </button>
      </div>

      {!renderedPreview ? (
        <p className="mt-1 text-[10px] leading-4 text-muted">
          Prepare an exact preview to use the active document as a local
          reference. Adding its description later invalidates that preview and
          requires a fresh one.
        </p>
      ) : null}

      {libraryOpen ? (
        <div className="mt-2 max-h-40 overflow-y-auto rounded border border-border bg-input p-1">
          {libraryChoices.length === 0 ? (
            <p className="p-2 text-[11px] leading-4 text-secondary">
              No local Library documents have a stored thumbnail. Versions are
              deliberately not attachment sources.
            </p>
          ) : (
            <ul className="grid gap-1">
              {libraryChoices.map((choice) => (
                <li key={choice.key}>
                  <button
                    className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 py-1 text-left text-[11px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={readOnly}
                    onClick={() =>
                      attachDataUrl(choice.dataUrl, 'library-thumbnail')
                    }
                    type="button"
                  >
                    {choice.label}
                    <span className="block text-[10px] text-muted">
                      Local thumbnail · at most 192 px on its longest edge
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {historyLoaded ? (
        <div className="mt-2 max-h-40 overflow-y-auto rounded border border-border bg-input p-1">
          {historyChoices.length === 0 ? (
            <p className="p-2 text-[11px] leading-4 text-secondary">
              No finished run has a closed outcome record to attach.
            </p>
          ) : (
            <ul className="grid gap-1">
              {historyChoices.map((choice, index) => (
                <li key={choice.id}>
                  <button
                    className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 py-1 text-left text-[11px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={readOnly}
                    onClick={() => attachWorkedExample(choice)}
                    type="button"
                  >
                    Finished outcome {(index + 1).toString()} ·{' '}
                    {choice.outcome.verdict}
                    <span className="block text-[10px] text-muted">
                      Outcome metrics only · earlier goal and receipt excluded
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      <p
        className="mt-2 text-[10px] tabular-nums text-muted"
        data-testid="agent-brief-attachment-ledger"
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
            const description = describeAgentBriefAttachmentV1(
              attachment,
              index + 1,
            );
            return (
              <li
                className="rounded border border-border bg-input p-2"
                data-testid={`agent-brief-attachment-${index.toString()}`}
                key={attachment.id}
              >
                <div className="flex items-start gap-2">
                  {attachment.previewUrl ? (
                    <img
                      alt={`Local reference ${(index + 1).toString()} preview`}
                      className="h-14 w-14 shrink-0 rounded border border-border object-cover"
                      src={attachment.previewUrl}
                    />
                  ) : (
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-border bg-panel">
                      <History aria-hidden="true" className="h-4 w-4 text-muted" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-[11px] font-medium text-primary">
                        {attachment.role === 'worked-example'
                          ? 'Worked example'
                          : roleLabel(attachment.role)}
                        {attachment.width && attachment.height
                          ? ` · ${attachment.width.toString()} × ${attachment.height.toString()} px`
                          : ''}
                      </p>
                      <button
                        aria-label={`Remove local reference ${(index + 1).toString()}`}
                        className="focus-ring flex h-7 w-7 shrink-0 items-center justify-center rounded border border-border text-secondary hover:bg-hover hover:text-primary disabled:cursor-not-allowed disabled:opacity-45"
                        disabled={readOnly}
                        onClick={() => {
                          removeAgentBriefAttachmentV1(attachment.id);
                          setStatus(
                            'The local attachment was removed. Any description already in your goal was left unchanged.',
                          );
                        }}
                        type="button"
                      >
                        <X aria-hidden="true" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="mt-1 break-words font-mono text-[10px] leading-4 text-secondary">
                      {attachment.factsText}
                    </p>
                  </div>
                </div>

                {attachment.role !== 'worked-example' ? (
                  <label className="mt-2 block text-[10px] text-secondary">
                    Role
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

                <label className="mt-2 block text-[10px] text-secondary">
                  Optional caption · {attachment.caption.length.toString()}/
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
              </li>
            );
          })}
        </ul>
      ) : null}

      {status ? (
        <p
          className="mt-2 rounded border border-border bg-panel-raised p-2 text-[11px] leading-4 text-primary"
          data-testid="agent-brief-attachment-status"
          role="status"
        >
          {status}
        </p>
      ) : null}

      <AgentBriefAttachmentConsentDisclosure
        className="mt-2"
        documentId={documentId}
        preparedPreview={renderedPreview !== null}
        recipientLabel={recipientLabel}
      />
    </IntakeDisclosure>
  );
}
