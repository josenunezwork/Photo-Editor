import { countNoun } from '@/lib/shell/copyFormat';
import { chooseFirstThree, type FirstThreePhoto, type FirstThreeReason, type SetWishKind, type SmallPicture } from '@/lib/automation/agent/creativePartner/photoSet/chooseFirstThree';
import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';
import type { SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';

/** The longer side a stored small picture is read at. */
const READ_EDGE = 64;

export function setWishKind(intent: AskSetCompiledIntent): SetWishKind {
  const words = intent.directAdjustmentWords ?? '';
  if (intent.backgroundFill || intent.photoFills || intent.subjectFilter !== 'all') return 'background';
  if (words && setWordsReshapePhotos(words)) return 'frame';
  if (intent.referenceLook || intent.photoOperations) return 'match';
  if (/\b(?:bright\w*|light(?:er|en)\w*|exposure up)\b/iu.test(words)) return 'brighter';
  if (/\b(?:dark\w*|dim\w*)\b/iu.test(words)) return 'darker';
  return 'other';
}

/** A photo to choose among: its stored small picture, or for an open photo a way to draw one. */
export interface PhotoToChoose {
  readonly id: string;
  readonly thumbnail: string | null;
  readonly draw?: (maxEdge: number) => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array }>;
}

async function readSmall({ id, thumbnail, draw }: PhotoToChoose): Promise<SmallPicture> {
  const none: SmallPicture = { id, width: 0, height: 0, rgba: null };
  try {
    if (draw) { const { width, height, data } = await draw(READ_EDGE); return { id, width, height, rgba: data }; }
    if (!thumbnail || typeof document === 'undefined') return none;
    const image = new Image();
    image.decoding = 'async';
    image.src = thumbnail;
    await image.decode();
    const scale = Math.min(1, READ_EDGE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale)), height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = Object.assign(document.createElement('canvas'), { width, height }), context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return none;
    // Read only to choose photos: nothing drawn here is shown or stored.
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    return { id, width, height, rgba: context.getImageData(0, 0, width, height).data };
  } catch {
    return none;
  }
}

/** The three of these photos that are changed and shown first. Null once `signal` ended the reading. */
export async function pickFirstThree(photos: readonly PhotoToChoose[], intent: AskSetCompiledIntent, signal: AbortSignal): Promise<readonly FirstThreePhoto[] | null> {
  const small: SmallPicture[] = [];
  for (let at = 0; at < photos.length; at += 12) {
    small.push(...await Promise.all(photos.slice(at, at + 12).map(readSmall)));
    if (signal.aborted) return null;
  }
  return chooseFirstThree(small, setWishKind(intent));
}

/** Words said over the three, with the photos they were for by id: the whole set numbers its photos anew. */
export interface CarriedSetWords {
  readonly words: string;
  readonly only: readonly string[] | null;
  readonly not: readonly string[];
}

export function carrySetWords(log: SetFollowUpLog, idOf: (ordinal: number) => string | null): readonly CarriedSetWords[] {
  const ids = (ordinals: readonly number[]) => ordinals.flatMap(ordinal => idOf(ordinal) ?? []);
  return log.entries.filter(entry => !entry.undone).sort((a, b) => a.seq - b.seq)
    .map(({ target, words, excluded }) => ({ words, only: target === 'all' ? null : ids(target), not: ids(excluded) }));
}

const GOES_ON = /^(?:(?:yes|yep|ok(?:ay)?|good|great|fine|perfect|right|(?:that|this|it|they|these)? ?looks? (?:good|right|great|fine))[,.! ]*)*(?:(?:please )?(?:go on|go ahead|continue|carry on|keep going|proceed|do (?:it|the (?:rest|others?)|them all|all of them|all)|keep (?:it|them|these|all|them all|all three|the three)))?[.! ]*$/iu;
const STOPS = /^(?:stop|cancel|no|never ?mind|forget it|leave (?:it|them)(?: (?:all )?as (?:it is|they are))?)[.! ]*$/iu;

/** What words said over the three mean for the rest, or null where they are a change to the three. */
export function readFirstThreeAnswer(text: string): 'go-on' | 'stop' | null {
  const said = text.trim();
  return !said ? null : STOPS.test(said) ? 'stop' : GOES_ON.test(said) ? 'go-on' : null;
}

const WHY: Readonly<Record<FirstThreeReason, string>> = {
  'unread': 'No small picture to judge it by',
  'busy-background': 'Busy background',
  'dark-background': 'Its background is far from white',
  'near-white': 'Almost white already',
  'like-background': 'Much like its background',
  'fine-parts': 'Thin or loose parts',
  'runs-off': 'Runs off the edge',
  'darkest': 'Among the darkest',
  'brightest': 'Among the brightest',
  'most-color': 'Among the most colorful',
  'least-color': 'Among the least colorful',
  'other-shape': 'Another shape than most',
  'unlike-others': 'Unlike the other two',
};

export const FIRST_THREE_COPY = {
  title: (count: number, total: number) => `First ${count} of ${countNoun(total, 'photo')}`,
  chosen: 'The hardest one, and two that differ most from it. The other photos are untouched.',
  why: ({ reason, hardest }: FirstThreePhoto) => hardest ? `Hardest: ${WHY[reason].charAt(0).toLowerCase()}${WHY[reason].slice(1)}` : WHY[reason],
  before: 'Before',
  after: 'After',
  out: 'Left Out',
  same: 'No Change',
  making: 'Making it…',
  leaveOut: 'Leave Out',
  leaveOutName: (name: string) => `Leave ${name} out`,
  putIn: 'Put Back In',
  putInName: (name: string) => `Put ${name} back in`,
  look: (name: string) => `Look at ${name} at 100%`,
  answered: { 'go-on': 'Going on with the rest.', stop: 'Stopped. No photo was changed.' },
  goOn: 'Go On',
  goOnMeaning: (rest: number) => `Does the other ${rest} too. Nothing is kept until you keep it.`,
  change: 'Change the Wish',
  stop: 'Stop',
  waits: 'The three are still being made',
  restWaits: 'Go On does the rest.',
  reply: (total: number, needsYou: number) => `Here are 3 of the ${countNoun(total, 'photo')}.${needsYou > 0 ? ` ${needsYou === 1 ? 'One needs' : needsYou === 2 ? 'Two need' : 'All three need'} a closer look.` : ''} Go on with the rest?`,
};
