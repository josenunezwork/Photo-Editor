import { countNoun } from '@/lib/shell/copyFormat';

/**
 * MAGIC1 E1 and E3: the words of the one card that sends a request from Ask to the engine, and of the offer that
 * follows a question the model asked without seeing the photo. Every fact the setup form's Start discloses is said
 * here or under the card's What Is Shared, which carries the form's own sentences.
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
  photoAlt: 'Your photo, as the engine on this computer will receive it',
  photoMeaning: 'This photo goes to the engine on this computer.',
  /** Recipient, what goes to it, and the spending limit: one sentence. */
  recipient: (recipient: string, limit: string) => `Your words and the photo’s name and size go to ${recipient}, with model charges up to ${limit}, your spending limit.`,
  /** One honest line naming the image service, settled typical cost when available, and per-image hold from worker status. */
  imageServiceMeaning: (service: string, holdAmount: string, typicalAmount: string | null) =>
    typicalAmount
      ? `Sends the marked area of this photo to ${service}. Usually about ${typicalAmount} an image; up to ${holdAmount} is held per image until the service reports the cost.`
      : `Sends the marked area of this photo to ${service}. Up to ${holdAmount} is held per image until the service reports the cost.`,
  rememberedAllowanceTooLow: (current: string, minimum: string) => `Your remembered image limit (${current}) is below the ${minimum} hold needed.`,
  allowanceTooLow: (current: string, minimum: string) => `Your image limit (${current}) is below the ${minimum} hold needed.`,
  sendWithPhoto: 'Send, and Let It See the Photo',
  sendWithPhotoMeaning: (provider: string) => `Results are much better when the model can see the photo. This also sends previews of it to ${provider}.`,
  providerFallback: 'the model provider',
  sendWithoutPhoto: 'Send Without Showing It',
  sendWithoutPhotoMeaning: 'The photo and previews of it stay on this computer.',
  sendWithoutPreviewsWithImageService: 'The planning model gets no photo previews; the photo still goes to the image service named above.',
  kept: 'Ask uses this choice for your next requests in this tab. Change it in Engine Options.',
  moreOptions: 'More Options',
  connecting: 'Connecting to the engine…',
  sending: 'Sending…',
  blindQuestion: 'The model cannot see your photo.',
  letItSee: 'Let It See the Photo and Try Again',
});
