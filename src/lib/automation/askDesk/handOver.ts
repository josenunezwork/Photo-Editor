/** What a script checks before a finished picture is handed over: size, shape, ground, count, an empty or untouched picture, and changes nobody asked for. */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import type { Finished } from '@/lib/automation/askLook/look';
import { finishedIn, oneOfMany, tooSmall, type Compare } from '@/lib/automation/askRoad/finishedIn';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { saysItStays } from '@/lib/automation/askRoad/fewerThanAsked';
import { isUntouched } from '@/lib/automation/askRoad/neverOut';
import type { Memory } from '@/lib/automation/askRoad/passes';
import { neededOf } from '@/lib/automation/askRoad/photosOf';
import { NOT_MADE, plainlyNot } from '@/lib/automation/askRoad/plainlyNot';
import { askedOfEye, namesAPlace, thingsOf, unaskedIn, type Unasked } from '@/lib/automation/askRoad/unasked';
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome, ProgramBoxPlace } from '@/lib/automation/programBox/programBox';

import { notAsNamed, type Named } from './asNamed';
import { longerNow, namesASize, toldLonger } from './sidesNow';

const CLEAR = /\b(?:transparent|see-through)\b|\b(?:no|without(?: a)?) background\b/iu, GROUND = /\b(?:(?:back)?ground\b[^.#]{0,30}|on (?!the\b)(?:\p{L}+[ ,]+){1,5}\(?)(#[\da-f]{6})\b/iu;
const EACH = /\b(?:each|every|all|both)\b/iu;
/** “Make it square”, “a square picture”: of the picture, and not “the square box”. */
const SQUARE = /\b(?:make|crop|cut|trim|turn|want|need|have|get)\b[^.!?\n]{0,40}?\b(?:it|them|this|these|all|photos?|pictures?|images?)\b(?: (?:all|both|into|to|a|as|in|be))* square\b(?= *(?:$|[.,;:!?)\n]|(?:and|with|on|for|please|so|but|format|crop|photos?|pictures?|images?)\b))|\bsquare (?:format|crop|photos?|pictures?|images?|version|canvas|post)\b|(?:^|[.,;(] *)square(?= *(?:$|[.,;)]))|\b(?:as a|in a|to) square\b(?= *(?:$|[.,;:!?)]|and\b))/iu;
/** White as the ground itself: “on plain white”, “a white background”; not off white or warm white, no white marble, and not the white ground that is there already. */
const NOT_PURE = '(?<!\\b(?:off|warm|soft|broken|near|nearly|almost|not|antique|cream|creamy|ivory|milky|egg|eggshell|dirty|cold|cool|gr[ae]y|and|or)[ -])', PURE = '(?:(?:plain|pure|clean|solid|simple|bright|all|completely|fully|just)[ -])*';
const WHITE = new RegExp(`\\b(?:on|onto|against|in front of|to|with|have|has|want|need)(?: to)? (?:an? )?${PURE}${NOT_PURE}white(?: (?:back)?ground\\b| backdrop\\b|(?= *(?:$|[.,;:!?)\\n]|(?:and|with|for|please|so|but|like|as|in|at)\\b)))|\\b(?:back)?ground (?:(?:in|is|to|be|should|must|as) )*${PURE}${NOT_PURE}white(?= *(?:$|[.,;:!?)\\n]|(?:and|with|for|please|so|but)\\b))|(?:^|[.,;] *)${PURE}white (?:back)?ground\\b`, 'iu');
/** “crop 5 to 4”, “a 2:1 format”: a pair beside one of these words is a format, and elsewhere a time or a score. */
const PAIR = /\b(?:crop\w*|ratio|format|shape|aspect)\b[^.!?\d\n]{0,24}?(\d{1,2})\s*(?::|to)\s*(\d{1,2})\b(?![:.]\d)|(?<![\d:.])\b(\d{1,2})\s*(?::|to)\s*(\d{1,2})\s+(?:crop|ratio|format|shape|aspect)\b/iu;
/** What the wish says of the picture itself so plainly that it is measured, and nobody has to be asked. Everything else whoever looks reads; a format in numbers is read by `plainlyNot`, too. */
export function namedIn(wish: string): Named {
  const hex = GROUND.exec(wish)?.[1], ground = CLEAR.test(wish) ? 'clear' : hex ? hex.toLowerCase() : WHITE.test(wish) && !/#[\da-f]{6}/iu.test(wish) ? '#ffffff' : undefined;
  const pair = PAIR.exec(wish), sides = pair && [Number(pair[1] ?? pair[3]), Number(pair[2] ?? pair[4])] as const, shape = sides?.[0] && sides[1] ? sides : SQUARE.test(wish) && !/\d{3,5}\s*(?:x|×|by)\s*\d{3,5}/iu.test(wish) ? [1, 1] as const : undefined;
  return { ...(shape ? { shape } : {}), ...(ground ? { ground } : {}) };
}
const AS_NAMED = 'Measured by a program, and certain: it has the shape and the color of the ground that they asked for in so many words, so name no fault in these.';

export interface HandOver { readonly wish: string; readonly files: readonly string[]; readonly photo: (name: string) => Promise<Pixels | null>; readonly lists: string; readonly memory: Memory; readonly compare?: Compare; /** What wrote the words on these pictures. */ readonly program?: string; /** All that was written so far: what of the given files was used. */ readonly programs?: string; /** Results that stand from before and go out with these. */ readonly carried?: ProgramBoxOutcome['results']; /** What was found in the one photo, and where. */ readonly things?: readonly { readonly name: string; readonly box: ProgramBoxPlace }[] }
/** `never`: with this it does not go out at all. */
export interface Fault { readonly name: string; readonly why: string; /** For whoever mends it, and not for the person. */ readonly hint?: string; /** Where in the picture: without it the model looks for it all over. */ readonly at?: Box; readonly never?: true }

