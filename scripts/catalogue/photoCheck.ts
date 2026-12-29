/** What `photos:check` says about a photo, from what `photoCheckMeasure.ts` read in it. A fault is named only where the measure is sure; else a person looks. */
import type { PhotoMeasures } from './photoCheckMeasure';

export type FaultWord = 'damaged' | 'not read' | 'not a photo' | 'twice' | 'blurred' | 'crooked' | 'too dark' | 'too bright' | 'too yellow' | 'too blue' | 'too green' | 'cut off' | 'too small';
export interface Fault {
  readonly word: FaultWord;
  /** False: it may be meant so, a person looks. */
  readonly sure: boolean;
  readonly say: string;
  /** What to do about it; a command where one mends it. */
  readonly mend: string;
  /** Of a crooked photo, positive clockwise. */
  readonly degrees?: number;
}
export type Answer = 'goes as it is' | 'look' | 'not as it is';
export interface PhotoAnswer { readonly answer: Answer; readonly say: string; readonly faults: readonly Fault[]; /** What nothing in the photo tells. */ readonly cannotTell: readonly ('level' | 'cut off')[] }

/** Sharpness of the sharpest things, by the long side at which the photo is seen: 154 shop photos and 50 of them blurred by a known amount. */
const SOFT_AT_1600 = 0.36, SOFT_SMALLER = 0.08 / 600, SOFTEST_SMALL = 0.46, MAYBE_SOFT = 0.06;
/** A shake of so many pixels, read as one. */
const SHAKE = 5, SHAKE_SHARP = 0.5;
/** Degrees. Below the first nobody sees that a photo leans; between the others a lean that only most lines show is worth a look. */
const LEANS = 0.6, MAY_LEAN = [1.2, 7.5] as const;
/** Thousandths of a stop. */
const DARK = 900, MAYBE_DARK = 650;
const BRIGHT = 0.15, BRIGHT_ON_WHITE = 0.3;
/** A page of print: rows of words, one flat tone under them, hardly a color. */
const ROWS = 15, FLAT = 0.5, PALE = 0.04;

const LIGHT = 'Four photos or more on a plain backdrop: catalogue:tone -- --input DIR --out NEW_DIR --assume-srgb --cohere. One photo: set its light in the editor.';
const TAKE_AGAIN = 'Take it again if you can. Sharpening helps a little but does not bring detail back.';
const CAST = { yellow: 'too yellow', blue: 'too blue', green: 'too green' } as const;
export const angleText = (degrees: number) => `${Math.abs(degrees).toFixed(1)} degrees to the ${degrees > 0 ? 'right' : 'left'}`;

export function findFaults(seen: PhotoMeasures, least: number): Fault[] {
  if (seen.poster) return [{ word: 'not a photo', sure: true, say: 'It is a poster or an advertisement, not a photo', mend: 'Leave it out.' }];
  if (seen.page.rows >= ROWS && seen.page.flat >= FLAT && seen.page.color < PALE) return [{ word: 'not a photo', sure: true, say: 'It is a page or a screen with text, not a photo', mend: 'Leave it out.' }];
  const faults: Fault[] = [], add = (word: FaultWord, sure: boolean, say: string, mend: string, degrees?: number) => { faults.push({ word, sure, say, mend, ...(degrees === undefined ? {} : { degrees }) }); };
  const { blur, lean, sharpness } = seen, soft = Math.min(SOFTEST_SMALL, SOFT_AT_1600 + (1600 - seen.shown) * SOFT_SMALLER);
  if (sharpness !== null) {
    const shaken = typeof blur !== 'string' && blur.kind === 'smear' && blur.length >= SHAKE && sharpness < SHAKE_SHARP;
    if (sharpness < soft || shaken) add('blurred', true, shaken ? 'It is blurred: something moved' : 'It is blurred', TAKE_AGAIN);
    else if (sharpness < soft + MAYBE_SOFT && blur !== 'sharp') add('blurred', false, 'It may be a little blurred', TAKE_AGAIN);
  }
  const degrees = lean.degrees === null ? 0 : Math.round(lean.degrees * 10) / 10;
  if (lean.sure && Math.abs(degrees) >= LEANS) add('crooked', true, `It leans ${angleText(degrees)}`, 'Run this check again with --straighten.', degrees);
  else if (!lean.sure && Math.abs(degrees) >= MAY_LEAN[0] && Math.abs(degrees) <= MAY_LEAN[1]) add('crooked', false, `It may lean about ${angleText(degrees)}, or the thing in it does`, 'Turn it by hand: editor.image.rotate-by-angle.', degrees);
  if (seen.missing >= MAYBE_DARK) add('too dark', seen.missing >= DARK, seen.missing >= DARK ? 'It is too dark' : 'It may be a little dark', LIGHT);
  if (seen.tooLight) add('too bright', seen.cutOffShare >= BRIGHT, seen.cutOffShare >= BRIGHT ? 'It is too bright: its light parts are plain white' : 'It may be too bright', LIGHT);
  else if (seen.onWhite && !seen.plain && !seen.cutout && seen.cutOffShare >= BRIGHT_ON_WHITE) add('too bright', false, 'It may be too bright: much of it is plain white', LIGHT);
  // A cream wall and a cream light look the same: only a plain backdrop tells them apart.
  if (seen.cast) add(CAST[seen.cast], seen.plain, seen.plain ? `The light in it is ${CAST[seen.cast]}` : `The light in it may be ${CAST[seen.cast]}`, LIGHT);
  // The backdrop says that something leaves the photo, the object model whether it is the thing itself: a lamp's cord may.
  const leaves = seen.cropped && seen.touches !== false, cut = leaves && seen.touches === true && seen.runsOut === true;
  if (seen.runsOut || leaves && typeof seen.runsOut !== 'boolean') add('cut off', cut, cut ? 'Something in it is cut off by the edge' : 'Something in it may be cut off by the edge', 'The missing part is not in the photo. Take it again with space around the product.');
  if (Math.max(seen.width, seen.height) < least) add('too small', true, `It is too small: ${String(seen.width)} x ${String(seen.height)} pixels, and you asked for ${String(least)}`, 'Ask for the original file. Enlarging does not bring detail back.');
  return faults;
}

