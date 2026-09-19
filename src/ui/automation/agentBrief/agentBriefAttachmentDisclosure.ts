export interface AgentBriefAttachmentDisclosureInputV1 {
  readonly attachmentCount: number;
  readonly imageAttachmentCounts: Readonly<{
    readonly activeDocument: number;
    readonly fileDrop: number;
    readonly libraryThumbnail: number;
  }>;
  readonly insertedDescriptionCount: number;
  readonly preparedPreview: boolean;
  /** Null means the deterministic local planner; all provider labels are supplied by the caller. */
  readonly recipientLabel: string | null;
}

/**
 * Enumerate the local pixel boundary and the separate goal-text egress in one
 * sentence group. A reassuring pixel-only sentence would be incomplete.
 */
export function agentBriefAttachmentDisclosureV1({
  attachmentCount,
  imageAttachmentCounts,
  insertedDescriptionCount,
  preparedPreview,
  recipientLabel,
}: AgentBriefAttachmentDisclosureInputV1): string {
  if (
    !Number.isSafeInteger(attachmentCount) ||
    attachmentCount < 0 ||
    attachmentCount > 4
  ) {
    throw new RangeError('Attachment disclosure count must be an integer from 0 through 4.');
  }
  if (
    !Number.isSafeInteger(imageAttachmentCounts.activeDocument) ||
    !Number.isSafeInteger(imageAttachmentCounts.fileDrop) ||
    !Number.isSafeInteger(imageAttachmentCounts.libraryThumbnail) ||
    imageAttachmentCounts.activeDocument < 0 ||
    imageAttachmentCounts.fileDrop < 0 ||
    imageAttachmentCounts.libraryThumbnail < 0
  ) {
    throw new RangeError('Image source counts must be non-negative integers.');
  }
  const imageAttachmentCount =
    imageAttachmentCounts.activeDocument +
    imageAttachmentCounts.fileDrop +
    imageAttachmentCounts.libraryThumbnail;
  if (
    imageAttachmentCount > attachmentCount
  ) {
    throw new RangeError('Image attachment count must fit the live attachment count.');
  }
  if (
    !Number.isSafeInteger(insertedDescriptionCount) ||
    insertedDescriptionCount < 0
  ) {
    throw new RangeError('Inserted description count must be a non-negative integer.');
  }
  if (attachmentCount === 0 && insertedDescriptionCount === 0) {
    const previewClause = recipientLabel === null
      ? preparedPreview
        ? 'The prepared active-document preview stays on this device.'
        : 'If you prepare an active-document preview, its pixels stay on this device.'
      : preparedPreview
        ? 'The prepared active-document preview is governed by the separate image consent shown for this review.'
        : 'If you prepare an active-document preview, its pixels use a separate image consent.';
    return `References: none. No attachment pixels or descriptions are included. ${previewClause}`;
  }
  const workedExampleCount = attachmentCount - imageAttachmentCount;
  const imageBreakdown =
    `${imageAttachmentCounts.fileDrop.toString()} ${imageAttachmentCounts.fileDrop === 1 ? 'file' : 'files'}, ` +
    `${imageAttachmentCounts.libraryThumbnail.toString()} Library ${imageAttachmentCounts.libraryThumbnail === 1 ? 'thumbnail' : 'thumbnails'}, and ` +
    `${imageAttachmentCounts.activeDocument.toString()} locally held ${imageAttachmentCounts.activeDocument === 1 ? 'preview' : 'previews'}`;
  const countClause =
    attachmentCount === 1
      ? `This brief has 1 local reference attachment: ${imageAttachmentCount.toString()} ${imageAttachmentCount === 1 ? 'image' : 'images'} (${imageBreakdown}) and ${workedExampleCount.toString()} ${workedExampleCount === 1 ? 'worked example' : 'worked examples'}.`
      : `This brief has ${attachmentCount.toString()} local reference attachments: ${imageAttachmentCount.toString()} ${imageAttachmentCount === 1 ? 'image' : 'images'} (${imageBreakdown}) and ${workedExampleCount.toString()} ${workedExampleCount === 1 ? 'worked example' : 'worked examples'}.`;
  const descriptions = `${insertedDescriptionCount.toString()} local ${insertedDescriptionCount === 1 ? 'description currently in your goal' : 'descriptions currently in your goal'}`;
  const descriptionClause = recipientLabel
    ? `${descriptions} ${insertedDescriptionCount === 1 ? 'is' : 'are'} sent to ${recipientLabel} as part of your goal text, like anything else you type.`
    : `${descriptions} ${insertedDescriptionCount === 1 ? 'stays' : 'stay'} on this device as part of your goal text, like anything else you type.`;
  return (
    `${countClause} ` +
    'Prior-run data in worked examples contains outcome numbers only and no pixels; any caption you add is current goal text. No attached image bytes are added to this run request; file, Library, and locally held preview pixels stay on this device. ' +
    (preparedPreview
      ? 'The prepared active-document preview is governed by the separate image consent shown for this review. '
      : 'If you prepare an active-document preview, its pixels use a separate image consent. ') +
    descriptionClause
  );
}