export async function faultsIn(outcome: ProgramBoxOutcome, { carried = [], compare, files, lists, memory, photo, program = '', programs = program, things = [], wish }: HandOver): Promise<{ readonly faults: Fault[]; readonly finished: readonly Finished[]; readonly given: readonly Pixels[]; /** The given pictures that need a finished one. */ readonly photos: readonly string[]; /** Those that were most likely only used for the others (photosOf.ts). */ readonly used: readonly string[]; /** What was asked of whoever looks: where nobody answers, the person hears it. */ readonly measured: readonly { readonly name: string; readonly why: string }[] }> {
  const pictures = outcome.results.flatMap((one) => (one.kind === 'picture' ? [one] : [])), asNamed = namedIn(wish), unlike = notAsNamed(asNamed, outcome.results), isAsNamed = !unlike && pictures.length === 1 && (asNamed.shape ?? asNamed.ground) !== undefined, faults: Fault[] = [], known = new Map(await Promise.all(files.filter(isPicture).slice(0, 12).map(async (name) => [name, await photo(name)] as const))), given = [...known.values()].filter((one) => one !== null), { photos, told } = neededOf(files, (name) => known.get(name) ?? null, programs);
  if (unlike) faults.push({ name: pictures[0]?.name ?? '', why: `${unlike[0]!.toUpperCase()}${unlike.slice(1)}.` });
  const stands = carried.flatMap((one) => (one.kind === 'picture' ? [{ name: one.name, now: { width: one.width, height: one.height, data: new Uint8ClampedArray(0) } }] : [])), alone = await finishedIn(outcome, files, photo, lists, compare);
  // Those that stand from before go out with these, so whoever looks must not miss them either.
  const finished = stands.length ? alone.map((one) => ({ ...one, besides: oneOfMany([...alone, ...stands], one.name, files.length) })) : alone;
  // One of several may be right as it was, where the owner is told so. All of them as they were is nothing done.
  const say = outcome.answer?.say ?? '', stays = new Set(photos.length > 1 ? photos.filter((name) => saysItStays(say, name, photos)) : []), all = [...outcome.results, ...carried].filter(({ kind }) => kind === 'picture'), from = sourcesOf(all, photos), isSame = new Set(finished.filter(({ now }) => isUntouched(now, given)).map(({ name }) => name)), isAnyMade = all.some(({ name }) => !isSame.has(name)), toEye = new Map<string, string>(), asked: { readonly name: string; readonly why: string }[] = [];
  for (const one of finished) {
    if (isEmptied(wish, one.now, given)) { faults.push({ name: one.name, why: 'Nothing but an empty ground is left in it.', never: true }); continue; }
    if (isSame.has(one.name)) {
      const source = from(one.name);
      if (!isAnyMade || source === null || !stays.has(source)) faults.push({ name: one.name, why: 'It is the given photo as it was: nothing a person sees was changed.', ...(photos.length > 1 ? { hint: `If that is right for this one, say in \`say\` that ${source ?? 'it'} was left as it was, and why.` } : {}), never: true });
      continue;
    }
    const small = tooSmall(one.now, given, wish);
    if (small) faults.push({ name: one.name, why: small });
    const measured: Unasked[] = [];
    if (given.length === 1 && one.now.width === given[0]!.width && one.now.height === given[0]!.height && !namesAPlace(wish)) {
      const file = files.find(isPicture)!, found = thingsOf(memory, file, given[0]!);
      if (found.things.length) measured.push(...unaskedIn(wish, given[0]!, one.now, { ...found, laid: one.laid, known: things.map((thing) => thing.box) }));
    }
    // Also where the wish names a place: the candle that was to stand lower was not to grow.
    if (given.length === 1 && !namesASize(wish) && !measured.some(({ why }) => / (?:larger|smaller) than in your photo/u.test(why))) for (const { box, name } of things) { const longer = longerNow(given[0]!, one.now, box); if (longer) measured.push({ why: toldLonger(name, longer), box: null }); }
    for (const { box, isFault, why } of measured) if (isFault) faults.push({ name: one.name, why, ...(box ? { at: box } : {}) });
    toEye.set(one.name, [isAsNamed ? AS_NAMED : '', askedOfEye(measured, one.now)].filter(Boolean).join('\n\n'));
    asked.push(...measured.flatMap(({ isFault, why }) => (isFault ? [] : [{ name: one.name, why }])));
  }
  const plain = plainlyNot({ wish, files: photos, program, sizeOf: (name) => known.get(name) ?? null, outcome: { ...outcome, results: [...outcome.results, ...carried] } }).flatMap(({ doubts, name }) => (doubts ?? []).map(({ hint, why }): Fault => (why === NOT_MADE ? { name: '', why: `There is no finished picture of ${name}.` } : { name, why, ...(hint ? { hint } : {}) }))), isMissing = plain.some(({ name }) => !name);
  // A format that is not the one they named was said above already.
  faults.push(...plain.filter(({ name, why }) => !name || why !== faults[0]?.why));
  const made = new Set(all.map(({ name }) => from(name))), left = [...stays].filter((name) => !made.has(name)).length;
  if (!isMissing && photos.length > 1 && EACH.test(wish) && all.length > 1 && all.length + left < photos.length) faults.push({ name: '', why: `They gave ${photos.length.toString()} photos and only ${all.length.toString()} are finished.`, hint: 'If one of them is right as it was, say in `say` which one, and why.' });
  return { faults, finished: finished.map((one) => { const question = toEye.get(one.name); return question ? { ...one, besides: [one.besides, question].filter(Boolean).join('\n\n') } : one; }), given, photos, measured: asked, used: told };
}
