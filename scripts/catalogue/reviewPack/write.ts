import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { batchRead, missing, refuseHeldOutPath } from '../batchJournal';
import { canonical, hash } from '../identity';
import { inside, json, outputPath } from '../storage';
import { agentIsDone, looksAt, MOST_LOOKS, readRounds, standingAnswers, type Standing } from './accepted';
import { COMMONEST, FAULTS, isLeftover, seeded, shuffled, withFault, type Fault } from './faults';
import { canShowAt, packJpeg, pictureReader, type Raster, type Size } from './picture';
import type { ReviewCandidate, ReviewPhoto, ReviewRun } from './runs';
import { AGENTS_MAY_ACCEPT, NOTICE, PERSON_ONLY } from './trust';
import { whyWithoutPicture, type WithoutPicture } from './noPicture';
import { readTruths, saveTruth, type PackTruth, type TruthItem } from './truth';

/** Checks per pack: "more than one faulty" says little about a handful of pictures and is far too strict on hundreds, so a large batch gets further packs. */
export const PACK_PHOTOS = 60;
const CHECKS = 9;
export const FEWEST_CHECKS = 6;
const CLEAN = 2;
/** Of the faulty ones, how many show something left over from the photo, and how few a pack may have: most stuck pictures fail that way. */
const LEFTOVER = 4;
const FEWEST_LEFTOVER = 2;
/** The one date of every file and folder in a pack, so that none tells when it was made. */
const FILE_DATE = new Date(Date.UTC(2020, 0, 1));

export const ANSWERS_SCHEMA = 'review-answers-v1';
/** The reviewer's method, word for word as it was tested, and its digest. A changed word is another reviewer and needs a new test. */
export const METHOD_SHA256 = '31e26c94da5243ad924092ad759a4cc05c7ad6e435a495526617ce40637d4add';
async function readMethodText(): Promise<Uint8Array> {
  const text = await readFile(new URL('./method.txt', import.meta.url));
  if (hash(text) !== METHOD_SHA256) throw new Error('The review method is not the text that was tested. No pack was written.');
  return text;
}

export interface ReviewPackResult {
  readonly notice: string;
  /** Null when there was nothing to pack. */
  readonly dir: string | null;
  readonly pack?: string;
  readonly items: number;
  readonly pictures: number;
  readonly bytes: number;
  /** False when too few Ready pictures were left for the hidden checks: then an agent can only suggest. */
  readonly checked: boolean;
  /** Stuck photos that are not in the pack, by why. */
  readonly leftOut: { readonly personOrRoom: number; readonly noPicture: number; readonly unreadable: number; readonly lookedAtTwice: number; readonly seenByAgent: number; readonly nextPack: number };
  /** The stuck photos nothing was made for, by reason, and what to do about each. */
  readonly withoutPicture: readonly WithoutPicture[];
  /** An agent's answers to this pack could not count: it has seen every photo, or failed the checks of this run. */
  readonly personOnly: boolean;
}

/** Refuses a place where the pack could overwrite or end up among the photos. Run it before the batch. */
export async function packFolder(dir: string, apart: readonly string[]): Promise<string> {
  const path = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(dir))));
  for (const other of apart) {
    const root = await outputPath(resolve(other));
    if (inside(root, path) || inside(path, root)) throw new Error('--review-pack needs a folder outside --in and --out.');
  }
  const info = await lstat(path).catch(error => { if (missing(error)) return null; throw error; });
  if (info && (!info.isDirectory() || (await readdir(path)).length > 0)) throw new Error('--review-pack needs a new or empty folder: ' + path);
  return path;
}

interface Planned { readonly photo: ReviewPhoto; readonly candidates: readonly ReviewCandidate[] }

/**
 * Suggested ones first, then the ones held only because the tool was not sure, then the rest; seen ones without a pick last.
 * Within each group the seed decides: in the order of the names, a check would stand between strangers. An agent gets only
 * what it can still answer.
 */
