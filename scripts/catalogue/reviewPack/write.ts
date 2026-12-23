import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { batchRead, missing, refuseHeldOutPath } from '../batchJournal';
import { canonical, hash } from '../identity';
import { inside, json, outputPath } from '../storage';
import { agentIsDone, looksAt, MOST_LOOKS, readRounds, standingAnswers, type Standing } from './accepted';
import { FAULTS, seeded, shuffled, withFault, type Fault } from './faults';
import { packJpeg, pictureReader, type Raster } from './picture';
import type { ReviewCandidate, ReviewPhoto, ReviewRun } from './runs';
import { AGENTS_MAY_ACCEPT, NOTICE, PERSON_ONLY } from './trust';
import { readTruths, saveTruth, type PackTruth, type TruthItem } from './truth';

/** Checks per pack: "more than one faulty" says little about a handful of pictures and is far too strict on hundreds, so a large batch gets further packs. */
export const PACK_PHOTOS = 60;
const CHECKS = 8;
export const FEWEST_CHECKS = 6;
const CLEAN = 2;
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

/** Suggested ones first, then the ones held only because the tool was not sure, then the rest; seen ones without a pick last. An agent gets only what it can still answer. */
function choose(run: ReviewRun, rounds: Awaited<ReturnType<typeof readRounds>>, standing: ReadonlyMap<string, Standing>, forAgent: boolean) {
  const failed = rounds.some(round => round.effect === 'check-failed');
  const left = { personOrRoom: 0, noPicture: 0, unreadable: 0, lookedAtTwice: 0, seenByAgent: 0, nextPack: 0 };
  const chosen: (Planned & { readonly rank: number; readonly agentDone: boolean })[] = [];
  for (const photo of run.photos) {
    const answer = standing.get(photo.source);
    if (photo.state !== 'stuck' || photo.answeredOnPage || answer?.state === 'accepted') continue;
    const { looks } = looksAt(photo, rounds), agentDone = failed || agentIsDone(photo, photo.candidates.map(({ picture }) => picture.sha256), rounds);
    if (photo.personOrRoom) left.personOrRoom++;
    else if (!photo.candidates.length || !photo.sourceSha256) left.noPicture++;
    else if (looks >= MOST_LOOKS) left.lookedAtTwice++;
    else if (forAgent && agentDone) left.seenByAgent++;
    else {
      const first = answer && canonical(answer.files);
      const candidates = first ? [...photo.candidates].sort((a, b) => Number(canonical(b.files) === first) - Number(canonical(a.files) === first)) : photo.candidates;
      chosen.push({ photo, candidates, agentDone, rank: answer ? 0 : looks ? 3 : photo.onlyUnsure ? 1 : 2 });
    }
  }
  chosen.sort((a, b) => a.rank - b.rank || (a.photo.source < b.photo.source ? -1 : 1));
  return { chosen, left };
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
  const last = truths.at(-1), open = last && !rounds.some(round => round.pack === last.pack) ? last : null;
  const { chosen, left } = choose(run, rounds, await standingAnswers(run, rounds), forAgent);
  if (chosen.length) log(`Review pack: looking for people in ${chosen.length > PACK_PHOTOS ? 'at least ' : ''}${Math.min(chosen.length, PACK_PHOTOS)} stuck photo(s) first, on this device.`);
  const now: (typeof chosen)[number][] = [];
  for (const planned of chosen) {
    if (now.length === PACK_PHOTOS) left.nextPack++;
    else if (await showsPerson(planned.photo)) left.personOrRoom++;
    else now.push(planned);
  }
  const personOnly = now.every(({ agentDone }) => agentDone);
  const nothing = { notice: NOTICE, dir: null, items: 0, pictures: 0, bytes: 0, checked: false, leftOut: left, personOnly };
  if (!now.length) return nothing;
  const method = await readMethodText();

  // A second draw of the checks would let a reviewer compare two packs and see which items changed.
  const seed = open?.seed ?? randomBytes(16).toString('hex'), random = seeded(seed), reader = pictureReader();
  const read = async (path: string, sha256: string) => {
    const bytes = await batchRead(path).catch(() => null);
    return bytes && hash(bytes) === sha256 ? reader.read(bytes).catch(() => null) : null;
  };
  const draw = async ({ photo, candidates }: Planned): Promise<Drawn | null> => {
    const original = await read(photo.original, photo.sourceSha256!);
    const pictures = [];
    for (const from of original ? candidates : []) {
      const raster = await read(join(photo.folder, from.picture.path), from.picture.sha256);
      if (raster) pictures.push({ raster, from });
    }
    return original && pictures.length ? { source: photo.source, sourceSha256: photo.sourceSha256!, photo: original, candidates: pictures } : null;
  };

  const contents: Packed[] = [];
  let checked: boolean;
  try {
    const checks = await drawChecks(run, now, new Set(truths.filter(truth => truth !== open).flatMap(truth => truth.items.filter(item => item.check).map(item => item.sourceSha256))),
      // A release has looked for people in every Ready photo already; a saved Look has not.
      async planned => run.kind === 'look' && await showsPerson(planned.photo) ? null : draw(planned), random);
    checked = checks.length >= FEWEST_CHECKS;
    // One check in each of as many equal parts of the list, so none of them stands at an end by rule.
    const part = now.length / Math.max(1, checks.length), places = checks.map((_, index) => Math.floor((index + random()) * part));
    for (const [index, planned] of now.entries()) {
      for (const [at, check] of checks.entries()) if (places[at] === index) contents.push(packed(check));
      const drawn = await draw(planned);
      if (drawn) contents.push(packed(drawn)); else left.unreadable++;
    }
  } finally { await reader.close(); }
  if (left.unreadable === now.length) return nothing;

  // Nothing is written before everything is drawn: the checks are drawn first, so the time between two folders would name them.
  const items = contents.map(({ pictures: _, ...item }, index): TruthItem => ({ item: String(index + 1).padStart(3, '0'), ...item }));
  // With its number: two packs with the same pictures and no checks would otherwise share one name, and one folder's answers.
  const idOf = (number: number) => hash(canonical([number, items.map(({ item, photo, candidates }) => [item, photo, candidates.map(({ shown }) => shown)])])).slice(0, 32);
  const again = open && idOf(open.number) === open.pack ? open : null, number = again?.number ?? (last?.number ?? 0) + 1, pack = idOf(number);
  const files: (readonly [string, string | Uint8Array])[] = [
    ...contents.flatMap(({ pictures }, index) => pictures.map((bytes, at) => [`${items[index]!.item}/${at || 'photo'}.jpg`, bytes] as const)),
    ['method.txt', method],
    ['0-READ-FIRST.txt', howTo(pack, run.kind, personOnly)],
    // Last: a pack that was stopped half way has no list, so nobody can answer it.
    ['list.json', json({ notice: NOTICE, schema: 'review-pack-v1', pack, method: 'method.txt',
      answers: { candidate: 'the number of the candidate to publish, such as "1"', keep: 'publish none; the photo is better left as it is', none: 'publish none', unsure: 'cannot tell' },
      items: items.map(({ item, candidates }) => ({ item, photo: `${item}/photo.jpg`, candidates: candidates.map((_, index) => `${item}/${index + 1}.jpg`) })) })],
  ];
  const bytes = files.reduce((sum, [, content]) => sum + Buffer.byteLength(content), 0);
  log(`Review pack: writing ${(bytes / 1e6).toFixed(1)} MB to ${dir}`);
  await saveTruth(run.root, { number, pack, seed, dirs: [...new Set([...again?.dirs ?? [], dir])], items });
  await mkdir(dir, { recursive: true });
  for (const { item } of items) await mkdir(join(dir, item));
  for (const [path, content] of files) await writeFile(join(dir, path), content, { flag: 'wx' });
  // Folders after what is in them, and the pack itself last: writing into a folder changes its date.
  for (const path of [...files.map(([name]) => name), ...items.map(({ item }) => item), '.']) await utimes(join(dir, path), FILE_DATE, FILE_DATE);
  return { notice: NOTICE, dir, pack, items: items.length, pictures: files.length - 3, bytes, checked, leftOut: left, personOnly };
}

