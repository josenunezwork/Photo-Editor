/** What a script checks before a finished picture is handed over: size, shape, ground, count, an empty or untouched picture, and changes nobody asked for. */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import type { Finished } from '@/lib/automation/askLook/look';
import { finishedIn, oneOfMany, tooSmall, type Compare } from '@/lib/automation/askRoad/finishedIn';
import { isEmptied } from '@/lib/automation/askRoad/emptied';
import { saysItStays } from '@/lib/automation/askRoad/fewerThanAsked';
import { isUntouched } from '@/lib/automation/askRoad/neverOut';
import type { Memory } from '@/lib/automation/askRoad/passes';
import { photosOf } from '@/lib/automation/askRoad/photosOf';
import { NOT_MADE, plainlyNot } from '@/lib/automation/askRoad/plainlyNot';
import { askedOfEye, namesAPlace, thingsOf, unaskedIn, type Unasked } from '@/lib/automation/askRoad/unasked';
import { isPicture, sourcesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxOutcome, ProgramBoxPlace } from '@/lib/automation/programBox/programBox';

import { notAsNamed, type Named } from './asNamed';
import { longerNow, namesASize, toldLonger } from './sidesNow';

const CLEAR = /\b(?:transparent|see-through)\b|\b(?:no|without(?: a)?) background\b/iu, GROUND = /\b(?:(?:back)?ground\b[^.#]{0,30}|on (?!the\b)(?:\p{L}+[ ,]+){1,5}\(?)(#[\da-f]{6})\b/iu;
const EACH = /\b(?:each|every|all|both)\b/iu;
/** The ground, where the wish gives it as a number or as none at all. A color in words has many shades, “off white” is not #ffffff, and whoever looks reads it; the format is read by `plainlyNot`. */
export function namedIn(wish: string): Named {
  const hex = GROUND.exec(wish)?.[1], ground = CLEAR.test(wish) ? 'clear' : hex?.toLowerCase();
  return ground ? { ground } : {};
}

const endingOf = (name: string): string => (/\.([^./]+)$/u.exec(name)?.[1] ?? '').toLowerCase().replace(/^jpeg$/u, 'jpg'), stemOf = (name: string): string => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '').toLowerCase();
/** Whether the file is another one though its pixels are the photo's: pressed to be light, in a format or under a name that stands in the wish. Then it is no photo that somebody forgot to change. */
function isOtherFile(wish: string, name: string, source: string | null, quality: number | null): boolean {
  if (quality !== null) return true;
  if (source === null) return false;
  const said = wish.toLowerCase(), ending = endingOf(name), stem = stemOf(name);
  return (ending !== endingOf(source) && (said.split(/[^\p{L}\p{N}]+/u).includes(ending) || (ending === 'jpg' && said.includes('jpeg')))) || (stem.length > 2 && stem !== stemOf(source) && said.includes(stem));
}
const ONLY_FILE = 'Counted by a program: its pixels are those of the given photo, and only the file is another one, by its weight, its format or its name. No picture shows that, so do not say that it is missing. Where they asked for anything that one sees, that was not done: name it.';

export interface HandOver { readonly wish: string; readonly files: readonly string[]; readonly photo: (name: string) => Promise<Pixels | null>; readonly lists: string; readonly memory: Memory; readonly compare?: Compare; /** What wrote the words on these pictures. */ readonly program?: string; /** All that was written so far: what of the given files was used. */ readonly programs?: string; /** Results that stand from before and go out with these. */ readonly carried?: ProgramBoxOutcome['results']; /** What was found in the one photo, and where. */ readonly things?: readonly { readonly name: string; readonly box: ProgramBoxPlace }[] }
/** `never`: with this it does not go out at all. */
export interface Fault { readonly name: string; readonly why: string; /** For whoever mends it, and not for the person. */ readonly hint?: string; /** Where in the picture: without it the model looks for it all over. */ readonly at?: Box; readonly never?: true }

export async function faultsIn(outcome: ProgramBoxOutcome, { carried = [], compare, files, lists, memory, photo, program = '', programs = program, things = [], wish }: HandOver): Promise<{ readonly faults: Fault[]; readonly finished: readonly Finished[]; readonly given: readonly Pixels[]; /** The given pictures that need a finished one. */ readonly photos: readonly string[] }> {
  const pictures = outcome.results.flatMap((one) => (one.kind === 'picture' ? [one] : [])), unlike = notAsNamed(namedIn(wish), outcome.results), faults: Fault[] = [], known = new Map(await Promise.all(files.filter(isPicture).slice(0, 12).map(async (name) => [name, await photo(name)] as const))), given = [...known.values()].filter((one) => one !== null), photos = photosOf(files, (name) => known.get(name) ?? null, programs);
  if (unlike) faults.push({ name: pictures[0]?.name ?? '', why: `${unlike[0]!.toUpperCase()}${unlike.slice(1)}.` });
  const stands = carried.flatMap((one) => (one.kind === 'picture' ? [{ name: one.name, now: { width: one.width, height: one.height, data: new Uint8ClampedArray(0) } }] : [])), alone = await finishedIn(outcome, files, photo, lists, compare);
  // Those that stand from before go out with these, so whoever looks must not miss them either.
  const finished = stands.length ? alone.map((one) => ({ ...one, besides: oneOfMany([...alone, ...stands], one.name, files.length) })) : alone;
  // One of several may be right as it was, where the owner is told so. All of them as they were is nothing done.
  const say = outcome.answer?.say ?? '', stays = new Set(photos.length > 1 ? photos.filter((name) => saysItStays(say, name, photos)) : []), all = [...outcome.results, ...carried].filter(({ kind }) => kind === 'picture'), from = sourcesOf(all, photos), asItWas = finished.filter(({ now }) => isUntouched(now, given)).map(({ name }) => name), otherFile = new Set(asItWas.filter((name) => isOtherFile(wish, name, from(name), pictures.find((one) => one.name === name)?.quality ?? null))), isSame = new Set(asItWas.filter((name) => !otherFile.has(name))), isAnyMade = all.some(({ name }) => !isSame.has(name)), toEye = new Map<string, string>();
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
    toEye.set(one.name, [otherFile.has(one.name) ? ONLY_FILE : '', askedOfEye(measured, one.now)].filter(Boolean).join('\n\n'));
  }
  const plain = plainlyNot({ wish, files: photos, program, sizeOf: (name) => known.get(name) ?? null, outcome: { ...outcome, results: [...outcome.results, ...carried] } }).flatMap(({ doubts, name }) => (doubts ?? []).map(({ hint, why }): Fault => (why === NOT_MADE ? { name: '', why: `There is no finished picture of ${name}.` } : { name, why, ...(hint ? { hint } : {}) }))), isMissing = plain.some(({ name }) => !name);
  faults.push(...plain);
  const made = new Set(all.map(({ name }) => from(name))), left = [...stays].filter((name) => !made.has(name)).length;
  if (!isMissing && photos.length > 1 && EACH.test(wish) && all.length > 1 && all.length + left < photos.length) faults.push({ name: '', why: `They gave ${photos.length.toString()} photos and only ${all.length.toString()} are finished.`, hint: 'If one of them is right as it was, say in `say` which one, and why.' });
  return { faults, finished: finished.map((one) => { const question = toEye.get(one.name); return question ? { ...one, besides: [one.besides, question].filter(Boolean).join('\n\n') } : one; }), given, photos };
}