function choose(run: ReviewRun, seed: string, rounds: Awaited<ReturnType<typeof readRounds>>, standing: ReadonlyMap<string, Standing>, forAgent: boolean) {
  const failed = rounds.some(round => round.effect === 'check-failed');
  const left = { personOrRoom: 0, noPicture: 0, unreadable: 0, lookedAtTwice: 0, seenByAgent: 0, nextPack: 0 };
  const chosen: (Planned & { readonly rank: number; readonly place: string; readonly agentDone: boolean })[] = [], without: ReviewPhoto[] = [];
  for (const photo of run.photos) {
    const answer = standing.get(photo.source);
    if (photo.state !== 'stuck' || photo.answeredOnPage || answer?.state === 'accepted') continue;
    const { looks } = looksAt(photo, rounds), agentDone = failed || agentIsDone(photo, photo.candidates.map(({ picture }) => picture.sha256), rounds);
    if (photo.personOrRoom) left.personOrRoom++;
    else if (!photo.candidates.length || !photo.sourceSha256) { left.noPicture++; without.push(photo); }
    else if (looks >= MOST_LOOKS) left.lookedAtTwice++;
    else if (forAgent && agentDone) left.seenByAgent++;
    else {
      const first = answer && canonical(answer.files);
      const candidates = first ? [...photo.candidates].sort((a, b) => Number(canonical(b.files) === first) - Number(canonical(a.files) === first)) : photo.candidates;
      chosen.push({ photo, candidates, agentDone, place: hash(`${seed}:${photo.source}`), rank: answer ? 0 : looks ? 3 : photo.onlyUnsure ? 1 : 2 });
    }
  }
  chosen.sort((a, b) => a.rank - b.rank || (a.place < b.place ? -1 : 1));
  return { chosen, left, withoutPicture: whyWithoutPicture(without) };
}

interface Drawn { readonly source: string; readonly sourceSha256: string; readonly photo: Raster; readonly check?: 'clean' | 'faulty';
  readonly candidates: readonly { readonly raster: Raster; readonly from: ReviewCandidate; readonly fault?: Fault }[] }

/** An item as the pack will hold it: only its JPEGs, so that a full pack fits in memory. */
interface Packed extends Omit<TruthItem, 'item'> { readonly pictures: readonly Uint8Array[] }
function packed({ source, sourceSha256, photo, check, candidates }: Drawn): Packed {
  const first = packJpeg(photo), rest = candidates.map(({ raster }) => packJpeg(raster));
  return { source, sourceSha256, photo: hash(first), ...(check ? { check } : {}), pictures: [first, ...rest],
    candidates: candidates.map(({ from, fault }, index) => ({ shown: hash(rest[index]!), files: from.files, picture: from.picture.sha256, ...(fault ? { fault } : {}) })) };
}

/**
 * Writes one pack for a finished run, under its lock. The same run gives the same pack until somebody answers it.
 * `forAgent`: an agent asked for it, so photos it can no longer answer are not sent to its provider again.
 */
