/**
 * AX13 local attachment ledger.
 *
 * These limits bound browser memory only. They do not grant wire authority:
 * attachment pixels never enter an Agent Run request in this lane.
 */

import { countNoun } from '@/lib/shell/copyFormat';

export const MAX_AGENT_BRIEF_ATTACHMENTS_V1 = 4;
export const MAX_AGENT_BRIEF_ATTACHMENT_SOURCE_BYTES_V1 = 8 * 1024 * 1024;
export const MAX_AGENT_BRIEF_ATTACHMENT_DECODED_BYTES_V1 = 8 * 1024 * 1024;

export interface AgentBriefAttachmentBudgetItemV1 {
  readonly id: string;
  /** Encoded bytes retained by a Blob, data URL, or local worked-example string. */
  readonly sourceByteLength: number;
  /** Straight RGBA bytes a browser decode would materialize; zero for text-only examples. */
  readonly decodedByteLength: number;
}

export interface AgentBriefAttachmentBudgetLedgerV1 {
  readonly attachmentCount: number;
  readonly sourceByteLength: number;
  readonly decodedByteLength: number;
}

export type AgentBriefAttachmentBudgetAdmissionV1 =
  | Readonly<{
      status: 'accepted';
      attachments: readonly AgentBriefAttachmentBudgetItemV1[];
      ledger: AgentBriefAttachmentBudgetLedgerV1;
    }>
  | Readonly<{
      status: 'refused';
      attachments: readonly AgentBriefAttachmentBudgetItemV1[];
      ledger: AgentBriefAttachmentBudgetLedgerV1;
      limit: 'attachment-count' | 'decoded-bytes' | 'invalid-size' | 'source-bytes';
      reason: string;
    }>;

function validByteLength(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function agentBriefAttachmentBudgetLedgerV1(
  attachments: readonly AgentBriefAttachmentBudgetItemV1[],
): AgentBriefAttachmentBudgetLedgerV1 {
  let sourceByteLength = 0;
  let decodedByteLength = 0;
  for (const attachment of attachments) {
    sourceByteLength += attachment.sourceByteLength;
    decodedByteLength += attachment.decodedByteLength;
  }
  return Object.freeze({
    attachmentCount: attachments.length,
    sourceByteLength,
    decodedByteLength,
  });
}

function refused(
  attachments: readonly AgentBriefAttachmentBudgetItemV1[],
  limit: Extract<AgentBriefAttachmentBudgetAdmissionV1, { status: 'refused' }>['limit'],
  reason: string,
): AgentBriefAttachmentBudgetAdmissionV1 {
  return Object.freeze({
    status: 'refused' as const,
    attachments,
    ledger: agentBriefAttachmentBudgetLedgerV1(attachments),
    limit,
    reason,
  });
}

function bytesOverLimitReason(kind: 'decoded' | 'source', overBy: number): string {
  const label = kind === 'source' ? 'encoded source bytes' : 'decoded RGBA bytes';
  return (
    `Local attachments are limited to 8 MiB of ${label}. ` +
    `This attachment would exceed that limit by ${overBy.toString()} ` +
    `${overBy === 1 ? 'byte' : 'bytes'}; nothing already attached was removed.`
  );
}

/**
 * Admit the next local attachment or leave the accepted list byte-for-byte in
 * place. An over-cap candidate is never repaired by evicting an earlier one.
 */
export function admitAgentBriefAttachmentBudgetV1(
  attachments: readonly AgentBriefAttachmentBudgetItemV1[],
  candidate: AgentBriefAttachmentBudgetItemV1,
): AgentBriefAttachmentBudgetAdmissionV1 {
  if (
    !validByteLength(candidate.sourceByteLength) ||
    !validByteLength(candidate.decodedByteLength)
  ) {
    return refused(
      attachments,
      'invalid-size',
      'The attachment reported an invalid local byte length and was not added.',
    );
  }
  if (attachments.length >= MAX_AGENT_BRIEF_ATTACHMENTS_V1) {
    return refused(
      attachments,
      'attachment-count',
      'A brief can hold at most 4 attachments. This attachment would exceed that limit by 1 attachment, so it was not added and the 4 existing attachments remain.',
    );
  }

  const current = agentBriefAttachmentBudgetLedgerV1(attachments);
  const nextSourceBytes = current.sourceByteLength + candidate.sourceByteLength;
  if (nextSourceBytes > MAX_AGENT_BRIEF_ATTACHMENT_SOURCE_BYTES_V1) {
    return refused(
      attachments,
      'source-bytes',
      bytesOverLimitReason(
        'source',
        nextSourceBytes - MAX_AGENT_BRIEF_ATTACHMENT_SOURCE_BYTES_V1,
      ),
    );
  }

  const nextDecodedBytes = current.decodedByteLength + candidate.decodedByteLength;
  if (nextDecodedBytes > MAX_AGENT_BRIEF_ATTACHMENT_DECODED_BYTES_V1) {
    return refused(
      attachments,
      'decoded-bytes',
      bytesOverLimitReason(
        'decoded',
        nextDecodedBytes - MAX_AGENT_BRIEF_ATTACHMENT_DECODED_BYTES_V1,
      ),
    );
  }

  const accepted = Object.freeze([...attachments, Object.freeze({ ...candidate })]);
  return Object.freeze({
    status: 'accepted' as const,
    attachments: accepted,
    ledger: agentBriefAttachmentBudgetLedgerV1(accepted),
  });
}

function mib(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

export function agentBriefAttachmentBudgetLabelV1(
  attachments: readonly AgentBriefAttachmentBudgetItemV1[],
): string {
  const ledger = agentBriefAttachmentBudgetLedgerV1(attachments);
  return (
    `${ledger.attachmentCount.toString()}/${countNoun(MAX_AGENT_BRIEF_ATTACHMENTS_V1, 'attachment')}` +
    ` · ${mib(ledger.sourceByteLength)}/8.00 MiB source` +
    ` · ${mib(ledger.decodedByteLength)}/8.00 MiB decoded`
  );
}
