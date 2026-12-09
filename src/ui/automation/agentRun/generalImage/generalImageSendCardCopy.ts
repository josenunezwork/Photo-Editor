import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Copy for the Ask-to-Engine Send card and the follow-up offer when the model asked a question without seeing
 * the photo. The card says each thing once with plain display names; raw tool/model identifiers and the full
 * setup disclosures live under What Is Shared.
 */
export const GENERAL_IMAGE_SEND_CARD_COPY = Object.freeze({
  region: 'Send to the Engine',
  markArea: 'Mark the Area',
  markAreaHint: 'Point at or brush what should change before sending.',
  areaMarked: (count: number) => `${countNoun(count, 'area')} marked`,
  areasFound: (count: number) => `${countNoun(count, 'area')} found`,
  areasFoundWithInferred: (detectedCount: number, inferredCount: number) =>
    inferredCount > 0
      ? `${countNoun(detectedCount, 'area')} found · ${countNoun(inferredCount, 'inferred area')}`
      : `${countNoun(detectedCount, 'area')} found`,
  photoAlt: 'Current photo',
  /** One sentence for the planner recipient using its plain display name; paid APIs add one short limit clause. */
  plannerRecipient: (name: string | null, paidApiLimit: string | null = null) => {
    const target = name ? `the planner (${name})` : 'the planner';
    return paidApiLimit
      ? `Your words and a small preview go to ${target}, up to ${paidApiLimit}.`
      : `Your words and a small preview go to ${target}.`;
  },
  /** The planner line while the words-only send is pointed at or focused: the planner gets no preview. */
  plannerRecipientWordsOnly: (name: string | null, paidApiLimit: string | null = null) => {
    const target = name ? `the planner (${name})` : 'the planner';
    return paidApiLimit
      ? `Only your words go to ${target}, up to ${paidApiLimit}; it does not see the photo.`
      : `Only your words go to ${target}; it does not see the photo.`;
  },
  /** An edit mask can limit changes while the service still receives the full source. */
  imageServiceRecipient: (name: string | null, approvedReferenceCount = 0) => {
    const service = name ?? 'The image service';
    const references = approvedReferenceCount > 0 ? `, along with ${countNoun(approvedReferenceCount, 'reference photo')}` : '';
    return `${service} may receive your whole photo or a crop${references}.`;
  },
  /** Regional edits send only a crop around the marked area; whole-photo sends remain behind a separate click (ADR 0163). */
  imageServiceCropRecipient: (name: string | null, approvedReferenceCount = 0) => {
    const service = name ?? 'The image service';
    const references = approvedReferenceCount > 0 ? `, along with ${countNoun(approvedReferenceCount, 'reference photo')}` : '';
    return `${service} may receive a crop of your photo${references}. Whole-photo sends require a separate click.`;
  },
  cropFirstPill: 'Crop-first',
  cropFirstPillDetail: 'Only a crop around the marked area, with an outline of that area, leaves this device unless you approve the whole photo in a separate click.',
  /** Raw image-service identifier and hold terms kept inside What Is Shared (Details), never on the card face. */
  sharedImageServiceDetail: (rawServiceName: string, holdAmount: string) =>
    `Image service: ${rawServiceName} (up to ${holdAmount} held per image; an empty reply may retry once within your spending limit; you pay what the service reports).`,
  sharedImageServiceRegionalDetail: (rawServiceName: string, cropHoldAmount: string, fullHoldAmount: string) =>
    `Image service: ${rawServiceName} (up to ${cropHoldAmount} held per crop; whole-photo edits require a separate click and hold up to ${fullHoldAmount}; an empty reply may retry once within your spending limit; you pay what the service reports).`,
  referencePhotos: 'Reference Photos',
  addReferencePhoto: 'Add a Reference Photo',
  chooseFile: 'Choose a File…',
  fromThisProject: 'From This Project',
  loadingProjectPhotos: 'Loading project photos…',
  noProjectPhotos: 'No photos in this project yet.',
  sendReferenceToService: (name: string | null) =>
    name
      ? `Send this reference to the image service (${name})`
      : 'Send this reference to the image service',
  turnOnImageServiceForReference: 'Turn on the image service below to send this reference to it.',
  serviceDoesNotAcceptReferences: (name: string | null) =>
    name
      ? `The image service (${name}) does not accept reference photos.`
      : 'This image service does not accept reference photos.',
  useForThisProject: 'Use for this project',
  removeReference: (name: string) => `Remove reference photo ${name}`,
  sharedApprovedReferences: (serviceLabel: string | null, names: readonly string[]) => {
    const target = serviceLabel ? `the image service (${serviceLabel})` : 'the image service';
    return `Approved ${countNoun(names.length, 'reference photo')} (${names.join(', ')}) go to ${target} at a bounded size. Reference previews go to the planner only when preview sharing is on.`;
  },
  sharedUnapprovedReferences: (names: readonly string[]) =>
    `Attached ${countNoun(names.length, 'reference photo')} (${names.join(', ')}) stay off the image service unless ticked above, and go to the planner only when preview sharing is on.`,
  imageLimit: 'Image limit',
  rememberedAllowanceTooLow: (current: string, minimum: string) => `Your remembered image limit (${current}) is below the ${minimum} hold needed.`,
  allowanceTooLow: (current: string, minimum: string) => `Your image limit (${current}) is below the ${minimum} hold needed.`,
  sendWithPhoto: 'Send, and Let It See the Photo',
  /** Words-only send: the planner gets no preview; an image service that is on still receives the photo (said above). */
  sendWithoutPhoto: 'Send Words Only to the Planner',
  moreOptions: 'More Options',
  connecting: 'Connecting to the engine…',
  sending: 'Sending…',
  blindQuestion: 'The model cannot see your photo.',
  letItSee: 'Let It See the Photo and Try Again',
});

export interface GeneralImageSendRecipientsDisclosure {
  readonly plannerSentence: string;
  /** The planner sentence for the words-only send, shown while that button is pointed at or focused. */
  readonly plannerWordsOnlySentence: string;
  readonly imageServiceSentence: string | null;
  readonly approvedReferenceNames: readonly string[];
  readonly approvedReferenceCount: number;
}

/**
 * Single disclosure source for Send card recipient copy (ADR 0164).
 * Both `GeneralImageSendCard` and disclosure tests read from this builder so recipient prose never drifts.
 */
export function describeGeneralImageSendRecipients(input: Readonly<{
  plannerLabel: string | null;
  plannerPaidLimit: string | null;
  imageServiceActive: boolean;
  serviceLabel: string | null;
  approvedReferenceNames?: readonly string[];
  cropFirst?: boolean;
}>): GeneralImageSendRecipientsDisclosure {
  const approvedNames = input.imageServiceActive
    ? Object.freeze((input.approvedReferenceNames ?? []).filter(name => name.trim().length > 0))
    : Object.freeze([] as string[]);
  const count = approvedNames.length;
  return Object.freeze({
    plannerSentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient(input.plannerLabel, input.plannerPaidLimit),
    plannerWordsOnlySentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipientWordsOnly(input.plannerLabel, input.plannerPaidLimit),
    imageServiceSentence: input.imageServiceActive
      ? (input.cropFirst
        ? GENERAL_IMAGE_SEND_CARD_COPY.imageServiceCropRecipient(input.serviceLabel, count)
        : GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(input.serviceLabel, count))
      : null,
    approvedReferenceNames: approvedNames,
    approvedReferenceCount: count,
  });
}