export async function writeReviewPack(run: ReviewRun, dir: string, showsPerson: (photo: ReviewPhoto) => Promise<boolean>, log: (line: string) => void, forAgent = false): Promise<ReviewPackResult> {
  const rounds = await readRounds(run.root), truths = await readTruths(run.root);
  const answered = new Set(rounds.map(({ pack }) => pack)), last = truths.at(-1), open = last && !answered.has(last.pack) ? last : null;
  // A second draw of the checks would let a reviewer compare two packs and see which items changed.
  const seed = open?.seed ?? randomBytes(16).toString('hex'), random = seeded(seed), reader = pictureReader();
  const { chosen, left, withoutPicture } = choose(run, seed, rounds, await standingAnswers(run, rounds), forAgent);
  if (chosen.length) log(`Review pack: looking for people in ${chosen.length > PACK_PHOTOS ? 'at least ' : ''}${Math.min(chosen.length, PACK_PHOTOS)} stuck photo(s) first, on this device.`);
  const now: (typeof chosen)[number][] = [];
  for (const planned of chosen) {
    if (now.length === PACK_PHOTOS) left.nextPack++;
    else if (await showsPerson(planned.photo)) left.personOrRoom++;
    else now.push(planned);
  }
  const personOnly = now.every(({ agentDone }) => agentDone);
  const nothing = { notice: NOTICE, dir: null, items: 0, pictures: 0, bytes: 0, checked: false, leftOut: left, withoutPicture, personOnly };
  if (!now.length) return nothing;
  const method = await readMethodText();

  const bytesOf = (path: string, sha256: string) => batchRead(path).then(bytes => hash(bytes) === sha256 ? bytes : null, () => null);
  const read = async (path: string, sha256: string, edge?: number) => {
    const bytes = await bytesOf(path, sha256);
    return bytes && reader.read(bytes, edge).catch(() => null);
  };
  const pictureOf = (photo: ReviewPhoto, { picture }: ReviewCandidate) => [join(photo.folder, picture.path), picture.sha256] as const;
  const draw = async ({ photo, candidates }: Planned, size?: Size): Promise<Drawn | null> => {
    const original = await read(photo.original, photo.sourceSha256!);
    const pictures = [];
    for (const from of original ? candidates : []) {
      const raster = await read(...pictureOf(photo, from), size && Math.max(size.width, size.height));
      if (raster) pictures.push({ raster, from });
    }
    return original && pictures.length ? { source: photo.source, sourceSha256: photo.sourceSha256!, photo: original, candidates: pictures } : null;
  };

  const stuck: Packed[] = [], shapes: Shape[] = [];
  let checks: Packed[] = [];
  try {
    for (const planned of now) {
      const drawn = await draw(planned);
      if (!drawn) { left.unreadable++; continue; }
      const { width, height } = drawn.candidates[0]!.raster;
      shapes.push({ width, height, candidates: drawn.candidates.length });
      stuck.push(packed(drawn));
    }
    if (!stuck.length) return nothing;
    // Every photo of this pack, and every one a reviewer saw in an earlier one: seen twice, it would name itself.
    const seen = new Set([...now.map(({ photo }) => photo.sourceSha256!), ...truths.flatMap(truth => truth.items.filter(item => !item.check || truth.seed !== seed || answered.has(truth.pack)).map(item => item.sourceSha256))]);
    checks = await drawChecks(run, shapes, seen, {
      fits: async (photo, size) => { const bytes = await bytesOf(...pictureOf(photo, photo.candidates[0]!)); return bytes !== null && canShowAt(bytes, size); },
      // A release has looked for people in every Ready photo already. A saved Look has not, nor has anything in a stuck one.
      draw: async (photo, size) => (run.kind === 'look' || photo.state === 'stuck') && await showsPerson(photo) ? null : draw({ photo, candidates: photo.candidates }, size),
    }, random);
  } finally { await reader.close(); }
  const checked = checks.length >= FEWEST_CHECKS;
  const contents = mixed(stuck, checks, random);

  // Nothing is written before everything is drawn, or the time between two folders would name the checks.
  const items = contents.map(({ pictures: _, ...item }, index): TruthItem => ({ item: String(index + 1).padStart(3, '0'), ...item }));
  // With its number: two packs with the same pictures and no checks would otherwise share one name, and one folder's answers.
  const idOf = (number: number) => hash(canonical([number, items.map(({ item, photo, candidates }) => [item, photo, candidates.map(({ shown }) => shown)])])).slice(0, 32);
  const again = open && !open.changed && idOf(open.number) === open.pack ? open : null, number = again?.number ?? (last?.number ?? 0) + 1, pack = idOf(number);
  const texts = [
    ['method.txt', method],
    ['0-READ-FIRST.txt', howTo(pack, run.kind, personOnly)],
    // Last: a pack that was stopped half way has no list, so nobody can answer it.
    ['list.json', json({ notice: NOTICE, schema: 'review-pack-v1', pack, method: 'method.txt',
      answers: { candidate: 'the number of the candidate to publish, such as "1"', keep: 'publish none; the photo is better left as it is', none: 'publish none', unsure: 'cannot tell' },
      items: items.map(({ item, candidates }) => ({ item, photo: `${item}/photo.jpg`, candidates: candidates.map((_, index) => `${item}/${index + 1}.jpg`) })) })],
  ] as const;
  const files: (readonly [string, string | Uint8Array])[] = [
    ...contents.flatMap(({ pictures }, index) => pictures.map((bytes, at) => [`${items[index]!.item}/${at || 'photo'}.jpg`, bytes] as const)),
    ...texts,
  ];
  const bytes = files.reduce((sum, [, content]) => sum + Buffer.byteLength(content), 0);
  log(`Review pack: writing ${(bytes / 1e6).toFixed(1)} MB to ${dir}`);
  await saveTruth(run.root, { number, pack, seed, dirs: [...(again?.dirs ?? []).filter(({ path }) => path !== dir), { path: dir, texts: Object.fromEntries(texts.map(([name, text]) => [name, hash(text)])) }], items });
  await mkdir(dir, { recursive: true });
  for (const { item } of items) await mkdir(join(dir, item));
  for (const [path, content] of files) await writeFile(join(dir, path), content, { flag: 'wx' });
  // Folders after what is in them, and the pack itself last: writing into a folder changes its date.
  for (const path of [...files.map(([name]) => name), ...items.map(({ item }) => item), '.']) await utimes(join(dir, path), FILE_DATE, FILE_DATE);
  return { notice: NOTICE, dir, pack, items: items.length, pictures: files.length - texts.length, bytes, checked, leftOut: left, withoutPicture, personOnly };
}

