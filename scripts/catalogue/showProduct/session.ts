import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { outlineAfterTouch, outlineInBox, withThingAt, type FindObject, type ShownBox, type ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { thingsLeftOut } from '@/lib/automation/generalImage/thingsLeftOut';
import { isMethodOutlineFailure } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { lookCloser } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import { isRecord } from '@/lib/guards';
import { parseHexBackgroundColor } from '@/lib/selection/subjectBackgroundFill';
import { startBrowserColorDecoder } from '../../marketplaceBatch/decode';
import { openLocalObjectModel } from '../../marketplaceBatch/localObjectModel';
import { batchJson, batchRead, batchWrite, missing, refuseHeldOutPath } from '../batchJournal';
import { hash } from '../identity';
import { LOOSE_PIECE_HOLD } from '../lifestyleSource';
import { runMethodFiles, type MethodRunOptions, type MethodRunRow } from '../methodRun';
import { executeMethodWork } from '../methodWorker';
import { decodeSourceSrgbOrRaw } from '../rawSource';
import { readReleaseWork } from '../releaseReuse';
import { releaseRoot } from '../releaseState';
import { ACCEPTED_BY, countsText, readRounds, reviewCounts, reviewerId, roundsRecord, standingAnswers, type Reviewer, type ReviewRound } from '../reviewPack/accepted';
import { decisiveReading, openReleasePersonReader } from '../releasePersonCheck';
import { lookOf } from '../reviewPack/people';
import { stampReport } from '../reviewPack/report';
import { lockedRun, openReviewRun, type ReviewPhoto, type ReviewRun } from '../reviewPack/runs';
import { AGENTS_MAY_ACCEPT } from '../reviewPack/trust';
import { directory, inside, json, outputPath, shellQuote } from '../storage';
import { draftPicture, finishedPicture, numberedPicture } from './pictures';
import { placesToName } from './places';
import { readReleaseLookDigest, readShownProducts, SHOWN_FOLDER, SHOWN_PRODUCTS, shownProductsRecord, type ShownPhotoRecord } from './record';

/** As in the app's window: the longer side of the copy that outlines are drawn on. */
export const SHOWN_EDGE = 1536;
const STATE = 'show.json', SCHEMA = 'method-show-v1';

/** `seen`: the outline looks torn there; whoever goes on with --finish after this place was named has answered for it. */
interface NamedPlace { readonly name: string; readonly box: ShownBox; readonly what: 'left-out' | 'edge'; readonly seen?: ShownBox }
interface Step { readonly did: string; readonly box: ShownBox | null; readonly file: string; readonly leftOut: string | null; readonly places: readonly NamedPlace[]; readonly stop: string | null }
interface State {
  readonly schema: typeof SCHEMA; readonly out: string; readonly source: string; readonly sourceSha256: string;
  readonly boxes: readonly ShownBox[];
  readonly steps: readonly Step[];
  /** The finished picture of the last step. A later step takes it away, so that nobody keeps what they did not look at. */
  readonly finished: { readonly step: number; readonly files: readonly { readonly path: string; readonly sha256: string }[] } | null;
}
/** The color a look lays behind the product, null where it keeps the photo's own. */
export function lookBackground(look: unknown) {
  const method = parseStoredGeneralImageMethodDefinition(look);
  return method?.schema === 'general-image-method-v6' && method.artifact.helpers.some(({ op }) => op === 'background-fill') ? parseHexBackgroundColor(method.artifact.targetProfile.background) : null;
}
export type ShowGesture = { readonly kind: 'box'; readonly box: ShownBox } | { readonly kind: 'number'; readonly number: number }
  | { readonly kind: 'add' | 'remove'; readonly at: { readonly x: number; readonly y: number } | { readonly name: string } };
export interface ShownDraft {
  readonly picture: string;
  /** Things that stand in the box and are not in the outline, and where its edge is not clear: named in the picture. */
  readonly places: readonly NamedPlace[];
  /** Why the run would hold the photo with this outline all the same. */
  readonly wouldHold: string | null;
}
export interface Finished { readonly picture: string | null; readonly held: readonly string[] }

const localSourceOf = (run: ReviewRun, photo: ReviewPhoto): string => {
  if (photo.folder === run.root) return photo.source;
  const prefix = relative(run.root, photo.folder).split(sep).join('/') + '/';
  return photo.source.startsWith(prefix) ? photo.source.slice(prefix.length) : photo.source;
};

async function readRunShownProducts(run: ReviewRun): Promise<Readonly<Record<string, ShownPhotoRecord>>> {
  if (run.kind === 'look') return readShownProducts(run.root);
  const out: Record<string, ShownPhotoRecord> = {};
  for (const folder of new Set(run.photos.map(photo => photo.folder))) {
    const prefix = folder === run.root ? '' : relative(run.root, folder).split(sep).join('/') + '/';
    for (const [source, record] of Object.entries(await readShownProducts(folder))) out[prefix + source] = record;
  }
  return out;
}

async function releaseOwnerOf(methodDir: string): Promise<string | null> {
  const parent = dirname(methodDir);
  const candidate = basename(methodDir) === 'method' ? parent : basename(parent) === 'method-updates' ? dirname(parent) : null;
  if (!candidate) return null;
  const isRelease = await lstat(join(candidate, 'release-run.json')).then(info => info.isFile(), () => false);
  return isRelease ? releaseRoot(candidate) : null;
}

async function lookForPhoto(run: ReviewRun, photo: ReviewPhoto): Promise<unknown> {
  if (run.kind !== 'release') return lookOf(run);
  return batchRead(join(photo.folder, 'remove-logo.look.json')).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown).catch(() => undefined);
}

