import { randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, utimes, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { batchRead, missing, refuseHeldOutPath } from '../batchJournal';
import { canonical, hash } from '../identity';
import { inside, json, outputPath } from '../storage';
import { looksAt, readRounds, standingAnswers, type Standing } from './accepted';
import { FAULTS, seeded, shuffled, withFault, type Fault } from './faults';
import { packJpeg, pictureReader, type Raster } from './picture';
import type { ReviewCandidate, ReviewPhoto, ReviewRun } from './runs';
import { NOTICE } from './trust';
import { readTruths, saveTruth, type PackTruth, type TruthItem } from './truth';

/** Checks per pack: "more than one faulty" says little about a handful of pictures and is far too strict on hundreds, so a large batch gets further packs. */
export const PACK_PHOTOS = 60;
const CHECKS = 8;
export const FEWEST_CHECKS = 6;
const CLEAN = 2;
/** One look by an agent and one by a person. */
const MOST_LOOKS = 2;
/** Measured on 1,200 px JPEGs; only for the estimate printed first. */
const PICTURE_BYTES = 180_000;
/** Every pack file gets one date, so that none tells when its picture was made. */
const FILE_DATE = new Date(Date.UTC(2020, 0, 1));

export const ANSWERS_SCHEMA = 'review-answers-v1';
/** The reviewer's method, word for word as it was tested. A changed word needs a new test: the file is held by its digest. */
export const readMethodText = () => readFile(new URL('./method.txt', import.meta.url));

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
  readonly leftOut: { readonly personOrRoom: number; readonly noPicture: number; readonly unreadable: number; readonly lookedAtTwice: number; readonly nextPack: number };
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

/** Suggested ones first, then the ones held only because the tool was not sure, then the rest; seen ones without a pick last. */
function choose(run: ReviewRun, rounds: Awaited<ReturnType<typeof readRounds>>, standing: ReadonlyMap<string, Standing>) {
  const left = { personOrRoom: 0, noPicture: 0, unreadable: 0, lookedAtTwice: 0, nextPack: 0 };
  const chosen: (Planned & { readonly rank: number })[] = [];
  for (const photo of run.photos) {
    const answer = standing.get(photo.source);
    if (photo.state !== 'stuck' || photo.answeredOnPage || answer?.state === 'accepted') continue;
    const { looks } = looksAt(photo, rounds);
    if (photo.personOrRoom) left.personOrRoom++;
    else if (!photo.candidates.length || !photo.sourceSha256) left.noPicture++;
    else if (looks >= MOST_LOOKS) left.lookedAtTwice++;
    else {
      const first = answer && canonical(answer.files);
      const candidates = first ? [...photo.candidates].sort((a, b) => Number(canonical(b.files) === first) - Number(canonical(a.files) === first)) : photo.candidates;
      chosen.push({ photo, candidates, rank: answer ? 0 : looks ? 3 : photo.onlyUnsure ? 1 : 2 });
    }
  }
  chosen.sort((a, b) => a.rank - b.rank || (a.photo.source < b.photo.source ? -1 : 1));
  return { chosen, left };
}

interface Drawn { readonly source: string; readonly sourceSha256: string; readonly photo: Raster; readonly check?: 'clean' | 'faulty';
  readonly candidates: readonly { readonly raster: Raster; readonly from: ReviewCandidate; readonly fault?: Fault }[] }

/** Writes one pack for a finished run, under its lock. The same run gives the same pack until somebody answers it. */
export async function writeReviewPack(run: ReviewRun, dir: string, showsPerson: (photo: ReviewPhoto) => Promise<boolean>, log: (line: string) => void): Promise<ReviewPackResult> {
  const rounds = await readRounds(run.root), truths = await readTruths(run.root);
  const last = truths.at(-1), open = last && !rounds.some(round => round.pack === last.pack) ? last : null;
  const { chosen, left } = choose(run, rounds, await standingAnswers(run, rounds));
  if (chosen.length) log(`Review pack: looking for people in ${chosen.length > PACK_PHOTOS ? 'at least ' : ''}${Math.min(chosen.length, PACK_PHOTOS)} stuck photo(s) first, on this device.`);
  const now: Planned[] = [];
  for (const planned of chosen) {
    if (now.length === PACK_PHOTOS) left.nextPack++;
    else if (await showsPerson(planned.photo)) left.personOrRoom++;
    else now.push(planned);
  }
  const nothing = { notice: NOTICE, dir: null, items: 0, pictures: 0, bytes: 0, checked: false, leftOut: left };
  if (!now.length) return nothing;
  const estimate = now.reduce((sum, { candidates }) => sum + 1 + candidates.length, 0) + CHECKS * 2;
  log(`Review pack: writing about ${Math.ceil(estimate * PICTURE_BYTES / 1e6)} MB to ${dir}`);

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

  await mkdir(dir, { recursive: true });
  const items: TruthItem[] = [], listed: { item: string; kind: 'finished' | 'stuck'; photo: string; candidates: string[] }[] = [];
  let bytes = 0;
  const save = async (path: string, content: string | Uint8Array) => {
    await writeFile(join(dir, path), content, { flag: 'wx' });
    await utimes(join(dir, path), FILE_DATE, FILE_DATE);
    bytes += Buffer.byteLength(content);
  };
  const add = async (drawn: Drawn) => {
    const item = String(items.length + 1).padStart(3, '0');
    await mkdir(join(dir, item));
    const shown = async (name: string, raster: Raster) => { const jpeg = packJpeg(raster); await save(`${item}/${name}.jpg`, jpeg); return hash(jpeg); };
    const photo = await shown('photo', drawn.photo), candidates = [];
    for (const [index, { raster, from, fault }] of drawn.candidates.entries()) {
      candidates.push({ shown: await shown(String(index + 1), raster), files: from.files, picture: from.picture.sha256, ...(fault ? { fault } : {}) });
    }
    items.push({ item, source: drawn.source, sourceSha256: drawn.sourceSha256, photo, ...(drawn.check ? { check: drawn.check } : {}), candidates });
    // The method text uses these two words: a finished picture is also judged by its place in the frame.
    listed.push({ item, kind: candidates.length > 1 ? 'stuck' : 'finished', photo: `${item}/photo.jpg`, candidates: candidates.map((_, index) => `${item}/${index + 1}.jpg`) });
  };

  try {
    const checks = await drawChecks(run, now, new Set(truths.filter(truth => truth !== open).flatMap(truth => truth.items.filter(item => item.check).map(item => item.sourceSha256))),
      // A release has looked for people in every Ready photo already; a saved Look has not.
      async planned => run.kind === 'look' && await showsPerson(planned.photo) ? null : draw(planned), random);
    // One check in each of as many equal parts of the list, so none of them stands at an end by rule.
    const part = now.length / Math.max(1, checks.length), places = checks.map((_, index) => Math.floor((index + random()) * part));
    for (const [index, planned] of now.entries()) {
      for (const [at, check] of checks.entries()) if (places[at] === index) await add(check);
      const drawn = await draw(planned);
      if (drawn) await add(drawn); else left.unreadable++;
    }
    if (left.unreadable === now.length) return nothing;
    const pack = hash(canonical(items.map(({ item, photo, candidates }) => [item, photo, candidates.map(({ shown }) => shown)]))).slice(0, 32);
    const again = open?.pack === pack ? open : null;
    await saveTruth(run.root, { number: again?.number ?? (last?.number ?? 0) + 1, pack, seed, dir, items });
    await save('method.txt', await readMethodText());
    await save('0-READ-FIRST.txt', howTo(pack));
    // Last: a pack that was stopped half way has no list, so nobody can answer it.
    await save('list.json', json({ notice: NOTICE, schema: 'review-pack-v1', pack, method: 'method.txt',
      answers: { candidate: 'the number of the candidate to publish, such as "1"', keep: 'publish none; the photo is better left as it is', none: 'publish none', unsure: 'cannot tell' }, items: listed }));
    return { notice: NOTICE, dir, pack, items: items.length, pictures: items.reduce((sum, item) => sum + 1 + item.candidates.length, 0), bytes, checked: checks.length >= FEWEST_CHECKS, leftOut: left };
  } finally { await reader.close(); }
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

const howTo = (pack: string) => `${NOTICE}

What this is: photos the batch could not finish by itself, each with one or more finished pictures to choose from.
Every folder has photo.jpg, the original, and 1.jpg, 2.jpg and so on, the candidates. list.json lists them.

1. Read method.txt and judge every item by it. Where it says "finished", there is one candidate and its place in the
   frame counts. Where it says "stuck", there are several.
2. Look at each item once. Some items are checks whose answer is already known. If too many of those are answered
   wrong, none of your picks count.
3. Write a file like this one, with every item in it:

{ "schema": "${ANSWERS_SCHEMA}", "pack": "${pack}",
  "answers": { "001": "1", "002": "none", "003": "keep", "004": "unsure" } }

   "1" publishes candidate 1. "none" and "keep" publish nothing; "keep" also says that the photo is better left as it
   is. "unsure" leaves the photo for a person. An item without an answer stays with a person too.
4. Give the file to the command that made this pack, with --out, --answers FILE and --reviewer with your own name.
   Answer only from what you see in this folder.
`;

export type { PackTruth };
