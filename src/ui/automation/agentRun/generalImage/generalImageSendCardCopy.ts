import type { WholePhotoRoute } from '@/automationRuntime/generalImage/imageRouteAvailability';
import { AGY_PLAN_USE } from '@/lib/shell/agyPlan';
import { countNoun } from '@/lib/shell/copyFormat';
import type { GeneralImageExtraData, GeneralImageExtraKind } from './generalImageSendDisclosure';
import type { KeptMarkReason, MarkScope } from './useKeptMark';

const plusReferences = (count: number) => count > 0 ? `, plus ${countNoun(count, 'reference photo')}` : '';
/** One shared sentence for everything extra: a second line would cover the price in a short window. */
const plusExtra = (extra: readonly GeneralImageExtraKind[]) => {
  const looks = extra.includes('looks'), edits = extra.includes('earlier-edits');
  if (looks && edits) return ' Also the names and descriptions of your saved Looks, and steps from earlier edits.';
  return looks ? ' Also the names and descriptions of your saved Looks.' : edits ? ' Also steps from earlier edits.' : '';
};
const joinWords = (words: readonly string[]) => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
const KEPT_MARK: Readonly<Record<KeptMarkReason, string>> = {
  changed: 'The marked area changed since the edit you kept.',
  pointed: 'In the edit you kept, your mark only pointed at what to remove.',
};
/** Where the whole photo goes the sentence names the button, so it stays true beside the words-only one. */
const MARK_SCOPE: Readonly<Record<MarkScope, string>> = {
  area: 'This request is for the area marked now.',
  outside: 'This request is for everything outside the area marked now.',
  mask: 'This request is for the area of the mask image you added.',
  points: 'Here the mark points at what to remove: Ask looks for it, so “Send with photo” sends the whole photo.',
  unused: 'This request does not use the mark, so “Send with photo” sends the whole photo.',
  none: 'Nothing is marked now, so “Send with photo” sends the whole photo.',
};
const NONE: readonly GeneralImageExtraKind[] = [];
const serviceInstruction = (references: number) =>
  `sometimes with an outline of where to edit${plusReferences(references)}, and an instruction based on your words. For a removal, it can name the object and up to three things near it.`;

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
  /** On a card that stopped a follow-up to a kept edit: why it stopped, then what this request is limited to. */
  markNote: (reason: KeptMarkReason, scope: MarkScope) => `${reason === 'pointed' ? KEPT_MARK.pointed : KEPT_MARK.changed} ${MARK_SCOPE[scope]}`,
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
   * What the planner gets, with one short sentence when saved Looks or earlier edits go along. Its display name and a paid API's limit
   * sit beside the row label, so neither adds a line.
   * scripts/generalImageWorker/sendCardOutbound.test.ts reads every recipient sentence here against the requests the engine really builds.
   */
  plannerRecipient: (approvedReferenceCount = 0, extra = NONE) =>
    `Your words, photo size, previews, close-ups, and names, places and colours of things in it${plusReferences(approvedReferenceCount)}.${plusExtra(extra)}`,
  /** The planner row while the words-only send is pointed at or focused: the planner gets no preview. */
  plannerRecipientWordsOnly: (extra = NONE) =>
    `Your words, photo size, and names, places and colours of things in it. It does not see the photo.${plusExtra(extra)}`,
  plannerCostLimit: (amount: string) => `Costs up to ${amount}`,
  /** An edit mask can limit changes while the service still receives the full source. */
  imageServiceRecipient: (approvedReferenceCount = 0) =>
    `Your whole photo or crops of it, ${serviceInstruction(approvedReferenceCount)}`,
  /**
   * Regional edits send crops around the marked area. The last sentence is said whenever the engine is sure to stop and
   * ask before the service sees the whole photo, or nearly all of it (`wholePhotoStop.ts`, `wholePhotoRoute`).
   */
  imageServiceCropRecipient: (approvedReferenceCount = 0, wholePhotoAsksFirst = true) =>
    `Crops around the marked area, ${serviceInstruction(approvedReferenceCount)}${wholePhotoAsksFirst ? ' The whole photo needs a separate click.' : ''}`,
  /** The person's own agy setup cannot be left out of a call that goes through their sign-in. */
  agyOwnRules: 'Your own Antigravity rules and hooks apply to these calls.',
  /** Google's terms and plans page as read on 2026-12-24 (docs/adr/2110-draft-adr-the-mac-app-offers-the-person-s-own-antigravity.md); the Power screen says the same before the choice. */
  agyTerms: 'Google may review what is sent and use it to improve its products unless you opt out in Antigravity’s settings. ' + AGY_PLAN_USE,
  /** The disclosure that holds raw identifiers, hold terms and the full setup sharing notes. */
  whatLeavesDevice: 'What leaves this device',
  /**
   * The setup form's sharing notes (GENERAL_IMAGE_SETUP_COPY noSharing, modelSharing, previewsMeaning) said with this
   * card's verb: the card has Send buttons, not Start. Every fact must stay word for word with the setup strings.
   */
  noSharing: 'No image bytes leave this device before you send.',
  modelSharing: 'Sending sends your prompt, image names/dimensions and the names, places and colours of things in the photo to the displayed model provider. Model charges may apply: up to 24 model calls per request, 192 across a request and its follow-ups. Generated code may return to the same provider for debugging with visual evidence sharing off. Full images go to the local engine for computation.',
  /** Said after `modelSharing` when the open project has Looks that go along (`plannerReceivesImageMethod`). */
  savedLooksSharing: 'The names and descriptions of this project’s saved Looks go to the displayed model provider too, with either Send button.',
  /**
   * Said when a kept edit is close enough by its words (`mayRecallKeptEdit`); whether it also fits the photo is known only
   * after Send. The engine swaps the old edit's own words for fixed ones first (`projectRememberedLayerProgram`).
   */
  earlierEditsSharing: 'If an edit you kept before is close to this request, its steps and settings, such as brightness and colours, go to the planner too. Your earlier words and photo do not.',
  /** Start found something to send that the card had not named (`notShown`). */
  notSentYet: (extra: readonly GeneralImageExtraData[]) => `Nothing was sent yet. This also sends ${joinWords([
    ...(extra.includes('looks') ? ['the names and descriptions of your saved Looks'] : []),
    ...(extra.includes('earlier-edits') ? ['steps from earlier edits'] : []),
    ...(extra.some(entry => entry.startsWith('reference:')) ? ['a reference photo'] : []),
  ])}. Send again if that is OK.`,
  previewsMeaning: 'Approved previews, close-ups, computed maps and local findings go to the displayed provider after you send. Shared maps can increase model usage within your spending limit.',
  /** Names the card's own image-service box, not the setup form's "Allow optional image services". */
  imageServiceOn: 'The image service is on for this request.',
  imageServiceOff: 'The image service is off for this request.',
  /** Raw image-service identifier and hold terms kept inside the disclosure, never on the card face. */
  sharedImageServiceDetail: (rawServiceName: string, holdAmount: string) =>
    `Image service: ${rawServiceName} (up to ${holdAmount} reserved per image; an empty reply may retry once within your image limit; you pay what the service reports).`,
  sharedImageServiceRegionalDetail: (rawServiceName: string, cropHoldAmount: string, fullHoldAmount: string) =>
    `Image service: ${rawServiceName} (up to ${cropHoldAmount} reserved per crop; whole-photo edits require a separate click and reserve up to ${fullHoldAmount}; an empty reply may retry once within your image limit; you pay what the service reports).`,
  /** The person's own Antigravity: no price to reserve, and none the app could report afterwards. */
  sharedImageServiceAgyDetail: (rawServiceName: string) => `Image service: ${rawServiceName}. ${AGY_PLAN_USE} The image limit does not cover it.`,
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