async function releaseMethodDir(photo: ReviewPhoto, localSource: string): Promise<string> {
  const hasReceipt = (dir: string) => lstat(join(dir, 'receipt.json')).then(info => info.isFile(), () => false);
  const work = await readReleaseWork(photo.folder);
  for (const part of [...(work?.method ?? [])].reverse()) {
    if (!part.sources.includes(localSource)) continue;
    const dir = join(photo.folder, part.folder);
    if (await hasReceipt(dir)) return dir;
  }
  const fallback = join(photo.folder, 'method');
  if (await hasReceipt(fallback)) return fallback;
  throw new Error('This photo has no Method stage in the release, so showing the product cannot re-run it.');
}

/** Held photos of a run that an outline may answer, as in the app. */
export async function photosToShow(out: string): Promise<{ run: ReviewRun; photos: readonly ReviewPhoto[]; left: Readonly<Record<string, ShownPhotoRecord>> }> {
  const run = await openReviewRun(out);
  if (run.kind === 'look') {
    const owner = await releaseOwnerOf(run.root);
    if (owner) throw new Error(`This folder is a Method stage of the release in ${owner}. Pass --out ${shellQuote(owner)} instead.`);
  }
  const outlineReasons = (photo: ReviewPhoto) => (photo.methodReasons ?? photo.why).filter(reason => !reason.startsWith('room-scene:') && reason !== LOOSE_PIECE_HOLD);
  return {
    run,
    left: await readRunShownProducts(run),
    photos: run.photos.filter(photo => photo.state === 'stuck' && !photo.answeredOnPage && photo.sourceSha256 && isMethodOutlineFailure(outlineReasons(photo))),
  };
}

