import type { HandStage } from '@/lib/automation/agent/creativePartner/hand/handWish';
import type { CreativePartnerProviderV1 } from '@/lib/automation/agent/creativePartner/providerTypes';
import type { AskHandEnd } from '@/ui/canvas/agent/askHandSession';

const SERVICE: Readonly<Record<CreativePartnerProviderV1, string>> = { openai: 'OpenAI', gemini: 'Google' };

/** Why a wish done by hand has no new strokes. `not-sent`: the person closed the card. `off`: the photo changed under them, and they wait for that to be undone. `lost`: they are gone. */
export type AskHandEnding = AskHandEnd | 'not-sent' | 'off' | 'lost' | 'left' | 'not-loaded' | 'not-kept';

const ENDED: Readonly<Record<AskHandEnding, (service: string) => string>> = {
  'not-sent': () => 'Nothing was sent.',
  cancelled: () => 'Stopped.',
  left: () => 'Ask stopped when you went to another photo.',
  off: () => 'Your photo changed, so the strokes are off it. Undo that change to get them back, or try again from the photo as it is now.',
  lost: () => 'Your photo changed, so these strokes are gone. Ask again to start from the photo as it is now.',
  'stale-request': () => 'Your photo changed, so Ask stopped. Ask again to start from the photo as it is now.',
  'stale-context': () => 'Your photo changed, so Ask stopped. Ask again to start from the photo as it is now.',
  offline: () => 'You’re offline, so this couldn’t go through. Try again when you’re back.',
  'key-refused': (service) => `${service} didn’t accept your key. Check the key, then try again.`,
  'provider-unavailable': (service) => `Ask can’t reach ${service} without your key. Add the key, then try again.`,
  'permission-required': (service) => `Ask can’t reach ${service} without your key. Add the key, then try again.`,
  busy: (service) => `${service} is taking no more requests from you right now. Try again in a while.`,
  timeout: (service) => `${service} took too long to answer. Try again.`,
  'provider-request-failed': (service) => `${service} couldn’t answer just now. Try again.`,
  'allowance-exhausted': () => 'This took more tries than one Send allows. Send it again to go on.',
  expired: () => 'This took longer than one Send allows. Send it again to go on.',
  'invalid-request': () => 'This photo couldn’t be made ready, so nothing was sent.',
  'invalid-response': (service) => `The answer from ${service} was no use here. Try again, or say where it is in the photo.`,
  useless: (service) => `The answer from ${service} was no use here. Try again, or say where it is in the photo.`,
  unfit: () => 'Strokes can’t do this one.',
  'not-shown': () => 'The strokes couldn’t be shown on this photo. Close other large photos, then try again.',
  'not-loaded': () => 'Ask couldn’t get ready for this. Check your connection, then try again.',
  'not-kept': () => 'The strokes couldn’t be kept. They are still on your photo: try Keep again.',
};

export const ASK_HAND_COPY = Object.freeze({
  /** The card before anything leaves this device. Everything the service gets to see stands in `goes`. */
  card: (provider: CreativePartnerProviderV1) => `Send to ${SERVICE[provider]}`,
  photoAlt: 'The photo that goes',
  goes: (provider: CreativePartnerProviderV1, strokes: boolean) => (strokes
    ? `Your photo and the strokes on it go to ${SERVICE[provider]} with your words so far, then close-ups of them, to place the new strokes and check them.`
    : `Your photo goes to ${SERVICE[provider]} with your words, then close-ups of it, to place the strokes and check them.`),
  /** What one press allows, and who pays. */
  terms: (provider: CreativePartnerProviderV1) => `At most four requests with your own key. ${SERVICE[provider]} may charge you for them.`,
  send: 'Send with photo',
  dont: 'Don’t send',
  quote: (words: string) => `“${words}”`,

  working: { looking: 'Looking at your photo…', placing: 'Making the strokes…', checking: 'Checking how it looks…' } satisfies Record<HandStage, string>,

  /** The lines on the card. */
  lines: 'What was done',
  strength: (say: string) => `Strength of “${say}”`,
  shown: (say: string) => `Show “${say}”`,
  again: 'Try again',
  notQuite: 'Not quite? Say what to change.',
  /** Said instead where light was evened out: a wide soft shadow on a smooth wall does not always go without a trace. */
  faint: 'A soft shadow can leave a trace. Say what to change.',
  /** One short line under strokes when a large heal ran without the on-device fill model. */
  fillModelAsk: (megabytes: number) => `A one-time ${megabytes} MB download can fill this better. Your photo stays on this device.`,
  fillModelDownloading: (percent: number) => `Downloading ${percent}%`,
  fillModelStarting: 'Filling again…',
  fillModelCancel: 'Cancel',
  /** What became of words that only moved the sliders, and of a change that was taken back. */
  turnedDown: 'Turned it down.',
  turnedUp: 'Turned it up.',
  takenBack: 'Undone. These are the strokes from before.',
  more: (first: string, count: number) => `${first} and ${count} more`,
  /** Names the draft, its group of layers and the step in History when the model said nothing usable. */
  name: 'Done by hand',
  canvas: { announceShown: 'The strokes are on the photo.', announceCleared: 'The strokes are off the photo.', visualLabel: 'Draft' },

  ended: (why: AskHandEnding, provider: CreativePartnerProviderV1) => ENDED[why](SERVICE[provider]),
  /** Said when the photo is as it was; a photo that changed says so itself. */
  untouched: 'Your photo is as it was.',
  /** Said when strokes from before are still there. */
  still: 'The strokes on your photo are as they were.',
  /** Another preview took the canvas while the photo itself did not change. */
  replaced: 'Another preview took the photo, so the strokes are off it.',
  /** Words for something else while strokes wait for Keep. */
  strokesFirst: 'Keep or discard the strokes first, then ask for this.',
  /** On the card, while a draft of Ask's own is on the photo. */
  draftFirst: 'Keep or discard the draft on your photo first. Then you can send this.',
});