/** The same photo again, though smaller or saved once more. Two bottles on one stand with other labels differ by 0.8 and 14. */
const SAME_MEAN = 0.6, SAME_MOST = 5, SAME_SHAPE = 0.02;
type Known = Readonly<{ photo: string; sha256: string; measures?: PhotoMeasures }>;
function isSame(a: Known, b: Known): boolean {
  if (a.sha256 === b.sha256) return true;
  if (!a.measures || !b.measures || Math.abs(Math.log(a.measures.width / a.measures.height * b.measures.height / b.measures.width)) > SAME_SHAPE) return false;
  const off = a.measures.print.map((tone, i) => Math.abs(tone - b.measures!.print[i]!));
  return Math.max(...off) <= SAME_MOST && off.reduce((sum, one) => sum + one, 0) / off.length <= SAME_MEAN;
}
/** For each photo that is there already, the one to keep: the larger, or the first by name. */
export function findTwice(photos: readonly Known[]): Map<string, string> {
  const twice = new Map<string, string>(), kept: Known[] = [], size = ({ measures }: Known) => (measures ? measures.width * measures.height : 0);
  for (const one of [...photos].sort((a, b) => size(b) - size(a) || (a.photo < b.photo ? -1 : 1))) {
    const first = kept.find((other) => isSame(other, one));
    if (first) twice.set(one.photo, first.photo); else kept.push(one);
  }
  return twice;
}

/** Reasons of the decoder that say the file is broken; the others say that this computer has no way to read it. */
const BROKEN = /^(?:decode-failed|jpeg-no-frame-header|png-no-ihdr|unsupported-format|photo-unsafe: This [A-Z]+ is damaged)/u;
const PLAINLY: readonly (readonly [RegExp, string])[] = [[/^too-large/u, 'it has more than 64 million pixels'], [/^cmyk/u, 'it is in printing colors (CMYK)']];

/** What a photo gets that left the folder while the check ran. */
const GONE = /^ENOENT/u;

/** `same`: the photo it repeats. `turned`: by how much it leaned before it was made straight. */
export function answerPhoto(read: { readonly measures: PhotoMeasures } | { readonly unread: string }, least: number, { same, turned }: { readonly same?: string | undefined; readonly turned?: number | undefined } = {}): PhotoAnswer {
  const faults: Fault[] = same === undefined ? [] : [{ word: 'twice', sure: true, say: `It is the same photo as ${same}`, mend: 'Leave one of the two out.' }];
  const measures = 'measures' in read ? read.measures : null;
  if (measures) faults.push(...findFaults(measures, least).filter(({ word }) => turned === undefined || word !== 'crooked'));
  else if ('unread' in read && GONE.test(read.unread)) faults.push({ word: 'not read', sure: false, say: 'It is no longer in the folder', mend: 'It was moved, renamed or deleted while the check ran. Check the folder again.' });
  else if ('unread' in read && !BROKEN.test(read.unread)) faults.push({ word: 'not read', sure: false, say: `This check cannot open it: ${PLAINLY.find(([reason]) => reason.test(read.unread))?.[1] ?? read.unread}`, mend: 'Save it as a JPEG or PNG and check that.' });
  else faults.push({ word: 'damaged', sure: true, say: 'The file cannot be read as a photo; it may be damaged', mend: 'Ask for the file again.' });
  const answer: Answer = faults.length === 0 ? 'goes as it is' : faults.some(({ sure }) => sure) ? 'not as it is' : 'look';
  const cannotTell = measures && !faults.some(({ word }) => word === 'not a photo') ? [...(measures.lean.degrees === null ? ['level'] as const : []), ...(measures.plain || measures.cutout || typeof measures.runsOut === 'boolean' ? [] : ['cut off'] as const)] : [];
  const said = [...(turned === undefined ? [] : [`It leaned ${angleText(turned)} and is straight now`]), ...faults.map(({ say }) => say)].join('. ');
  return { answer, say: said ? `${answer === 'look' ? 'Look at this one. ' : ''}${said}.` : 'Goes as it is.', faults, cannotTell };
}