const readState = (dir: string) => readFile(join(dir, STATE), 'utf8').then(text => JSON.parse(text) as State, error => { if (missing(error)) return null; throw error; });
const PERSON_SEEN = 'The device sees a person in this photo, so it stays with a person.';
const NOT_CHECKED = 'This device could not check the photo for a person just now, so nothing is shown. Try again when the computer is less busy.';
/** The release's own person check. Null where it could not say: no reason to show the photo, and none to claim a person. */
export async function personCheck(run: ReviewRun, look?: unknown) {
  const reader = openReleasePersonReader('/', look ?? await lookOf(run));
  return { sees: async (photo: ReviewPhoto): Promise<boolean | null> => { const reading = await reader.read(photo.original); return decisiveReading(reading) ? reading.verdict === 'person' : null; },
    // An answer stands even if the reader does not end cleanly.
    close: () => reader.close().catch(() => undefined) };
}

/** One held photo, its outline and the pictures to look at, in a folder outside the run. The run itself changes only with `keep` and `leave`. */
export async function openShow(options: { readonly out: string; readonly source: string; readonly pictures: string; readonly find?: FindObject; readonly seesPerson?: (photo: ReviewPhoto) => Promise<boolean | null> }) {
  const { run, photos } = await photosToShow(options.out), photo = photos.find(({ source }) => source === options.source);
  if (!photo) throw new Error(run.photos.some(({ source }) => source === options.source) ? `${options.source} is not held for its outline, so showing the product answers nothing.` : `This run has no photo ${options.source}.`);
  const dir = refuseHeldOutPath(await outputPath(refuseHeldOutPath(resolve(options.pictures))));
  for (const other of [run.root, ...run.inputs]) if (inside(other, dir) || inside(dir, other)) throw new Error('--pictures needs a folder outside --in and --out.');
  let state = await readState(dir);
  if (state ? state.schema !== SCHEMA || state.out !== run.root || state.source !== photo.source || state.sourceSha256 !== photo.sourceSha256
    : (await readdir(dir).catch(error => { if (missing(error)) return []; throw error; })).length) throw new Error('--pictures needs a new or empty folder, or the one this photo was shown in before.');
  const rawLook = await lookForPhoto(run, photo);
  const method = parseStoredGeneralImageMethodDefinition(rawLook);
  if (method?.schema !== 'general-image-method-v6') throw new Error('The look of this run cannot be read, so no picture can be made with it.');
  const bytes = await batchRead(photo.original);
  if (hash(bytes) !== photo.sourceSha256) throw new Error('The photo changed since the run. Run it again first.');
  let decoder = null as ReturnType<typeof startBrowserColorDecoder> | null, model = null as ReturnType<typeof openLocalObjectModel> | null;
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  const close = async () => { model?.close(); await (await decoder)?.close(); };
  try {
    const decoded = await decodeSourceSrgbOrRaw(bytes, getDecoder);
    if (!decoded.ok) throw new Error(`The photo cannot be read: ${decoded.reason}`);
    const { source: full } = decoded, small = localMethodWorkingSource(full, SHOWN_EDGE), copy: ShownPhoto = { width: small.width, height: small.height, rgba: small.data };
    const background = lookBackground(method);
    const find: FindObject = options.find ?? (piece => (model ??= openLocalObjectModel()).segmentObject(piece as Parameters<typeof model.segmentObject>[0]).then(({ alpha }) => { const side = Math.sqrt(alpha.length); return { alpha, width: side, height: side }; }));
    const save = async (next: State) => { await writeFile(join(dir, STATE), json(next)); state = next; };
    const mask = async (file: string) => new Uint8Array(gunzipSync(await readFile(join(dir, file))));
    const last = () => state!.steps.at(-1) ?? null;
    if (!state) {
      const own = options.seesPerson ? null : await personCheck(run, rawLook);
      let person: boolean | null;
      try { person = await (options.seesPerson ?? own!.sees)(photo); } finally { await own?.close(); }
      if (person !== false) throw new Error(person ? PERSON_SEEN : NOT_CHECKED);
      await mkdir(dir, { recursive: true });
      const boxes = await placesToName(copy, find);
      await writeFile(join(dir, 'numbered.jpg'), numberedPicture(copy, boxes.map((box, i) => ({ name: String(i + 1), box }))));
      await save({ schema: SCHEMA, out: run.root, source: photo.source, sourceSha256: photo.sourceSha256!, boxes, steps: [], finished: null });
    }

    /** Takes one act of a person in the window: a box, a number, or a part added or taken away. Null where nothing stands out there. */
    const show = async (gesture: ShowGesture): Promise<ShownDraft | null> => {
      const before = last(), { boxes, steps } = state!;
      let outline: Uint8Array | null, box = before?.box ?? null, did: string;
      if (gesture.kind === 'box' || gesture.kind === 'number') {
        box = gesture.kind === 'box' ? gesture.box : boxes[gesture.number - 1] ?? null;
        if (!box) throw new Error(`The picture has the numbers 1 to ${boxes.length}.`);
        did = gesture.kind === 'box' ? 'box' : `number ${gesture.number}`;
        outline = await outlineInBox(copy, box, find);
      } else {
        if (!before) throw new Error('Show the product first, with --number or --box.');
        const now = await mask(before.file), beside = before.leftOut ? await mask(before.leftOut) : null, { at } = gesture;
        const place = 'name' in at ? before.places.find(({ name }) => name === at.name.toUpperCase()) : null;
        if (place === undefined) throw new Error('No place of the last picture has that letter.');
        const point = 'x' in at ? at : middleOf(place!.box, place!.what === 'left-out' ? beside : null, copy), i = Math.min(copy.height - 1, Math.floor(point.y * copy.height)) * copy.width + Math.min(copy.width - 1, Math.floor(point.x * copy.width));
        if (now[i]! >= 128 !== (gesture.kind === 'remove')) throw new Error(gesture.kind === 'add' ? 'That place is in the outline already.' : 'That place is not in the outline.');
        did = `${gesture.kind} ${'name' in at ? at.name : `${Math.round(at.x * 100)},${Math.round(at.y * 100)}`}`;
        outline = beside && gesture.kind === 'add' ? withThingAt(copy, now, beside, point.x, point.y) : null;
        outline ??= await outlineAfterTouch(copy, now, point.x, point.y, find, box);
      }
      if (!outline) return null;
      const left = box ? await thingsLeftOut(copy, box, outline, find).catch(() => null) : null, closer = lookCloser(full, copy, { width: copy.width, height: copy.height, alpha: outline }, background);
      const places: NamedPlace[] = [...(left?.places ?? []).map(at => ({ box: at, what: 'left-out' as const })), ...closer.faults.map(({ place, seen }) => ({ box: place, what: 'edge' as const, seen })), ...closer.places.map(at => ({ box: at, what: 'edge' as const }))].map((place, k) => ({ ...place, name: String.fromCharCode(65 + k) }));
      const n = steps.length + 1, file = `outline-${n}.gz`, leftOut = left ? `left-out-${n}.gz` : null;
      await writeFile(join(dir, file), gzipSync(outline, { level: 1 }));
      if (left) await writeFile(join(dir, leftOut!), gzipSync(left.mask, { level: 1 }));
      await writeFile(join(dir, `draft-${n}.jpg`), draftPicture(copy, outline, left?.mask ?? null, places));
      await save({ ...state!, steps: [...steps, { did, box, file, leftOut, places, stop: closer.stop }], finished: null });
      return { picture: join(dir, `draft-${n}.jpg`), places, wouldHold: closer.stop };
    };

    /** Makes the photo with the run's own look and all its checks, in this folder. */
    const finish = async (): Promise<Finished> => {
      const step = last();
      if (!step) throw new Error('Show the product first, with --number or --box.');
      const alpha = await mask(step.file), made = join(dir, 'finished');
      await rm(made, { recursive: true, force: true });
      const outline = { width: copy.width, height: copy.height, alpha, places: step.places.filter(({ what }) => what === 'edge').map(({ box, seen }) => seen ?? box) };
      const row = await makeAgain(run, photo, made, work => executeMethodWork({ ...work, method }, getDecoder, async () => ({ shown: { sourceSha256: photo.sourceSha256!, outline } })), method);
      const picture = row.outputs.find(({ path }) => path.endsWith('.png'));
      if (row.status !== 'written' || !picture) { await save({ ...state!, finished: null }); return { picture: null, held: row.holdReason ? [row.holdReason, ...row.failures] : row.failures }; }
      const seen = await decodeSourceSrgbOrRaw(await readFile(join(made, picture.path)));
      if (!seen.ok) throw new Error('The finished picture cannot be read.');
      await writeFile(join(dir, 'finished.jpg'), finishedPicture(copy, alpha, seen.source));
      await save({ ...state!, finished: { step: state!.steps.length, files: row.outputs.map(({ path, sha256 }) => ({ path, sha256 })) } });
      return { picture: join(dir, 'finished.jpg'), held: [] };
    };

    /** Forgets the last act. */
    const back = async (): Promise<string | null> => {
      if (!state!.steps.length) throw new Error('There is nothing to take back.');
      await save({ ...state!, steps: state!.steps.slice(0, -1), finished: null });
      return last() ? join(dir, `draft-${state!.steps.length}.jpg`) : null;
    };

    /** Puts the finished picture beside the run, with the name of who took it. The photo stays held in the run's own report. */
    const keep = async (reviewer: Reviewer, ownerSaid?: string) => {
      const finished = state!.finished;
      if (!finished || finished.step !== state!.steps.length) throw new Error('Make the finished picture with --finish and look at it first.');
      return lockedRun(run.root, async now => {
        const { rounds, records, held, localSource, methodDigest } = await current(now, photo, reviewer), kept = records[localSource]?.kept ?? [], at = new Date().toISOString();
        const folder = `${SHOWN_FOLDER}/${photo.sourceSha256!.slice(0, 16)}-${at.replace(/\D/gu, '')}`, files: { path: string; sha256: string }[] = [];
        await directory(join(held.folder, SHOWN_FOLDER)); await directory(join(held.folder, folder));
        for (const { path, sha256 } of finished.files) {
          const made = await readFile(join(dir, 'finished', path)), name = `${folder}/${path.split('/').at(-1)!}`;
          if (hash(made) !== sha256) throw new Error('The finished picture was changed after it was looked at. Make it again with --finish.');
          await batchWrite(held.folder, name, made); files.push({ path: name, sha256 });
        }
        await batchJson(held.folder, SHOWN_PRODUCTS, shownProductsRecord({ ...records, [localSource]: { kept: [...kept, { sourceSha256: held.sourceSha256!, methodDigest, files, by: reviewer.name, at }] } }));
        // An agent's word counts as far as the one switch for all agents says; here as in a review pack.
        const effect = reviewer.kind === 'person' || AGENTS_MAY_ACCEPT && ownerSaid ? 'accepted' as const : 'suggested' as const;
        const round: ReviewRound = { pack: 'method-show', answersSha256: hash(json(state)), at, reviewer, ...(ownerSaid ? { ownerSaid } : {}), effect, void: [],
          check: { faulty: 0, faultyAccepted: 0, leftover: 0, leftoverAccepted: 0, clean: 0, cleanAccepted: 0, passed: null },
          photos: [{ source: photo.source, sourceSha256: held.sourceSha256!, answer: 'candidate', files, seen: files.filter(({ path }) => path.endsWith('.png')).map(({ sha256 }) => sha256) }] };
        const nextRounds = [...rounds, round];
        await batchJson(now.root, ACCEPTED_BY, roundsRecord(nextRounds));
        if (now.kind === 'release') await stampReport(await openReviewRun(now.root), nextRounds);
        return { effect, picture: join(held.folder, files.find(({ path }) => path.endsWith('.png'))!.path), ...await counted(now.root) };
      });
    };
    return { dir, photo, copy, boxes: state!.boxes, numbered: join(dir, 'numbered.jpg'), steps: () => state!.steps, show, finish, back, keep, close };
  } catch (error) { await close(); throw error; }
}
export type ShowSession = Awaited<ReturnType<typeof openShow>>;

