import { DIRECT_PICTURE_TYPICAL_MICROS, type DirectPictureShare } from '@/lib/automation/generalImage/directPicture';
import { priceInCents } from '@/lib/automation/generalImage/money';
import { generalImageMoney } from '@/ui/automation/agentRun/generalImage/generalImageMoney';

/** Words for the one line under the Ask box that says where a request will run, how long it takes and what it can cost. */
export const ASK_ROUTE_LINE_COPY = Object.freeze({
  onDevice: 'On this device · a few seconds',
  engine: (minutes: number | null): string => minutes === null
    ? 'Image engine · usually a few minutes'
    : `Image engine · about ${minutes <= 1 ? 'a minute' : `${minutes.toString()} minutes`}`,
  /** Display only: the person's own per-request image cap, never a price this app invented, and the service it pays. */
  upTo: (micros: number, service: string | null): string => ` · up to ${generalImageMoney(micros)} for paid images${service === null ? '' : ` from ${service}`}`,
  /** Pictures through the person's own Antigravity: their limit here is not a price for them. */
  agyPlan: ' · pictures use your Antigravity plan',
  /** Before a press that opens the card for one picture (`onePictureOffer.ts`). */
  onePicture: `Google · one picture · about ${priceInCents(DIRECT_PICTURE_TYPICAL_MICROS, 'about')} · about 15 seconds`,
  /** While a picture or a draft waits for Keep: what a press of Send does with it first. */
  keepsFirst: (waiting: 'picture' | 'draft'): string => `Keeps this ${waiting} first. Undo takes it back.`,
  /** Under a sent turn that made one picture: what of the photo went, and where. */
  turnOnePicture: {
    'whole-photo': 'Your whole photo went to Google · one picture',
    'marked-part': 'The part around your mark went to Google · one picture',
  } satisfies Record<DirectPictureShare, string>,
  turnEngineAgyPlan: 'Sent to the image engine · pictures use your Antigravity plan',
  /** Under a sent turn, for the whole turn and on its result: Ask ran it here and sent nothing. */
  turnOnDevice: 'On this device · nothing sent',
  /** Under a sent engine turn: the run's own image allowance, never a price this app invented. */
  turnEngine: (micros: number | null): string => micros === null
    ? 'Sent to the image engine · paid images off'
    : `Sent to the image engine · paid images on, up to ${generalImageMoney(micros)}`,
});