/** `list` in its own order, with the others at places where any is as likely as any other. Spread evenly, two checks would never stand side by side. */
export function mixed<T>(list: readonly T[], others: readonly T[], random: () => number): T[] {
  const all = Array.from({ length: list.length + others.length }, (_, place) => place), places = new Set(shuffled(all, random).slice(0, others.length));
  let own = 0, other = 0;
  return all.map(place => places.has(place) ? others[other++]! : list[own++]!);
}

/** What a reviewer sees of a stuck item before looking at the picture itself: how many there are, and how large. */
interface Shape extends Size { readonly candidates: number }

/**
 * The hidden checks: a few pictures that are fit to publish, and others with a fault. None when there are too few to say
 * anything. Each takes the shape of a stuck item drawn by lot, or a picture of 1,000 px among those of 1,200 would be
 * one. When no Ready picture is large enough for a shape there is no check for it, and never one of another size.
 */
async function drawChecks(run: ReviewRun, shapes: readonly Shape[], seen: Set<string>, { fits, draw }: {
  readonly fits: (photo: ReviewPhoto, size: Size) => Promise<boolean>; readonly draw: (photo: ReviewPhoto, size: Size) => Promise<Drawn | null>;
}, random: () => number): Promise<Packed[]> {
  const pool = shuffled(run.photos.filter(photo => {
    const usable = photo.answeredOnPage ? photo.answeredOnPage === 'accept' : photo.state === 'ready';
    if (!usable || photo.personOrRoom || !photo.sourceSha256 || !photo.candidates.length || seen.has(photo.sourceSha256)) return false;
    seen.add(photo.sourceSha256);
    return true;
  }), random);
  if (pool.length < FEWEST_CHECKS) return [];
  const kinds = new Map<Fault, number>(), used = (fault: Fault) => kinds.get(fault) ?? 0;
  const spoil = (drawn: Drawn, check: 'clean' | 'faulty', leftover: boolean, wanted: number): Packed | null => {
    const whole = drawn.candidates[0]!, made: Drawn['candidates'][number][] = check === 'clean' ? [whole] : [];
    // The wanted sort first, of those the rarest so far, and the commonest leftover before the others: no pack goes without it.
    for (const fault of shuffled(FAULTS, random).sort((a, b) => Number(isLeftover(b) === leftover) - Number(isLeftover(a) === leftover) || used(a) - used(b) || Number(b === COMMONEST) - Number(a === COMMONEST))) {
      if (made.length >= wanted) break;
      const raster = withFault(whole.raster, drawn.photo, fault, random);
      if (raster) made.push({ raster, from: whole.from, fault });
    }
    const [first] = made;
    if (!first) return null;
    if (first.fault) kinds.set(first.fault, used(first.fault) + 1);
    return packed({ ...drawn, check, candidates: shuffled(made, random) });
  };
  const next = async (check: 'clean' | 'faulty', leftover: boolean): Promise<Packed | null> => {
    const shape = shapes[Math.floor(random() * shapes.length)]!;
    for (const photo of check === 'clean' ? pool.filter(item => item.answeredOnPage || item.sound) : [...pool]) {
      if (!await fits(photo, shape)) continue;
      pool.splice(pool.indexOf(photo), 1);
      const drawn = await draw(photo, shape), made = drawn && spoil(drawn, check, leftover, shape.candidates);
      if (made) return made;
    }
    return null;
  };
  const checks: Packed[] = [];
  for (let index = 0; index < CHECKS; index++) { const made = await next(index < CLEAN ? 'clean' : 'faulty', index < CLEAN + LEFTOVER); if (made) checks.push(made); }
  const leftovers = checks.filter(({ check, candidates }) => check === 'faulty' && candidates.every(({ fault }) => fault && isLeftover(fault))).length;
  return checks.length >= FEWEST_CHECKS && leftovers >= FEWEST_LEFTOVER && kinds.has(COMMONEST) && checks.some(({ check }) => check === 'clean') ? shuffled(checks, random) : [];
}

