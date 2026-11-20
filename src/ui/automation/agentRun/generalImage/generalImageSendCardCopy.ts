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
  /** One sentence for the image-service recipient when enabled, including any person-ticked reference photos. */
  imageServiceRecipient: (name: string | null, approvedReferenceCount = 0) => {
    const target = name ? `the image service (${name})` : 'the image service';
    if (approvedReferenceCount > 0) {
      return `The marked area and ${countNoun(approvedReferenceCount, 'reference photo')} go to ${target}.`;
    }
    return `The marked area goes to ${target}.`;
  },
  /** Names the exact person-ticked reference photos going to the image service. */
  approvedReferencesList: (name: string | null, referenceNames: readonly string[]) => {
    const target = name ?? 'the image service';
    const label = referenceNames.length === 1 ? 'Reference photo' : 'Reference photos';
    return `${label} for ${target}: ${referenceNames.join(', ')}.`;
  },
  /** Raw image-service identifier and hold terms kept inside What Is Shared (Details), never on the card face. */
  sharedImageServiceDetail: (rawServiceName: string, holdAmount: string) =>
    `Image service: ${rawServiceName} (up to ${holdAmount} held per image; you pay what the service reports).`,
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
  turnOnImageServiceForReference: 'Turn on the image service above to send this reference to it.',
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
  sendWithoutPhoto: 'Send without the preview',
  moreOptions: 'More Options',
  connecting: 'Connecting to the engine…',
  sending: 'Sending…',
  blindQuestion: 'The model cannot see your photo.',
  letItSee: 'Let It See the Photo and Try Again',
});

export interface GeneralImageSendRecipientsDisclosure {
  readonly plannerSentence: string;
  readonly imageServiceSentence: string | null;
  readonly approvedReferencesDetail: string | null;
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
}>): GeneralImageSendRecipientsDisclosure {
  const approvedNames = input.imageServiceActive
    ? Object.freeze((input.approvedReferenceNames ?? []).filter(name => name.trim().length > 0))
    : Object.freeze([] as string[]);
  const count = approvedNames.length;
  return Object.freeze({
    plannerSentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient(input.plannerLabel, input.plannerPaidLimit),
    imageServiceSentence: input.imageServiceActive
      ? GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(input.serviceLabel, count)
      : null,
    approvedReferencesDetail: input.imageServiceActive && count > 0
      ? GENERAL_IMAGE_SEND_CARD_COPY.approvedReferencesList(input.serviceLabel, approvedNames)
      : null,
    approvedReferenceNames: approvedNames,
    approvedReferenceCount: count,
  });
}