/** A place inside the thing itself: the middle of a ring lies beside it. */
function middleOf(box: ShownBox, thing: Uint8Array | null, { width, height }: ShownPhoto): { x: number; y: number } {
  const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
  if (!thing) return { x, y };
  let best = { x, y }, near = Infinity;
  for (let v = Math.floor(box.top * height); v < Math.min(height, box.bottom * height); v += 1) for (let u = Math.floor(box.left * width); u < Math.min(width, box.right * width); u += 1) {
    const far = Math.hypot(u + 0.5 - x * width, v + 0.5 - y * height);
    if (thing[v * width + u] && far < near) { near = far; best = { x: (u + 0.5) / width, y: (v + 0.5) / height }; }
  }
  return best;
}

/** What to learn again for a photo that a finished run made before: marks and captions only where that run had found some. */
export function learnedAsIn(binding: Record<string, unknown>, { brandMarks: marks }: Record<string, unknown>, everySource: readonly string[]): Pick<MethodRunOptions, 'witnessSources' | 'keepCaptions' | 'brandMarks'> {
  const captions = binding.recurringCaptions, found = isRecord(marks) && marks.mode === 'auto' && Number(marks.templates) > 0 || isRecord(captions) && captions.digest != null;
  return { ...(found ? { witnessSources: everySource } : {}), ...(captions ? {} : { keepCaptions: true }),
    brandMarks: isRecord(marks) && marks.mode === 'file' ? String(marks.source) : isRecord(marks) && Number(marks.templates) > 0 ? 'auto' : 'off' };
}