/** The two Send buttons can carry different extra data, so each has its own list. */
export type GeneralImageSendExtraData = Readonly<{ withPreview: readonly GeneralImageExtraKind[]; wordsOnly: readonly GeneralImageExtraKind[] }>;

export interface GeneralImageSendRecipientsDisclosure {
  readonly plannerSentence: string;
  /** The planner sentence for the words-only send, shown while that button is pointed at or focused. */
  readonly plannerWordsOnlySentence: string;
  /** The most a paid planner may cost, shown beside its name; null when it is not paid per call. */
  readonly plannerCost: string | null;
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
  /** What happens to the whole photo beside a marked area (`wholePhotoRoute`). */
  wholePhoto?: WholePhotoRoute;
  /** The provider that would make the picture, as the engine names it. */
  imageProvider?: string;
  /** The extra data each Send button would send (`extraDataOf`). */
  extraData?: GeneralImageSendExtraData;
}>): GeneralImageSendRecipientsDisclosure {
  const approvedNames = input.imageServiceActive
    ? Object.freeze((input.approvedReferenceNames ?? []).filter(name => name.trim().length > 0))
    : Object.freeze([] as string[]);
  const count = approvedNames.length, wholePhoto = input.wholePhoto ?? 'asks-first';
  return Object.freeze({
    // Approved references also go to the planner as previews (with the photo preview), so its row names them too.
    plannerSentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipient(count, input.extraData?.withPreview),
    plannerWordsOnlySentence: GENERAL_IMAGE_SEND_CARD_COPY.plannerRecipientWordsOnly(input.extraData?.wordsOnly),
    plannerCost: input.plannerPaidLimit ? GENERAL_IMAGE_SEND_CARD_COPY.plannerCostLimit(input.plannerPaidLimit) : null,
    imageServiceSentence: input.imageServiceActive
      ? (input.cropFirst
        ? GENERAL_IMAGE_SEND_CARD_COPY.imageServiceCropRecipient(count, wholePhoto === 'asks-first')
        : GENERAL_IMAGE_SEND_CARD_COPY.imageServiceRecipient(count)) + (input.imageProvider === 'agy' ? ` ${GENERAL_IMAGE_SEND_CARD_COPY.agyOwnRules} ${GENERAL_IMAGE_SEND_CARD_COPY.agyTerms}` : '')
      : null,
    plannerName: input.plannerLabel,
    imageServiceName: input.imageServiceActive ? input.serviceLabel : null,
    approvedReferenceNames: approvedNames,
    approvedReferenceCount: count,
  });
}
