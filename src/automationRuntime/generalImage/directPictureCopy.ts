import { priceInCents } from '@/lib/automation/generalImage/money';

const percent = (share: number) => {
  const value = share * 100;
  return value > 0 && value < 1 ? 'under 1%' : value > 99 && value < 100 ? 'over 99%' : `${Math.round(value)}%`;
};

/** What a direct picture says of itself, in the thread and beside the photo. The card under a failure adds that the photo is unchanged. */
export const DIRECT_PICTURE_COPY = Object.freeze({
  making: 'Making the picture',
  made: 'Here is the picture.',
  /** The rest of the photo is the photo itself, pixel for pixel; `kept` is that part. */
  laidIn: (kept: number) => `The rest of your photo, ${percent(kept)} of it, was not touched.`,
  /** The picture ran on past the mark, which is where it had to stop. */
  cut: 'Your mark cut off part of the change. For all of it, mark more or take the mark away, and ask again.',
  whole: 'The change runs through the whole photo, so all of it is new.',
  unchanged: 'The picture came back without a change.',
  elsewhere: 'The change came back outside your mark, so none of it is shown.',
  noPicture: 'No usable picture came back.',
  declined: 'Google declined to make this picture.',
  tooSlow: 'The picture took too long, so Ask gave it up.',
  keyRefused: 'Google did not accept the image engine’s key, so no picture was made.',
  busy: 'Google is too busy right now. Wait a minute, then ask again.',
  /** The engine's own limit for a session or for 24 hours, not the limit on the card. */
  engineLimit: 'The image engine’s spending limit is reached, so nothing was sent. You can raise it in Image Engine, under Spending limits.',
  notSent: 'Ask could not ask for the picture. Nothing was sent.',
  noPart: 'Ask could not send only the marked part of your photo, so nothing was sent.',
  limit: (hold: number) => `The image limit is too small for one picture: ${priceInCents(hold)} is set aside until its bill is in. Nothing was sent.`,
  cost: (micros: number) => `It cost ${priceInCents(micros)}.`,
  costUpTo: (micros: number) => `It may have cost up to ${priceInCents(micros)}.`,
});
