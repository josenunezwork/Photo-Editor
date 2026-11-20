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
  /** One sentence for the image-service recipient when enabled, using its plain display name. */
  imageServiceRecipient: (name: string | null) =>
    name
      ? `The marked area goes to the image service (${name}).`
      : 'The marked area goes to the image service.',
  /** Raw image-service identifier and hold terms kept inside What Is Shared (Details), never on the card face. */
  sharedImageServiceDetail: (rawServiceName: string, holdAmount: string) =>
    `Image service: ${rawServiceName} (up to ${holdAmount} held per image; you pay what the service reports).`,
  imageLimit: 'Image limit',
  rememberedAllowanceTooLow: (current: string, minimum: string) => `Your remembered image limit (${current}) is below the ${minimum} hold needed.`,
  allowanceTooLow: (current: string, minimum: string) => `Your image limit (${current}) is below the ${minimum} hold needed.`,
  sendWithPhoto: 'Send, and Let It See the Photo',
  sendWithoutPhoto: 'Send without the preview',
  kept: 'Ask uses this choice for your next requests in this tab. Change it in Engine Options.',
  moreOptions: 'More Options',
  connecting: 'Connecting to the engine…',
  sending: 'Sending…',
  blindQuestion: 'The model cannot see your photo.',
  letItSee: 'Let It See the Photo and Try Again',
});
