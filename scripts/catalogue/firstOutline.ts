import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { outlineInBox, type FindObject, type ShownBox, type ShownPhoto } from '@/lib/automation/generalImage/shownOutline';
import { isMethodOutlineFailure } from '@/lib/automation/project/jobs/heldOutlineReceipt';
import { lookCloser } from '@/lib/automation/project/jobs/shownOutlinePlaces';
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

/** Held for its outline, or as a room, and nothing else. */
export const firstOutlineAnswers = (row: MethodRunRow): boolean => row.status === 'needs-check' && row.sourceSha256 !== null && !row.outputs.length
  && isMethodOutlineFailure(row.failures.filter(failure => !failure.startsWith('room-scene:')));

/** Tries every photo once. Never throws: what goes wrong is told in the summary, and each photo keeps what it had. */
export async function runFirstOutlines(options: {
  readonly input: string; readonly out: string; readonly look: unknown; readonly rows: readonly ReleaseMethodRow[];
  /** Every photo of the folder: what shared logos and captions are learned from. */
  readonly everySource: readonly string[];
  /** Everything that decides a picture. Without the version of the code in it nothing of an earlier run is used again. */
  readonly engine: string | undefined; readonly binding: unknown;
  /** Photos the device is sure show no person. */
  readonly withoutPerson: (sources: readonly string[]) => Promise<ReadonlySet<string>>;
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
    const clear = await options.withoutPerson(rows.map(({ source }) => source)), trying = rows.filter(({ source }) => clear.has(source));
    asked = trying.length;
    if (!asked) return { shown, summary: { asked, shown: 0 } };
    log(`First outline: ${asked} held photo(s) get a picture to look at, on this device.`);
    const place = `${FIRST_OUTLINE_FOLDER}/${hash(canonical([options.engine ?? crypto.randomUUID(), options.look])).slice(0, 16)}`, saved = join(out, place, 'outlines');
    for (const path of [join(out, FIRST_OUTLINE_FOLDER), join(out, place), saved]) await directory(path);
    const background = lookBackground(options.look);
    let failures = 0;
    for (const [i, row] of trying.entries()) {
      const sha = row.sourceSha256!, before = await readOutline(saved, sha);
      if (before !== undefined) { if (before) outlines.set(sha, before); continue; }
      const from = performance.now();
      try {
        const outline = await outlineFirst(await batchRead(join(input, row.source)), sha, find, getDecoder, background);
        if (outline) await writeFile(join(saved, sha + '.gz'), gzipSync(outline.alpha, { level: 1 }), { mode: 0o600 });
        await atomic(saved, sha + '.json', outline ? { width: outline.width, height: outline.height, places: outline.places, alphaSha256: hash(outline.alpha) } : { nothing: true });
        if (outline) outlines.set(sha, outline);
        failures = 0;
        log(`First outline [${i + 1}/${asked}] ${JSON.stringify(row.source)} ${outline ? 'outlined' : 'nothing found'} in ${((performance.now() - from) / 1000).toFixed(1)} s`);
      } catch (error) {
        failed++;
        // Two in a row is the finder, not the photos.
        if (++failures === 2) { failed += asked - i - 1; unavailable = message(error).split('\n', 1)[0]!; break; }
        log(`First outline [${i + 1}/${asked}] ${JSON.stringify(row.source)} could not be tried: ${message(error).split('\n', 1)[0]!}`);
      }
    }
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

async function outlineFirst(bytes: Uint8Array, sha256: string, find: FindObject, getDecoder: () => ReturnType<typeof startBrowserColorDecoder>, background: ReturnType<typeof lookBackground>): Promise<Outline | null> {
  if (hash(bytes) !== sha256) throw new Error('The photo changed during the run.');
  const decoded = await decodeSourceSrgbOrRaw(bytes, getDecoder);
  if (!decoded.ok) return null;
  const { source: full } = decoded, small = localMethodWorkingSource(full, SHOWN_EDGE), copy: ShownPhoto = { width: small.width, height: small.height, rgba: small.data };
  const [box] = await placesToName(copy, find, 1), alpha = box ? await outlineInBox(copy, box, find) : null;
  if (!alpha) return null;
  const { width, height } = copy;
  return { width, height, alpha, places: lookCloser(full, copy, { width, height, alpha }, background).places };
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
