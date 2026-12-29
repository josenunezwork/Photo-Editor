import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';

/**
 * What a sentence means that is said about some photos of a live set only ("Say What to Do with These 19…"). Pure.
 * `wish` drafts them again with a wish of their own, `adjust` changes the drafts they have, `skip` leaves them as they
 * are. Null: the words are for the whole set (Keep, Undo, "all", a photo's number) and go the way they always go.
 */
export type AimedWords = { readonly kind: 'skip' } | { readonly kind: 'cannot' }
  | { readonly kind: 'wish'; readonly wish: AskSetCompiledIntent } | { readonly kind: 'adjust'; readonly words: string; readonly wish: AskSetCompiledIntent };

const FOR_ALL = /^(?:keep (?:all|them|these|it|the (?:set|drafts))|undo\b|stop\b|go on\b)|#\d|\b(?:all (?:of )?(?:the )?(?:photos|pictures|images|drafts)|everything|the (?:whole )?(?:set|project))\b/iu;
const AS_THEY_ARE = /^(?:(?:leave|keep) (?:them|these|those|it|this|the photos?)(?: (?:just|exactly))? (?:as (?:they|it) (?:are|is|were|was)|alone|out|unchanged|the way (?:they|it) (?:are|is))|(?:skip|leave out|ignore) (?:them|these|those|it|this)|(?:do|change) nothing|(?:use|keep) the originals?|don[’']?t (?:change|touch) (?:them|these|those|it|this))$/iu;
const SQUARE = /\bsquare\b/iu;
const OWN_GROUND = /\b(?:keep|leave|with|don[’']?t (?:change|touch)|without (?:changing|touching))\b[^.]*\bbackgrounds?\b/iu;

export function readAimedWords(text: string, count: number): AimedWords | null {
  const said = text.trim().replace(/[.!\s]+$/u, '').replace(/^(?:please\s+|(?:just|only|simply)\s+)+/iu, '').replace(/\s+(?:please|instead|only)$/iu, '');
  if (FOR_ALL.test(said)) return null;
  if (AS_THEY_ARE.test(said)) return { kind: 'skip' };
  const read = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: Math.max(2, count) });
  // On its own background a square is a crop: cutting the product out first is what went wrong with these photos.
  const squareOnly = SQUARE.test(said) && OWN_GROUND.test(said);
  let wish = read(squareOnly ? 'crop them square' : said);
  if (wish?.backgroundFill?.preserveBackground && wish.backgroundFill.frameShape === 'square' && !wish.engineStepWords) wish = read('crop them square');
  if (!wish || wish.engineStepWords || wish.toneMatch !== 'none' || wish.referenceLook || wish.reuseCurrentLook || wish.subjectFilter !== 'all') return { kind: 'cannot' };
  if (wish.backgroundFill || (wish.directAdjustmentWords && setWordsReshapePhotos(wish.directAdjustmentWords))) return { kind: 'wish', wish };
  return wish.directAdjustmentWords ? { kind: 'adjust', words: wish.directAdjustmentWords, wish } : { kind: 'cannot' };
}

const these = (count: number) => count === 1 ? 'this photo' : `these ${count}`;

export const AIMED_COPY = {
  doing: (count: number) => `Making ${these(count)} again…`,
  done: (count: number, toCheck: number) => toCheck === 0 ? `Made ${these(count)} again. ${count === 1 ? 'It is' : 'They are'} ready to keep.`
    : toCheck === count ? `Made ${these(count)} again. ${count === 1 ? 'It still needs' : 'They still need'} a look.`
      : `Made ${these(count)} again: ${count - toCheck} ready, ${toCheck} still to check.`,
  stopped: (done: number, count: number) => `Stopped after ${done} of ${count}.`,
  skipped: (count: number) => `Left ${these(count)} as ${count === 1 ? 'it is' : 'they are'}.`,
  cannot: 'This device can’t do that to these photos. The other drafts are untouched. Try “just crop them square”, “on light gray” or “leave them as they are”.',
  gone: 'These photos are no longer waiting. Choose again on the grid.',
} as const;
