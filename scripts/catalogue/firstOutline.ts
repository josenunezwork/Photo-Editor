import { lstat, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { cropped, frameOf, outlineInBox, type FindObject, type ShownBox, type ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { isMethodOutlineFailure } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { lookCloser } from '@/lib/automation/project/jobs/shownOutlinePlaces';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { isRecord } from '@/lib/guards';
import { startBrowserColorDecoder } from '../marketplaceBatch/decode';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';
import { batchRead } from './batchJournal';
import { canonical, hash } from './identity';
import type { MethodRunOptions, MethodRunRow } from './methodRun';
import { executeMethodWork } from './methodWorker';
import { decodeSourceSrgbOrRaw } from './rawSource';
import type { ReleaseMethodRow } from './releaseReuse';
import { FIRST_OUTLINE_FOLDER, FIRST_OUTLINE_HOLD, type FirstOutlines } from './firstOutlineDraft';
import { isDraftHeldFor } from './secondOutline';
import { placesToName } from './showProduct/places';
import { learnedAsIn, lookBackground, SHOWN_EDGE } from './showProduct/session';
import { atomic, directory, message } from './storage';

/**
 * A picture for photos held for their outline: the finder's first place, outlined and finished as Show the Product
 * finishes a person's own box. What comes out is only ever the draft of a held photo. Of 17 such pictures 10 were wrong,
 * half of them because they show the wrong thing, which no check sees. Do not release or count one as finished.
 */
interface Outline { readonly width: number; readonly height: number; readonly alpha: Uint8Array; readonly places: readonly ShownBox[] }

/** Air round the place in the piece that is searched for a person, as a share of its longer side. */
const AIR = 0.08;

/** Held for its outline, or as a room, and nothing else. */
export const firstOutlineAnswers = (row: MethodRunRow): boolean => row.status === 'needs-check' && row.sourceSha256 !== null && !row.outputs.length
  && isMethodOutlineFailure(row.failures.filter(failure => !failure.startsWith('room-scene:')));

/** The photo cuts it off, so no picture of it can show the whole product: in a room it is a strip of what fills the wall. */
const runsOutOfPhoto = (alpha: Uint8Array, { width, height }: { readonly width: number; readonly height: number }): boolean =>
  alpha.some((v, i) => v >= 128 && (i < width || i >= width * (height - 1) || i % width === 0 || i % width === width - 1));

/** Tries every photo once. Never throws: what goes wrong is told in the summary, and each photo keeps what it had. */
export async function runFirstOutlines(options: {
  readonly input: string; readonly out: string; readonly look: unknown; readonly rows: readonly ReleaseMethodRow[];
  /** Every photo of the folder: what shared logos and captions are learned from. */
  readonly everySource: readonly string[];
  /** Everything that decides a picture. Without the version of the code in it nothing of an earlier run is used again. */
  readonly engine: string | undefined; readonly binding: unknown;
  /** Photos the device is sure show no person, in the photo or in the piece of it (a file) that is about to be cut out. */
  readonly withoutPerson: (photos: readonly { readonly source: string; readonly piece: string }[]) => Promise<ReadonlySet<string>>;
  readonly method: (part: Pick<MethodRunOptions, 'out' | 'draftsOnly' | 'execute' | 'witnessSources' | 'keepCaptions' | 'brandMarks'> & { sources: string[] }) => Promise<readonly MethodRunRow[]>;
  readonly find?: FindObject; readonly log?: (line: string) => void;
}): Promise<FirstOutlines | null> {
  const rows = options.rows.filter(firstOutlineAnswers);
  if (!rows.length) return null;
  const { input, out, log = () => {} } = options, started = performance.now();
  const shown = new Map<string, { row: MethodRunRow; folder: string }>(), outlines = new Map<string, Outline>();
  let model = null as ReturnType<typeof openLocalObjectModel> | null, decoder = null as ReturnType<typeof startBrowserColorDecoder> | null;
  let unavailable: string | undefined, asked = 0, failed = 0;
  const find: FindObject = options.find ?? (piece => (model ??= openLocalObjectModel()).segmentObject(piece as Parameters<typeof model.segmentObject>[0])
    .then(({ alpha }) => { const side = Math.sqrt(alpha.length); return { alpha, width: side, height: side }; }));
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  try {
    log(`First outline: looking for the product in ${rows.length} held photo(s), on this device.`);
    const place = `${FIRST_OUTLINE_FOLDER}/${hash(canonical([options.engine ?? crypto.randomUUID(), options.look])).slice(0, 16)}`, pieces = join(out, place, 'pieces'), saved = join(out, place, 'outlines');
    for (const path of [join(out, FIRST_OUTLINE_FOLDER), join(out, place), pieces, saved]) await directory(path);
    const background = lookBackground(options.look), boxes = new Map<string, ShownBox>();
    let failures = 0;
    /** One photo after the other; two failures in a row are the finder's and not the photos'. */
    const each = async (photos: readonly ReleaseMethodRow[], work: (sha: string, copy: () => Promise<Copy | null>) => Promise<void>) => {
      for (const [i, row] of photos.entries()) {
        try { await work(row.sourceSha256!, async () => openCopy(await batchRead(join(input, row.source)), row.sourceSha256!, getDecoder)); failures = 0; }
        catch (error) {
          const why = message(error).split('\n', 1)[0]!;
          failed++;
          log(`First outline: ${JSON.stringify(row.source)} could not be tried: ${why}`);
          if (++failures === 2) { failed += photos.length - i - 1; throw error; }
        }
      }
    };
    await each(rows, async (sha, copy) => {
      const before = await readPlace(pieces, sha);
      if (before !== undefined) { if (before) boxes.set(sha, before); return; }
      const photo = await copy(), [box] = photo ? await placesToName(photo.small, find, 1) : [];
      if (box) {
        const piece = cropped(photo!.small, frameOf(photo!.small, box, AIR));
        await writeFile(join(pieces, sha + '.png'), encodeRgba8Png({ width: piece.width, height: piece.height, data: piece.rgba }), { mode: 0o600 });
        boxes.set(sha, box);
      }
      await atomic(pieces, sha + '.json', { box: box ?? null });
    });
    const placed = rows.filter(row => boxes.has(row.sourceSha256!));
    // Somebody small in a wide scene escapes the check of the whole photo and fills this piece of it.
    const clear = placed.length ? await options.withoutPerson(placed.map(row => ({ source: row.source, piece: join(pieces, row.sourceSha256! + '.png') }))) : new Set<string>();
    const trying = placed.filter(({ source }) => clear.has(source));
    asked = trying.length;
    await each(trying, async (sha, copy) => {
      const before = await readOutline(saved, sha);
      if (before !== undefined) { if (before) outlines.set(sha, before); return; }
      const photo = await copy(), alpha = photo && await outlineInBox(photo.small, boxes.get(sha)!, find);
      if (!alpha || runsOutOfPhoto(alpha, photo.small)) { await atomic(saved, sha + '.json', { nothing: true }); return; }
      const { width, height } = photo.small, outline = { width, height, alpha, places: lookCloser(photo.full, photo.small, { width, height, alpha }, background).places };
      await writeFile(join(saved, sha + '.gz'), gzipSync(alpha, { level: 1 }), { mode: 0o600 });
      await atomic(saved, sha + '.json', { width, height, places: outline.places, alphaSha256: hash(alpha) });
      outlines.set(sha, outline);
    });
    model?.close(); model = null;
    const outlinedRows = trying.filter(row => outlines.has(row.sourceSha256!));
    for (const from of new Set(outlinedRows.map(row => row.folder ?? 'method'))) {
      const outlined = outlinedRows.filter(row => (row.folder ?? 'method') === from), [binding, receipt] = await Promise.all(['run.json', 'receipt.json'].map(async name => JSON.parse((await batchRead(join(out, from, name))).toString('utf8')) as Record<string, unknown>));
      const folder = `${place}/${hash(canonical([options.binding, from, outlined.map(row => [row.source, row.sourceSha256])])).slice(0, 16)}`;
      const made = await options.method({ out: join(out, folder), sources: outlined.map(({ source }) => source), draftsOnly: FIRST_OUTLINE_HOLD, ...learnedAsIn(binding!, receipt!, options.everySource),
        execute: async work => {
          const sourceSha256 = hash(work.bytes), outline = outlines.get(sourceSha256);
          if (!outline) throw new Error('The photo changed during the run.');
          return executeMethodWork(work, getDecoder, async () => ({ shown: { sourceSha256, outline } }));
        } });
      for (const row of made) if (isDraftHeldFor(row, FIRST_OUTLINE_HOLD)) shown.set(row.source, { row, folder });
    }
  } catch (error) { unavailable = message(error).split('\n', 1)[0]!; failed ||= Math.max(1, asked - shown.size); }
  finally { model?.close(); await decoder?.then(open => open.close(), () => undefined); }
  if (unavailable !== undefined) log(`First outline: could not finish (${unavailable}). The photos it did not reach are held as before.`);
  log(`First outline: ${shown.size} of ${asked} with a picture to look at, in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  return { shown, summary: { asked, shown: shown.size, ...(failed ? { failed } : {}), ...(unavailable !== undefined ? { unavailable } : {}) } };
}

interface Copy { readonly full: ShownPhoto; readonly small: ShownPhoto }
async function openCopy(bytes: Uint8Array, sha256: string, getDecoder: () => ReturnType<typeof startBrowserColorDecoder>): Promise<Copy | null> {
  if (hash(bytes) !== sha256) throw new Error('The photo changed during the run.');
  const decoded = await decodeSourceSrgbOrRaw(bytes, getDecoder);
  if (!decoded.ok) return null;
  const { width, height, data: rgba } = localMethodWorkingSource(decoded.source, SHOWN_EDGE);
  return { full: decoded.source, small: { width, height, rgba } };
}

/** Undefined where this photo was not looked at before, null where nothing was found in it. */
async function readPlace(folder: string, sha: string): Promise<ShownBox | null | undefined> {
  try {
    const { box } = JSON.parse(await readFile(join(folder, sha + '.json'), 'utf8')) as { box: ShownBox | null };
    if (box) await lstat(join(folder, sha + '.png'));
    return box;
  } catch { return undefined; }
}

/** Undefined where this photo was not tried before, null where nothing was found in it. */
async function readOutline(folder: string, sha: string): Promise<Outline | null | undefined> {
  try {
    const value = JSON.parse(await readFile(join(folder, sha + '.json'), 'utf8')) as unknown;
    if (!isRecord(value)) return undefined;
    if (value.nothing === true) return null;
    const alpha = new Uint8Array(gunzipSync(await readFile(join(folder, sha + '.gz'))));
    return hash(alpha) === value.alphaSha256 ? { width: value.width as number, height: value.height as number, places: value.places as ShownBox[], alpha } : undefined;
  } catch { return undefined; }
}