/** The photo alone, with every setting of the finished run. */
async function makeAgain(run: ReviewRun, photo: ReviewPhoto, out: string, execute: NonNullable<Parameters<typeof runMethodFiles>[0]['execute']>, method: unknown): Promise<MethodRunRow> {
  const localSource = localSourceOf(run, photo);
  const methodDir = run.kind === 'release' ? await releaseMethodDir(photo, localSource) : run.root;
  const read = async (name: string) => { const value: unknown = JSON.parse((await batchRead(join(methodDir, name))).toString('utf8')); if (!isRecord(value)) throw new Error(`${name} of this run cannot be read.`); return value; };
  const [binding, receipt] = [await read('run.json'), await read('receipt.json')];
  const input = typeof binding.input === 'string' ? binding.input : dirname(photo.original);
  const witnessSources = run.photos.filter(item => item.folder === photo.folder).map(item => localSourceOf(run, item));
  const { rows } = await runMethodFiles({
    method, input, out, sources: [localSource], parameters: binding.parameters as Parameters<typeof runMethodFiles>[0]['parameters'], execute,
    ...learnedAsIn(binding, receipt, witnessSources),
    ...(binding.allowSmaller ? { allowSmaller: true } : {}), ...(isRecord(binding.answers) ? { answers: binding.answers } : {}),
    ...(typeof binding.baseline === 'number' ? { baseline: binding.baseline } : {}), ...(binding.catalogueRelease ? { catalogueRelease: true } : {}),
  });
  return rows[0]!;
}

