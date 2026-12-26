import { DIRECT_PICTURE_TYPICAL_MICROS, type DirectPictureShare } from '@/lib/automation/generalImage/directPicture';
import { priceInCents } from '@/lib/automation/generalImage/money';
import type { MarkMeaning } from '@/lib/automation/generalImage/newPictureRequest';
import type { OnePicture } from './useOnePicture';

/** Words of the send card for one picture. `sendCardOutbound.test.ts` reads `goes` against the request the engine really builds. */
export const ONE_PICTURE_COPY = Object.freeze({
  region: 'Send to Google',
  /** Everything Google reads. `placed`: a mark counts for this request, and its place goes along in words, never as a picture. */
  goes: (share: DirectPictureShare, placed: boolean) =>
    `${share === 'whole-photo' ? 'Your whole photo goes' : 'Only the part around your mark goes'} to Google, with your words${placed ? ' and the place you marked' : ''}.`,
  share: 'What goes to Google',
  shares: { 'whole-photo': 'Whole photo', 'marked-part': 'Only this part' } satisfies Record<DirectPictureShare, string>,
  /** The person chose "Only this part", and it would not be a part any more; the button then names the whole photo. */
  tooLarge: 'Your mark is too large for “Only this part”: with the room around it, that is nearly the whole photo.',
  /** Beside a part that goes because the whole photo cannot. */
  partAlone: 'This photo is too long and narrow to go whole.',
  /** Nothing can go, and what helps. */
  none: {
    small: 'This photo is too small for a picture from Google.',
    long: 'This photo is too long and narrow to go to Google whole. Mark the part to change, and only that part goes.',
    'long-scene': 'A new scene needs the whole photo, and this one is too long and narrow to go to Google. Crop it, then ask again.',
    'long-mark': 'This photo is too long and narrow to go to Google whole, and so is the part around your mark. Mark a smaller part.',
    'see-through': 'Parts of this photo are see-through, and a picture from Google never is, so white could show there. Mark the place to change: well inside the thing itself it works.',
    'see-through-mark': 'Your mark is at a see-through part of this photo. A picture from Google is never see-through, so white would show there.',
    unmarked: 'Google can’t tell which part you mean yet. Click it on the photo, or brush over it.',
  } satisfies Record<NonNullable<OnePicture['none']>, string>,
  finding: 'Finding what you marked…',
  /** The press was for the photo as it was then. */
  photoChanged: 'Your photo changed right after you pressed Send, so nothing was sent. Look at it, then send again.',
  /** What the mark does. */
  mark: {
    'take-out': 'Your mark shows what to take out.',
    'put-here': 'Your mark shows where. What comes there may reach past it.',
    'this-one': 'Your mark shows what to change.',
    limit: 'The picture changes only where you marked.',
    'new-scene': 'A new scene changes the whole photo, not only what you marked.',
    background: 'The whole background changes, not only where you marked.',
  } satisfies Record<MarkMeaning, string>,
  price: `One picture: about ${priceInCents(DIRECT_PICTURE_TYPICAL_MICROS, 'about')}, in about 15 seconds.`,
  hold: (micros: number) => `Up to ${priceInCents(micros)} is set aside until the bill is in.`,
  send: { 'whole-photo': 'Send with photo', 'marked-part': 'Send this part' } satisfies Record<DirectPictureShare, string>,
  /** The press of its own that takes the whole photo while Send alone may not (`DIRECT_PICTURE_WHOLE_PHOTO`). */
  sendWhole: 'Send the whole photo',
  /** A new scene is this one picture or nothing, so where it cannot be asked for, the card says so in place of any button. */
  closed: {
    'other-photo': 'Ask can’t put this into a scene from another photo. Describe the scene in words instead: then Google makes it as one picture.',
    'no-picture': 'A new scene takes one picture from Google. This image engine can’t ask for one now: it needs a Google key, and paid images turned on. Ask can still make the background white or blur it.',
  } satisfies Record<NonNullable<OnePicture['closed']>, string>,
  instead: {
    fill: 'Fill it on this device instead, for free',
    plan: 'Let the planner work on it instead',
  } satisfies Record<NonNullable<OnePicture['instead']>, string>,
  /** The card's quiet way while the picture before it still waits for Keep. */
  back: 'Back to this picture',
  /** "Another one" while the person has paid images turned off. */
  noOther: 'Paid images are off in Preferences, so Ask made no other picture. This one is still here.',
  /** Beside the button for the planner's way after a picture that gave nothing; the button opens that way's own card. */
  longerWay: (perPicture: string) => `A planner can work on it step by step. That takes a few minutes, and each picture it asks for may cost up to ${perPicture}.`,
});