const howTo = (pack: string, kind: ReviewRun['kind'], personOnly: boolean) => {
  const command = `npm run ${kind === 'release' ? 'catalogue:release --' : 'method -- run'} --out "RUN" --answers "FILE"`;
  return `${NOTICE}${personOnly ? '\n' + PERSON_ONLY : ''}

What this is: photos the batch could not finish by itself, each with one or more pictures to choose from.
Every folder has photo.jpg, the original, and 1.jpg, 2.jpg and so on, the candidates. list.json lists them.

1. Read method.txt and judge every item by it. Every candidate is shown framed as it would be delivered.
2. Look at each item once. Some items are checks whose answer is already known. If too many of those are answered
   wrong, none of your picks count.
3. Write a file like this one, with every item in it:

{ "schema": "${ANSWERS_SCHEMA}", "pack": "${pack}",
  "answers": { "001": "1", "002": "none", "003": "keep", "004": "unsure" } }

   "1" publishes candidate 1. "none" and "keep" publish nothing; "keep" also says that the photo is better left as it
   is. "unsure" leaves the photo for a person. An agent has to answer every item, or nothing is recorded.
4. Record it with one of these commands and no other flags. RUN is the --out folder of the command that made this pack,
   FILE is the file from step 3.

   An agent, with its own name and what the owner told it:
   ${command} --reviewer "YOUR NAME" --owner-said "THE OWNER'S WORDS"

   A person, at a terminal:
   ${command} --reviewer "YOUR NAME" --person

   ${AGENTS_MAY_ACCEPT ? 'An agent\'s picks count only if it does well enough on the checks.' : 'For now an agent\'s picks are only suggestions: a person has to accept.'}
   Answer only from what you see in this folder, and leave it as it is until the answers are recorded.
`;
};

export type { PackTruth };