async function current(now: ReviewRun, photo: ReviewPhoto, reviewer: Reviewer) {
  const held = now.photos.find(({ source, sourceSha256 }) => source === photo.source && sourceSha256 === photo.sourceSha256);
  if (held?.state !== 'stuck' || held.answeredOnPage) throw new Error('This photo is no longer held. Nothing was changed.');
  if (!await batchRead(held.original).then(bytes => hash(bytes) === held.sourceSha256, () => false)) throw new Error('The photo changed since the run. Nothing was changed.');
  const rounds = await readRounds(now.root), records = await readShownProducts(held.folder), localSource = localSourceOf(now, held);
  if (rounds.some(({ reviewer: by }) => reviewerId(by.name) === reviewerId(reviewer.name) && by.kind !== reviewer.kind)) throw new Error(`${reviewer.name} is already the name of ${reviewer.kind === 'agent' ? 'a person' : 'an agent'} who answered in this run. Use another name.`);
  if (reviewer.kind === 'agent' && rounds.some(({ effect }) => effect === 'check-failed')) throw new Error('An agent failed the hidden checks of this run, so its photos stay for a person.');
  // What a person took is not an agent's to replace.
  if (reviewer.kind === 'agent' && (await standingAnswers(now, rounds)).get(photo.source)?.by.kind === 'person') throw new Error('A person has answered for this photo, and that answer stays.');
  let methodDigest: string;
  if (now.kind === 'release') {
    const digest = await readReleaseLookDigest(held.folder);
    if (!digest) throw new Error('The look of this release cannot be read.');
    methodDigest = digest;
  } else {
    ({ methodDigest } = JSON.parse((await batchRead(join(now.root, 'receipt.json'))).toString('utf8')) as { methodDigest: string });
  }
  return { rounds, records, held, localSource, methodDigest };
}
async function counted(root: string) {
  const now = await openReviewRun(root), counts = reviewCounts(now, await standingAnswers(now, await readRounds(root)));
  return { counts, text: countsText(counts) };
}

