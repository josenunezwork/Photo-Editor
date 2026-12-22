import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Copy for the Ask-to-Engine Send card and the follow-up offer when the model asked a question without seeing
 * the photo. The card's own copy is sentence case and says each thing once: recipient rows pair a bold short label
 * with the plain display name; raw tool/model identifiers and the full setup disclosures live under What leaves this
 * device.
 */
export const GENERAL_IMAGE_SEND_CARD_COPY = Object.freeze({
  region: 'Send to the engine',
  /**
   * On a card Ask opened by itself. It says nothing about sending: with a remembered setup that shares previews, the open
   * card already gives the photo to the engine on this computer (`GeneralImagePhotoWarmup`).
   */
  deviceCannot: 'Ask can’t do this on this device, so it needs the image engine.',
  markArea: 'Mark the area',
  markAreaHint: 'Point at or brush what should change before sending.',
  /** Alt text for the larger preview of the marked area, shown so the person can confirm the target before sending. */
  areaPreviewAlt: 'The marked area on your photo',
  areaMarked: (count: number) => `${countNoun(count, 'area')} marked`,
  areasFound: (count: number) => `${countNoun(count, 'area')} found`,
  areasFoundWithInferred: (detectedCount: number, inferredCount: number) =>
    inferredCount > 0
      ? `${countNoun(detectedCount, 'area')} found · ${countNoun(inferredCount, 'inferred area')}`
      : `${countNoun(detectedCount, 'area')} found`,
  photoAlt: 'Current photo',
  /** Bold short labels for the two recipient rows; the model names sit beside them, muted. */
  plannerRecipientLabel: 'Planner',
  imageServiceRecipientLabel: 'Image service',
  /**
   * What the planner gets; paid APIs add one short limit clause. Its display name is shown beside the row label.
   * scripts/generalImageWorker/sendCardOutbound.test.ts reads every recipient sentence here against the requests the engine really builds.
   */
  plannerRecipient: (paidApiLimit: string | null = null, approvedReferenceCount = 0) => {
    const references = approvedReferenceCount > 0 ? `, plus ${countNoun(approvedReferenceCount, 'reference photo')}` : '';
    return paidApiLimit
      ? `Your words, previews of the photo, its size and what this device found in it${references}, up to ${paidApiLimit}.`
      : `Your words, previews of the photo, its size and what this device found in it${references}.`;
  },
  /** The planner row while the words-only send is pointed at or focused: the planner gets no preview. */
  plannerRecipientWordsOnly: (paidApiLimit: string | null = null) =>
    paidApiLimit
      ? `Your words, the photo’s size and what this device found in it, up to ${paidApiLimit}. It does not see the photo.`
      : 'Your words, the photo’s size and what this device found in it. It does not see the photo.',
  /** An edit mask can limit changes while the service still receives the full source. */
  imageServiceRecipient: (approvedReferenceCount = 0) => {
    const references = approvedReferenceCount > 0 ? `, plus ${countNoun(approvedReferenceCount, 'reference photo')}` : '';
    return `Your whole photo or crops of it, sometimes with an outline of where to edit${references}, and a written instruction based on your words. To remove something, it can name that and up to three things near it.`;
  },
  /** Regional edits send only a crop around the marked area; whole-photo sends remain behind a separate click (ADR 0163). */
  imageServiceCropRecipient: (approvedReferenceCount = 0) => {
    const references = approvedReferenceCount > 0 ? `, plus ${countNoun(approvedReferenceCount, 'reference photo')}` : '';
    return `Crops around the marked area, sometimes with an outline of where to edit${references}, and a written instruction based on your words. To remove something, it can name that and up to three things near it. The whole photo needs a separate click.`;
  },
  /** The disclosure that holds raw identifiers, hold terms and the full setup sharing notes. */
  whatLeavesDevice: 'What leaves this device',
  /**
   * The setup form's sharing notes (GENERAL_IMAGE_SETUP_COPY noSharing, modelSharing, previewsMeaning) said with this
   * card's verb: the card has Send buttons, not Start. Every fact must stay word for word with the setup strings.
   */
  noSharing: 'No image bytes leave this device before you send.',
  modelSharing: 'Sending sends your prompt, image names/dimensions and what this device found in the photo to the displayed model provider. Model charges may apply: up to 24 model calls per request, 192 across a request and its follow-ups. Generated code may return to the same provider for debugging with visual evidence sharing off. Full images go to the local engine for computation.',
  previewsMeaning: 'Approved previews, close-ups, computed maps and local findings go to the displayed provider after you send. Shared maps can increase model usage within your spending limit.',
  /** Names the card's own image-service box, not the setup form's "Allow optional image services". */
  imageServiceOn: 'The image service is on for this request.',
  imageServiceOff: 'The image service is off for this request.',
  /** Raw image-service identifier and hold terms kept inside the disclosure, never on the card face. */
  sharedImageServiceDetail: (rawServiceName: string, holdAmount: string) =>
    `Image service: ${rawServiceName} (up to ${holdAmount} reserved per image; an empty reply may retry once within your image limit; you pay what the service reports).`,
  sharedImageServiceRegionalDetail: (rawServiceName: string, cropHoldAmount: string, fullHoldAmount: string) =>
    `Image service: ${rawServiceName} (up to ${cropHoldAmount} reserved per crop; whole-photo edits require a separate click and reserve up to ${fullHoldAmount}; an empty reply may retry once within your image limit; you pay what the service reports).`,
  referencePhotos: 'Reference photos',
  addReferencePhoto: 'Add a reference',
  chooseFile: 'Choose a file…',
  fromThisProject: 'From this project',
  loadingProjectPhotos: 'Loading project photos…',
  noProjectPhotos: 'No photos in this project yet.',
  /** Ticking also shows the planner a small preview of it when the photo preview is shared (the planner row says so). */
  sendReferenceToService: (name: string | null, noun: 'logo' | 'reference' = 'reference') =>
    `Let ${name ?? 'the image service'} see this ${noun}`,
  /** Shown under an unticked reference while the image service is on; the tick itself stays off by default. */
  referenceNotSent: (name: string | null, noun: 'logo' | 'reference') =>
    `${name ?? 'The image service'} won’t see this ${noun} unless you tick it.`,
  turnOnImageServiceForReference: 'Turn on the image service above to send this reference to it.',
  serviceDoesNotAcceptReferences: (name: string | null) =>
    name
      ? `The image service (${name}) does not accept reference photos.`
      : 'This image service does not accept reference photos.',
  useForThisProject: 'Use for this project',
  /** `generalImageProjectReferences` lives in memory only, and its image-service ticks are never remembered (ADR 0164). */
  useForThisProjectNote: 'Attached to new requests in this project until you reload. You choose each time whether the image service sees it.',
  removeReference: (name: string) => `Remove reference photo ${name}`,
  sharedApprovedReferences: (serviceLabel: string | null, names: readonly string[]) => {
    const target = serviceLabel ? `the image service (${serviceLabel})` : 'the image service';
    return `Approved ${countNoun(names.length, 'reference photo')} (${names.join(', ')}) go to ${target} at a bounded size. Reference previews go to the planner only when preview sharing is on.`;
  },
  sharedUnapprovedReferences: (names: readonly string[]) =>
    `Attached ${countNoun(names.length, 'reference photo')} (${names.join(', ')}) stay off the image service unless ticked above, and go to the planner only when preview sharing is on.`,
  imageLimit: 'Image limit',
  /** Sentence case on this card; the setup form keeps its own Title Case button. */
  raiseLimitTo: (minimum: string) => `Raise limit to ${minimum}`,
  /** The planner's limit, named apart from the Image limit field above it. */
  plannerSpendingLimit: (amount: string) => `Planner spending limit: ${amount}`,
  rememberedAllowanceTooLow: (current: string, minimum: string) => `Your remembered image limit (${current}) is below the ${minimum} hold needed.`,
  allowanceTooLow: (current: string, minimum: string) => `Your image limit (${current}) is below the ${minimum} hold needed.`,
  sendWithPhoto: 'Send with photo',
  /** Said above the recipients while the engine is the replay stand-in: its recipients are a fixture's names, not real ones. */
  standIn: 'Stand-in engine: nothing leaves this computer and nothing is charged.',
  /** Words-only send: only the planner gets words alone; an image service that is on still receives the photo, so the label names the planner. */
  sendWithoutPhoto: 'Send only words to the planner',
  moreOptions: 'Full setup',
  connecting: 'Connecting…',
  sending: 'Sending…',
  blindQuestion: 'The model cannot see your photo.',
  letItSee: 'Let it see the photo and try again',
  /** The card's own sentence-case clear control (the Ask area toolbar keeps its title-case label). */
  removeArea: 'Remove this area',
});

export interface GeneralImageSendRecipientsDisclosure {
  readonly plannerSentence: string;
  /** The planner sentence for the words-only send, shown while that button is pointed at or focused. */
  readonly plannerWordsOnlySentence: string;
  readonly imageServiceSentence: string | null;
  /** Plain display names shown muted beside each row's label; null when unknown or the image service is off. */
  readonly plannerName: string | null;
  readonly imageServiceName: string | null;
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
    // Approved references also go to the planner as previews (with the photo preview), so its row names them too.
    plannerSentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient(input.plannerPaidLimit, count),
    plannerWordsOnlySentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipientWordsOnly(input.plannerPaidLimit),
    imageServiceSentence: input.imageServiceActive
      ? (input.cropFirst
        ? GENERAL_IMAGE_SEND_CARD_COPY.imageServiceCropRecipient(count)
        : GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(count))
      : null,
    plannerName: input.plannerLabel,
    imageServiceName: input.imageServiceActive ? input.serviceLabel : null,
    approvedReferenceNames: approvedNames,
    approvedReferenceCount: count,
  });
}