/** The hidden checks: Ready pictures of this run, a few untouched and the others with a fault. None when there are too few to say anything. */
async function drawChecks(run: ReviewRun, now: readonly Planned[], used: ReadonlySet<string>, draw: (planned: Planned) => Promise<Drawn | null>, random: () => number): Promise<Drawn[]> {
  const real = new Set(now.map(({ photo }) => photo.sourceSha256));
  const seen = new Set<string>();
  const ready = shuffled(run.photos.filter(photo => {
    if (photo.state !== 'ready' || photo.answeredOnPage || !photo.sourceSha256 || !photo.candidates.length || used.has(photo.sourceSha256) || real.has(photo.sourceSha256) || seen.has(photo.sourceSha256)) return false;
    seen.add(photo.sourceSha256);
    return true;
  }), random);
  if (ready.length < FEWEST_CHECKS) return [];
  const clean: Drawn[] = [], faulty: Drawn[] = [], kinds = new Map<Fault, number>();
  // As many candidates as the stuck photos have, or the number alone would tell them apart.
  const counts = () => now[Math.floor(random() * now.length)]!.candidates.length;
  const faults = async (photo: ReviewPhoto, check: 'clean' | 'faulty', most: number) => {
    const drawn = await draw({ photo, candidates: photo.candidates });
    if (!drawn) return null;
    const whole = drawn.candidates[0]!, wanted = counts(), made: Drawn['candidates'][number][] = check === 'clean' ? [whole] : [];
    // The rarest kind so far first: old backdrop shows only where the photo's own is not white.
    for (const fault of shuffled(FAULTS, random).sort((a, b) => (kinds.get(a) ?? 0) - (kinds.get(b) ?? 0))) {
      if (made.length >= wanted) break;
      if (check === 'faulty' && !made.length && (kinds.get(fault) ?? 0) >= most) continue;
      const raster = withFault(whole.raster, drawn.photo, fault, random);
      if (raster) made.push({ raster, from: whole.from, fault });
    }
    if (!made.length) return null;
    if (check === 'faulty') kinds.set(made[0]!.fault!, (kinds.get(made[0]!.fault!) ?? 0) + 1);
    return { ...drawn, check, candidates: shuffled(made, random) };
  };
  // Pictures that were compared with their photo first: an untouched one that is not fit to publish would blame the reviewer.
  const order = [...ready].sort((a, b) => Number(b.compared) - Number(a.compared));
  while (clean.length < CLEAN && order.length) { const drawn = await faults(order.shift()!, 'clean', 0); if (drawn) clean.push(drawn); }
  for (const most of [2, 3]) for (const photo of [...order]) {
    if (faulty.length >= CHECKS - CLEAN) break;
    const drawn = await faults(photo, 'faulty', most);
    if (drawn) { faulty.push(drawn); order.splice(order.indexOf(photo), 1); }
  }
  return clean.length === CLEAN && clean.length + faulty.length >= FEWEST_CHECKS ? shuffled([...clean, ...faulty], random) : [];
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
   is. "unsure" leaves the photo for a person. An item without an answer stays with a person too.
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