/** Leaves the photo to a person, with one sentence why. */
export async function leavePhoto(out: string, source: string, why: string, reviewer: Reviewer): Promise<void> {
  const { run, photos } = await photosToShow(out), photo = photos.find(item => item.source === source);
  if (!photo) throw new Error(`${source} is not a photo of this run that is held for its outline.`);
  await lockedRun(run.root, async now => {
    const { records, held, localSource } = await current(now, photo, reviewer), kept = records[localSource]?.kept ?? [];
    if (kept.length) throw new Error('A picture was kept for this photo. Take it back first, with --undo.');
    await batchJson(held.folder, SHOWN_PRODUCTS, shownProductsRecord({ ...records, [localSource]: { kept, left: { why, by: reviewer.name, at: new Date().toISOString() } } }));
  });
}

/** Takes the last kept picture back: the one before it stands again, or the photo is held as the run left it. */
export async function undoKept(out: string, source: string, reviewer: Reviewer): Promise<{ readonly picture: string | null; readonly text: string }> {
  const { run, photos } = await photosToShow(out), photo = photos.find(item => item.source === source);
  if (!photo) throw new Error(`${source} is not a photo of this run that is held for its outline.`);
  return lockedRun(run.root, async now => {
    const { rounds, records, held, localSource } = await current(now, photo, reviewer), { kept = [] } = records[localSource] ?? {}, gone = kept.at(-1);
    if (!gone) throw new Error('No picture was kept for this photo.');
    const { [localSource]: _photo, ...others } = records, rest = kept.slice(0, -1);
    await batchJson(held.folder, SHOWN_PRODUCTS, shownProductsRecord(rest.length ? { ...records, [localSource]: { kept: rest } } : others));
    // Only files this command wrote, and only while they are what it wrote.
    for (const { path, sha256 } of gone.files) if (await batchRead(join(held.folder, path)).then(bytes => hash(bytes) === sha256, () => false)) await rm(join(held.folder, path));
    if (gone.files[0]) { const folder = join(held.folder, dirname(gone.files[0].path)); if (await lstat(folder).then(async () => !(await readdir(folder)).length, () => false)) await rm(folder, { recursive: true }); }
    if (now.kind === 'release') await stampReport(await openReviewRun(now.root), rounds);
    const picture = rest.at(-1)?.files.find(({ path }) => path.endsWith('.png'));
    return { picture: picture ? join(held.folder, picture.path) : null, text: (await counted(now.root)).text };
  });
}
