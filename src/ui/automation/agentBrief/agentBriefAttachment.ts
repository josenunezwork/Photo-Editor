import type { AgentBriefAttachmentRefV1 } from '@/lib/automation/agent/brief/agentBrief';
import type { AgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';

import {
  admitAgentBriefAttachmentBudgetV1,
  type AgentBriefAttachmentBudgetItemV1,
} from './agentBriefAttachmentBudget';

export const AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1 = 240;
export const AGENT_BRIEF_ATTACHMENT_GOAL_CHAR_CAP_V1 = 2_000;

export const AGENT_BRIEF_IMAGE_ROLES_V1 = Object.freeze([
  'style-reference',
  'before-example',
  'after-example',
] as const);

export type AgentBriefImageRoleV1 = (typeof AGENT_BRIEF_IMAGE_ROLES_V1)[number];
export type AgentBriefAttachmentRoleV1 = AgentBriefImageRoleV1 | 'worked-example';
export type AgentBriefAttachmentSourceV1 =
  | 'active-document'
  | 'file-drop'
  | 'library-thumbnail'
  | 'run-history';

export interface AgentBriefAttachmentV1 {
  readonly id: string;
  /** AX5's persisted local-handle shape; null only for the session-only worked-example source. */
  readonly briefRef: AgentBriefAttachmentRefV1 | null;
  readonly source: AgentBriefAttachmentSourceV1;
  readonly role: AgentBriefAttachmentRoleV1;
  readonly caption: string;
  readonly width: number | null;
  readonly height: number | null;
  readonly sourceByteLength: number;
  readonly decodedByteLength: number;
  readonly digest: string;
  /** Generic, bounded local facts. Never a filename, title, path, or Library id. */
  readonly factsText: string;
  /** Plain-language local review copy; never substituted for the exact goal text. */
  readonly summaryText: string;
  readonly previewUrl: string | null;
  /** True only for URLs minted with `URL.createObjectURL` by the attachment strip. */
  readonly ownsPreviewUrl: boolean;
}

export type AgentBriefGoalInsertionV1 =
  | Readonly<{ status: 'added'; nextGoal: string; message: string }>
  | Readonly<{ status: 'duplicate'; nextGoal: string; message: string }>
  | Readonly<{ status: 'refused'; nextGoal: string; message: string }>;

export type AgentBriefAttachmentAddResultV1 =
  | Readonly<{ status: 'accepted'; attachment: AgentBriefAttachmentV1 }>
  | Readonly<{ status: 'duplicate'; reason: string }>
  | Readonly<{ status: 'refused'; reason: string }>;

const CAPTION_FORBIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

const ROLE_LABELS: Readonly<Record<AgentBriefAttachmentRoleV1, string>> =
  Object.freeze({
    'after-example': 'After example',
    'before-example': 'Before example',
    'style-reference': 'Style reference',
    'worked-example': 'Worked example',
  });

function attachmentBudgetItem(
  attachment: AgentBriefAttachmentV1,
): AgentBriefAttachmentBudgetItemV1 {
  return Object.freeze({
    id: attachment.id,
    sourceByteLength: attachment.sourceByteLength,
    decodedByteLength: attachment.decodedByteLength,
  });
}

export function agentBriefAttachmentBudgetItemsV1(
  attachments: readonly AgentBriefAttachmentV1[],
): readonly AgentBriefAttachmentBudgetItemV1[] {
  return Object.freeze(attachments.map(attachmentBudgetItem));
}

function freezeAttachment(
  attachment: AgentBriefAttachmentV1,
): AgentBriefAttachmentV1 {
  return Object.freeze({
    ...attachment,
    briefRef: attachment.briefRef
      ? Object.freeze({ ...attachment.briefRef })
      : null,
  });
}

function nullableBasisPoints(value: number | null): string {
  return value === null ? 'none' : value.toString();
}

/**
 * Render only closed outcome data from a finished run. The input has no field
 * for the prior run's operator-authored prose, so that text cannot be copied by
 * accident into a new provider-bound goal.
 */
export function describeAgentBriefWorkedExampleV1(
  outcome: AgentOutcomeRecordV1,
): string {
  const assertions = outcome.assertions.map((assertion, index) => {
    const [rangeLow, rangeHigh] = assertion.rangeBp;
    return (
      `#${(index + 1).toString()} metric=${assertion.metric}` +
      ` comparator=${assertion.comparator}` +
      ` expectedBp=${rangeLow.toString()}..${rangeHigh.toString()}` +
      ` beforeBp=${nullableBasisPoints(assertion.beforeBp)}` +
      ` afterBp=${nullableBasisPoints(assertion.afterBp)}` +
      ` deltaBp=${nullableBasisPoints(assertion.deltaBp)}` +
      ` ok=${assertion.ok ? 'true' : 'false'}` +
      ` unverifiable=${assertion.unverifiable ? 'true' : 'false'}`
    );
  });
  return (
    `verdict=${outcome.verdict}` +
    ` | assertions=[${assertions.join('; ')}]` +
    ' | units: every field ending in Bp is basis points; 10000 = one full unit'
  );
}

/** Generic model-facing text: local handles and local display names never ride. */
export function describeAgentBriefAttachmentV1(
  attachment: AgentBriefAttachmentV1,
  ordinal: number,
): string {
  const parts = [
    `${ROLE_LABELS[attachment.role]} ${ordinal.toString()}`,
    attachment.factsText,
  ];
  if (attachment.caption.length > 0) parts.push(`Operator caption: ${attachment.caption}`);
  return parts.join('\n');
}

/**
 * Append one fully visible local description. Existing bytes are never trimmed,
 * normalized, replaced, or clipped.
 */
export function appendAgentBriefDescriptionToGoalV1(
  currentGoal: string,
  description: string,
): AgentBriefGoalInsertionV1 {
  if (goalContainsDescriptionBlock(currentGoal, description)) {
    return Object.freeze({
      status: 'duplicate' as const,
      nextGoal: currentGoal,
      message: 'That local description is already in your goal; nothing changed.',
    });
  }
  const nextGoal = `${currentGoal}${currentGoal.length > 0 ? '\n\n' : ''}${description}`;
  if (nextGoal.length > AGENT_BRIEF_ATTACHMENT_GOAL_CHAR_CAP_V1) {
    return Object.freeze({
      status: 'refused' as const,
      nextGoal: currentGoal,
      message:
        'The full local description would exceed the 2,000-character goal limit, so nothing was inserted or truncated.',
    });
  }
  const projectedSpans = projectInsertedDescriptionSpans(
    currentGoalSnapshot,
    currentGoal,
    insertedDescriptionSpans,
  );
  insertedDescriptionSpans = Object.freeze([
    ...projectedSpans,
    Object.freeze({
      start: nextGoal.length - description.length,
      end: nextGoal.length,
      description,
    }),
  ]);
  currentGoalSnapshot = nextGoal;
  emitAttachments();
  return Object.freeze({
    status: 'added' as const,
    nextGoal,
    message: 'The local description was added to your goal.',
  });
}

function goalContainsDescriptionBlock(goal: string, description: string): boolean {
  let offset = goal.indexOf(description);
  while (offset >= 0) {
    const beforeIsBoundary =
      offset === 0 || goal.slice(Math.max(0, offset - 2), offset) === '\n\n';
    const afterOffset = offset + description.length;
    const afterIsBoundary =
      afterOffset === goal.length || goal.slice(afterOffset, afterOffset + 2) === '\n\n';
    if (beforeIsBoundary && afterIsBoundary) return true;
    offset = goal.indexOf(description, offset + 1);
  }
  return false;
}

export function agentBriefGoalContainsDescriptionV1(
  goal: string,
  description: string,
): boolean {
  return goalContainsDescriptionBlock(goal, description);
}

type AttachmentListener = () => void;

interface InsertedDescriptionSpan {
  readonly start: number;
  readonly end: number;
  readonly description: string;
}

let boundDocumentId: string | null | undefined;
let attachmentOperationEpoch = 0;
let attachmentSnapshot: readonly AgentBriefAttachmentV1[] = Object.freeze([]);
let attachmentRevision = 0;
let currentGoalSnapshot = '';
let insertedDescriptionSpans: readonly InsertedDescriptionSpan[] = Object.freeze([]);
const attachmentListeners = new Set<AttachmentListener>();

function projectInsertedDescriptionSpans(
  priorGoal: string,
  nextGoal: string,
  spans: readonly InsertedDescriptionSpan[],
): readonly InsertedDescriptionSpan[] {
  if (priorGoal === nextGoal || spans.length === 0) return spans;
  let prefix = 0;
  const prefixLimit = Math.min(priorGoal.length, nextGoal.length);
  while (
    prefix < prefixLimit &&
    priorGoal.charCodeAt(prefix) === nextGoal.charCodeAt(prefix)
  ) {
    prefix += 1;
  }
  let suffix = 0;
  const suffixLimit = Math.min(
    priorGoal.length - prefix,
    nextGoal.length - prefix,
  );
  while (
    suffix < suffixLimit &&
    priorGoal.charCodeAt(priorGoal.length - suffix - 1) ===
      nextGoal.charCodeAt(nextGoal.length - suffix - 1)
  ) {
    suffix += 1;
  }
  const priorEditEnd = priorGoal.length - suffix;
  const nextEditEnd = nextGoal.length - suffix;
  const delta = nextGoal.length - priorGoal.length;
  const projected: InsertedDescriptionSpan[] = [];
  for (const span of spans) {
    if (span.end <= prefix) {
      projected.push(span);
      continue;
    }
    if (span.start >= priorEditEnd) {
      projected.push(
        Object.freeze({
          start: span.start + delta,
          end: span.end + delta,
          description: span.description,
        }),
      );
      continue;
    }
    const keptBefore = Math.max(0, Math.min(span.end, prefix) - span.start);
    const keptAfter = Math.max(
      0,
      span.end - Math.max(span.start, priorEditEnd),
    );
    if (keptBefore === 0 && keptAfter === 0) continue;
    projected.push(
      Object.freeze({
        start: keptBefore > 0 ? span.start : nextEditEnd,
        end: keptAfter > 0 ? span.end + delta : nextEditEnd,
        description: span.description,
      }),
    );
  }
  return Object.freeze(projected);
}

function emitAttachments(): void {
  attachmentRevision += 1;
  for (const listener of attachmentListeners) listener();
}

function revokePreview(attachment: AgentBriefAttachmentV1): void {
  if (
    attachment.ownsPreviewUrl &&
    attachment.previewUrl &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    URL.revokeObjectURL(attachment.previewUrl);
  }
}

function replaceAttachments(next: readonly AgentBriefAttachmentV1[]): void {
  attachmentSnapshot = Object.freeze([...next]);
  emitAttachments();
}

export function subscribeAgentBriefAttachmentsV1(
  listener: AttachmentListener,
): () => void {
  attachmentListeners.add(listener);
  return () => attachmentListeners.delete(listener);
}

export function getAgentBriefAttachmentsSnapshotV1(): readonly AgentBriefAttachmentV1[] {
  return attachmentSnapshot;
}

export function getAgentBriefAttachmentsRevisionV1(): number {
  return attachmentRevision;
}

export function getAgentBriefGoalSnapshotV1(): string {
  return currentGoalSnapshot;
}

export function getAgentBriefAttachmentDocumentIdV1(): string | null | undefined {
  return boundDocumentId;
}

export function getAgentBriefAttachmentOperationEpochV1(): number {
  return attachmentOperationEpoch;
}

export function agentBriefAttachmentOperationIsCurrentV1(
  documentId: string | null,
  epoch: number,
): boolean {
  return boundDocumentId === documentId && attachmentOperationEpoch === epoch;
}

export function setAgentBriefGoalSnapshotV1(goal: string): void {
  if (currentGoalSnapshot === goal) return;
  insertedDescriptionSpans = projectInsertedDescriptionSpans(
    currentGoalSnapshot,
    goal,
    insertedDescriptionSpans,
  );
  currentGoalSnapshot = goal;
  emitAttachments();
}

export function countAgentBriefInsertedDescriptionsV1(goal: string): number {
  const projected = projectInsertedDescriptionSpans(
    currentGoalSnapshot,
    goal,
    insertedDescriptionSpans,
  );
  const represented = new Set(projected.map(({ description }) => description));
  let exactUntracked = 0;
  for (let index = 0; index < attachmentSnapshot.length; index += 1) {
    const description = describeAgentBriefAttachmentV1(
      attachmentSnapshot[index]!,
      index + 1,
    );
    if (
      !represented.has(description) &&
      goalContainsDescriptionBlock(goal, description)
    ) {
      exactUntracked += 1;
    }
  }
  return projected.length + exactUntracked;
}

/** Clear local handles when the active document identity changes. */
export function bindAgentBriefAttachmentsToDocumentV1(
  documentId: string | null,
): void {
  if (boundDocumentId === documentId) return;
  boundDocumentId = documentId;
  attachmentOperationEpoch += 1;
  for (const attachment of attachmentSnapshot) revokePreview(attachment);
  attachmentSnapshot = Object.freeze([]);
  currentGoalSnapshot = '';
  insertedDescriptionSpans = Object.freeze([]);
  emitAttachments();
}

export function addAgentBriefAttachmentV1(
  candidate: AgentBriefAttachmentV1,
): AgentBriefAttachmentAddResultV1 {
  if (attachmentSnapshot.some((attachment) => attachment.digest === candidate.digest)) {
    return Object.freeze({
      status: 'duplicate' as const,
      reason: 'The same local attachment is already in this brief.',
    });
  }
  const admission = admitAgentBriefAttachmentBudgetV1(
    agentBriefAttachmentBudgetItemsV1(attachmentSnapshot),
    attachmentBudgetItem(candidate),
  );
  if (admission.status === 'refused') {
    return Object.freeze({ status: 'refused' as const, reason: admission.reason });
  }
  const attachment = freezeAttachment(candidate);
  replaceAttachments([...attachmentSnapshot, attachment]);
  return Object.freeze({ status: 'accepted' as const, attachment });
}

export function removeAgentBriefAttachmentV1(id: string): boolean {
  const attachment = attachmentSnapshot.find((candidate) => candidate.id === id);
  if (!attachment) return false;
  revokePreview(attachment);
  replaceAttachments(
    attachmentSnapshot.filter((candidate) => candidate.id !== id),
  );
  return true;
}

export function setAgentBriefAttachmentCaptionV1(
  id: string,
  caption: string,
): boolean {
  if (
    caption.length > AGENT_BRIEF_ATTACHMENT_CAPTION_CHAR_CAP_V1 ||
    CAPTION_FORBIDDEN.test(caption) ||
    caption !== caption.normalize('NFKC')
  ) {
    return false;
  }
  let changed = false;
  const next = attachmentSnapshot.map((attachment) => {
    if (attachment.id !== id || attachment.caption === caption) return attachment;
    changed = true;
    return freezeAttachment({ ...attachment, caption });
  });
  if (changed) replaceAttachments(next);
  return changed;
}

export function setAgentBriefAttachmentRoleV1(
  id: string,
  role: AgentBriefImageRoleV1,
): boolean {
  let changed = false;
  const next = attachmentSnapshot.map((attachment) => {
    if (
      attachment.id !== id ||
      attachment.role === 'worked-example' ||
      attachment.role === role
    ) {
      return attachment;
    }
    changed = true;
    return freezeAttachment({ ...attachment, role });
  });
  if (changed) replaceAttachments(next);
  return changed;
}

export function clearAgentBriefAttachmentsV1(): void {
  for (const attachment of attachmentSnapshot) revokePreview(attachment);
  const changed =
    attachmentSnapshot.length > 0 ||
    currentGoalSnapshot.length > 0 ||
    insertedDescriptionSpans.length > 0;
  attachmentSnapshot = Object.freeze([]);
  currentGoalSnapshot = '';
  insertedDescriptionSpans = Object.freeze([]);
  if (changed) emitAttachments();
  boundDocumentId = undefined;
  attachmentOperationEpoch += 1;
}
