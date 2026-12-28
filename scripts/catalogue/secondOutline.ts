import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { engineSettingsPath, readEngineSettings } from '../generalImageWorker/engineSettings';
import { openNativeOutline, OUTLINE_NATIVE_MODEL_ID, OUTLINE_NATIVE_SIZE, OUTLINE_NATIVE_VERSION, OUTLINE_NATIVE_WEIGHTS_SHA256,
  outlineModelInput, outlineNativeConfiguration, resizeTent } from '../generalImageWorker/outlineNativeRunner';
import { decodeSourceSrgb } from '../marketplaceBatch/decode';
import { batchRead, verifyBatchArtifacts } from './batchJournal';
import { canonical, hash } from './identity';
import type { MethodRunRow } from './methodRun';
import { atomic, directory, message } from './storage';

/**
 * A second try at photos whose own outline failed and that have no picture: another on-device model draws the outline, and
 * Method runs again with it into a folder of its own. Nothing Method made is touched, and a photo whose second try does not
 * pass Method's checks keeps what it had.
 *
 * What comes out is only ever a draft of a held photo. The checks measure an outline, not whether the whole product is in
 * it: on 72 photos from other shops they passed a cut-out with holes in the product. Do not release or count one as finished.
 */
export const SECOND_OUTLINE_FOLDER = 'second-outline';
export const SECOND_OUTLINE_NOTE = 'The usual outline failed here, so a second on-device model cut out what it took for the product. That can be a person or a prop, or miss part of the product. Nothing has checked it, so compare it with the original.';
/** Method's only reason to hold a photo that passed its checks with a second outline: read alone, that run releases nothing either. */
export const SECOND_OUTLINE_HOLD = `second-outline: ${SECOND_OUTLINE_NOTE}`;

type Photo = { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
interface OutlineMaker {
  readonly runtime: string;
  /** The outline at the photo's own size, or why there is none. A throw means the model itself failed. */
  outline(photo: Photo): Promise<{ readonly alpha: Uint8Array; readonly peakRssBytes?: number } | { readonly refused: string }>;
  close(): Promise<void>;
}
export interface SecondOutlineModel {
  readonly name: string;
  /** Changes with anything that can change an outline: saved outlines and a finished release count only for the same one. */
  readonly identity: string;
  asks(row: MethodRunRow): boolean;
  /** Throws, in words for the person, when the model cannot run. */
  open(): Promise<OutlineMaker>;
}

const OUTLINE_FAILURES: ReadonlySet<string> = new Set(['not-separated', 'no-subject', 'low-contrast', 'model-unsure', 'edge-disagreement',
  'implausible-subject-size', 'contradicts-classical-mask', 'split-subject', 'subject-prompt-not-found', 'person-or-animal']);
/** Text and logos in the way, and a photo that carries its own outline: another outline answers neither. */
const OTHER_ROUTES: ReadonlySet<string> = new Set(['mark-evidence', 'source-alpha']);

const bySource = (a: { readonly source: string }, b: { readonly source: string }) => a.source < b.source ? -1 : a.source > b.source ? 1 : 0;
const failuresOf = (row: MethodRunRow) => row.failures.flatMap(failure => failure.split('; ')).map(token => token.trim());
function routeOf(row: MethodRunRow): string | null {
  const admission = isRecord(row.execution) ? row.execution.subjectAdmission : undefined;
  return isRecord(admission) && typeof admission.route === 'string' ? admission.route : null;
}

/** Method could not outline the product, has no picture, and has no other reason to hold the photo. */
export function outlineFailed(row: MethodRunRow): boolean {
  const route = routeOf(row), failures = failuresOf(row);
  if (row.status !== 'needs-check' || row.outputs.length || row.sourceSha256 === null || !failures.length || route === null || OTHER_ROUTES.has(route)) return false;
  // On a plain backdrop the outline itself was found and only its pieces are in question.
  return failures.every(token => OUTLINE_FAILURES.has(token) || token.startsWith('mask covers') || (token === 'more-than-one-product' && route !== 'plain-background'));
}

function nativeModel(settings: Awaited<ReturnType<typeof readEngineSettings>>): SecondOutlineModel[] {
  const python = settings['outline-python'], weights = settings['outline-weights'];
  if (python === undefined && weights === undefined) return [];
  return [{
    name: OUTLINE_NATIVE_MODEL_ID, identity: `${OUTLINE_NATIVE_MODEL_ID}:${OUTLINE_NATIVE_WEIGHTS_SHA256}:${OUTLINE_NATIVE_VERSION}`,
    asks: outlineFailed,
    async open() {
      const child = await openNativeOutline(outlineNativeConfiguration(python, weights)!);
      return { runtime: child.runtime, close: () => child.close(), async outline(photo) {
        const { alpha, peakRssBytes } = await child.outline(outlineModelInput(photo));
        return { alpha: resizeTent(alpha, OUTLINE_NATIVE_SIZE, OUTLINE_NATIVE_SIZE, 1, photo.width, photo.height), peakRssBytes };
      } };
    },
  }];
}

/** The models this machine has for a second try, best first; none unless a person set one up. */
export async function secondOutlineModels(env: NodeJS.ProcessEnv = process.env): Promise<readonly SecondOutlineModel[]> {
  // Method reads the same file and says what is wrong with it.
  const settings = await readEngineSettings(engineSettingsPath(env)).catch(() => null);
  return settings ? nativeModel(settings) : [];
}

export interface SecondOutlinePhoto {
  readonly source: string; readonly model: string;
  /** `not-used`: Method's checks refused the picture. `no-outline`: the model gave none. `failed`: it could not answer, so another run tries again. `kept`: a person accepted its picture in an earlier run. */
  readonly status: 'kept' | 'shown' | 'not-used' | 'no-outline' | 'failed'; readonly reason?: string;
}
export interface SecondOutlineSummary {
  readonly asked: number; readonly shown: number; readonly kept?: number;
  /** `failed` counts the photos the model could not answer, also when another model did. */
  readonly models: readonly { readonly name: string; readonly identity: string; readonly asked: number; readonly shown: number; readonly failed?: number; readonly runtime?: string; readonly unavailable?: string }[];
  readonly photos: readonly SecondOutlinePhoto[];
}
export interface SecondOutlineOutcome {
  readonly summary: SecondOutlineSummary;
  /** Method's row for each photo with a picture to show, and the folder, relative to `out`, that holds it. */
  readonly shown: ReadonlyMap<string, { readonly row: MethodRunRow; readonly folder: string; readonly model: string }>;
}

interface Receipt {
  readonly schema: 'second-outline-v1'; readonly name: string; readonly model: string; readonly runtime: string; readonly sourceSha256: string;
  readonly outlineSha256?: string; readonly refused?: string; readonly milliseconds: number; readonly peakRssBytes?: number;
}

/** An opaque grey PNG, which `--mattes` reads as the outline. Hardly compressed: a 24 MP one takes seconds otherwise. */
const outlinePng = (alpha: Uint8Array, width: number, height: number): Buffer =>
  PNG.sync.write(Object.assign(new PNG({ width: 1, height: 1 }), { width, height, data: Buffer.from(alpha.buffer, alpha.byteOffset, alpha.byteLength) }),
    { colorType: 0, inputColorType: 0, inputHasAlpha: false, bitDepth: 8, deflateLevel: 1, filterType: 0 });

/** Outlines the photos, reusing saved answers. After two failures in a row the model is taken to be broken. */
async function outlinePhotos(model: SecondOutlineModel, input: string, folder: string, rows: readonly MethodRunRow[], log: (line: string) => void) {
  const mattes = join(folder, 'outlines'), receipts = join(folder, 'receipts');
  for (const path of [folder, mattes, receipts]) await directory(path);
  const answers = new Map<string, { made: true } | { refused: string } | { failed: string }>();
  let maker = null as OutlineMaker | null, runtime: string | undefined, unavailable: string | undefined, failures = 0;
  try {
    for (const row of rows) {
      const sha = row.sourceSha256!, file = join(mattes, sha + '.png');
      const saved = await readFile(join(receipts, sha + '.json'), 'utf8').then(text => JSON.parse(text) as Receipt).catch(() => null);
      if (saved?.model === model.identity && saved.sourceSha256 === sha
        && (saved.refused !== undefined || saved.outlineSha256 === await readFile(file).then(hash, () => null))) {
        answers.set(row.source, saved.refused !== undefined ? { refused: saved.refused } : { made: true });
        runtime ??= saved.runtime;
        continue;
      }
      if (unavailable !== undefined) { answers.set(row.source, { failed: unavailable }); continue; }
      try {
        const started = performance.now();
        const bytes = await readFile(join(input, row.source));
        if (hash(bytes) !== sha) throw new Error('the photo changed during the run');
        const decoded = await decodeSourceSrgb(bytes);
        if (!decoded.ok) { answers.set(row.source, { refused: decoded.reason }); continue; }
        try { maker ??= await model.open(); } catch (error) { unavailable = message(error).split('\n', 1)[0]!; throw error; }
        runtime = maker.runtime;
        const { source } = decoded, made = await maker.outline(source);
        const png = 'refused' in made ? null : outlinePng(made.alpha, source.width, source.height);
        if (png) await writeFile(file, png, { mode: 0o600 });
        const milliseconds = Math.round(performance.now() - started);
        const receipt: Receipt = { schema: 'second-outline-v1', name: model.name, model: model.identity, runtime: maker.runtime, sourceSha256: sha, milliseconds,
          ...('refused' in made ? { refused: made.refused } : { outlineSha256: hash(png!), ...(made.peakRssBytes ? { peakRssBytes: made.peakRssBytes } : {}) }) };
        await atomic(receipts, sha + '.json', receipt);
        answers.set(row.source, 'refused' in made ? { refused: made.refused } : { made: true });
        failures = 0;
        log(`Second outline [${answers.size}/${rows.length}] ${JSON.stringify(row.source)} ${'refused' in made ? made.refused : 'outlined'} in ${(milliseconds / 1000).toFixed(1)} s`);
      } catch (error) {
        const reason = message(error).split('\n', 1)[0]!;
        answers.set(row.source, { failed: reason });
        await maker?.close(); maker = null;
        if (++failures === 2) unavailable ??= reason;
      }
    }
  } finally { await maker?.close(); }
  return { mattes, answers, runtime, unavailable };
}

/** Finished, passed every check, and held only because its run makes nothing but drafts (`draftsOnly`). */
export const isDraftHeldFor = (row: MethodRunRow, hold: string) => row.failures.length === 1 && row.failures[0] === hold && row.outputs.length > 0;

/**
 * The pictures of earlier second tries (or, with another `top` and `hold`, first outlines) that a person accepted, found by their bytes: they stay when the models of this
 * machine change or are gone. A photo is known by its bytes, since its name may have changed since.
 */
export async function acceptedSecondOutlines<Held extends { readonly source: string; readonly sourceSha256: string | null }>(
  out: string, held: readonly Held[], accepted: (photo: Held, outputs: MethodRunRow['outputs']) => boolean, top = SECOND_OUTLINE_FOLDER, hold = SECOND_OUTLINE_HOLD): Promise<SecondOutlineOutcome['shown']> {
  const kept = new Map<string, { row: MethodRunRow; folder: string; model: string }>();
  const list = (path: string) => readdir(join(out, path)).then(names => names.sort(), () => []);
  const read = (path: string) => batchRead(join(out, path)).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown).catch(() => null);
  for (const place of await list(top)) for (const run of await list(`${top}/${place}`)) {
    const folder = `${top}/${place}/${run}`, receipt = await read(`${folder}/receipt.json`);
    if (!isRecord(receipt) || !Array.isArray(receipt.rows)) continue;
    for (const row of (receipt.rows as MethodRunRow[]).filter(row => isDraftHeldFor(row, hold))) for (const photo of held) {
      if (photo.sourceSha256 !== row.sourceSha256 || kept.has(photo.source) || !accepted(photo, row.outputs) || !await verifyBatchArtifacts(join(out, folder), row.outputs)) continue;
      const outline = await read(`${top}/${place}/receipts/${row.sourceSha256}.json`);
      kept.set(photo.source, { row, folder, model: isRecord(outline) && typeof outline.name === 'string' ? outline.name : 'unknown' });
    }
  }
  return kept;
}

/** Adds the accepted pictures of earlier runs to what this run made, which never asked about those photos. */
export function withAcceptedOutlines(outcome: SecondOutlineOutcome | null, kept: SecondOutlineOutcome['shown']): SecondOutlineOutcome | null {
  if (!kept.size) return outcome;
  const { shown, summary } = outcome ?? { shown: new Map(), summary: { asked: 0, shown: 0, models: [], photos: [] } };
  const photos = [...summary.photos, ...[...kept].map(([source, { model }]) => ({ source, model, status: 'kept' as const }))];
  return { shown: new Map([...shown, ...kept]), summary: { ...summary, kept: kept.size, photos: photos.sort(bySource) } };
}

/**
 * Tries each model in turn on the photos that still have no picture. Null when there is nothing to try. Never throws: a
 * second try that goes wrong is told in the summary, and every photo keeps what it had.
 */
export async function runSecondOutline(options: {
  readonly input: string; readonly out: string; readonly rows: readonly MethodRunRow[]; readonly models: readonly SecondOutlineModel[];
  /** Everything else that decides a picture (the Look, the whole folder, the options): another one never continues this run's folder. */
  readonly binding: unknown;
  readonly method: (part: { readonly out: string; readonly sources: string[]; readonly mattes: string; readonly draftsOnly: string }) => Promise<readonly MethodRunRow[]>;
  readonly log?: (line: string) => void;
}): Promise<SecondOutlineOutcome | null> {
  const log = options.log ?? (() => {});
  const shown = new Map<string, { row: MethodRunRow; folder: string; model: string }>(), photos = new Map<string, SecondOutlinePhoto>();
  const models: SecondOutlineSummary['models'][number][] = [];
  for (const model of options.models) {
    const rows = options.rows.filter(row => !shown.has(row.source) && model.asks(row)).sort(bySource);
    if (!rows.length) continue;
    log(`Second outline: ${rows.length} photo(s) without an outline are tried with ${model.name}, on this device.`);
    const place = `${SECOND_OUTLINE_FOLDER}/${hash(model.identity).slice(0, 16)}`;
    let runtime: string | undefined, unavailable: string | undefined;
    let failed = 0;
    const note = (source: string, status: SecondOutlinePhoto['status'], reason?: string) => {
      if (status === 'failed') failed++;
      photos.set(source, { source, model: model.name, status, ...(reason ? { reason } : {}) });
    };
    try {
      await directory(join(options.out, SECOND_OUTLINE_FOLDER));
      const made = await outlinePhotos(model, options.input, join(options.out, place), rows, log);
      ({ runtime, unavailable } = made);
      for (const [source, answer] of made.answers) if ('refused' in answer) note(source, 'no-outline', answer.refused); else if ('failed' in answer) note(source, 'failed', answer.failed);
      const outlined = rows.filter(row => 'made' in (made.answers.get(row.source) ?? {}));
      if (outlined.length) {
        const folder = `${place}/${hash(canonical([options.binding, outlined.map(row => [row.source, row.sourceSha256])])).slice(0, 16)}`;
        for (const row of await options.method({ out: join(options.out, folder), sources: outlined.map(({ source }) => source), mattes: made.mattes, draftsOnly: SECOND_OUTLINE_HOLD })) {
          if (isDraftHeldFor(row, SECOND_OUTLINE_HOLD)) { shown.set(row.source, { row, folder, model: model.name }); note(row.source, 'shown'); }
          else note(row.source, 'not-used', row.failures[0]);
        }
      }
    } catch (error) {
      unavailable = message(error).split('\n', 1)[0]!;
      failed = 0;
      for (const { source } of rows) if (!shown.has(source)) note(source, 'failed', unavailable);
    }
    if (unavailable !== undefined) log(`Second outline: ${model.name} is set up but could not finish (${unavailable}). The photos it did not reach are held as before.`);
    models.push({ name: model.name, identity: model.identity, asked: rows.length, shown: [...shown.values()].filter(item => item.model === model.name).length,
      ...(failed ? { failed } : {}), ...(runtime !== undefined ? { runtime } : {}), ...(unavailable !== undefined ? { unavailable } : {}) });
  }
  if (!models.length) return null;
  const list = [...photos.values()].sort(bySource);
  return { shown, summary: { asked: list.length, shown: shown.size, models, photos: list } };
}

interface SecondOutlineTotals {
  readonly asked: number; readonly shown: number; readonly kept?: number;
  readonly models: readonly { readonly name: string; readonly unavailable?: string }[];
}

/** Over the folders of a recursive release: the counts, and each model that could not finish once per reason. */
export function secondOutlineTotals(summaries: readonly SecondOutlineSummary[]): SecondOutlineTotals | undefined {
  if (!summaries.length) return undefined;
  const sum = (pick: (summary: SecondOutlineSummary) => number) => summaries.reduce((total, summary) => total + pick(summary), 0);
  const kept = sum(summary => summary.kept ?? 0), models = new Map<string, SecondOutlineTotals['models'][number]>();
  for (const { name, unavailable } of summaries.flatMap(summary => summary.models)) models.set(canonical([name, unavailable ?? null]), { name, ...(unavailable !== undefined ? { unavailable } : {}) });
  return { asked: sum(summary => summary.asked), shown: sum(summary => summary.shown), ...(kept ? { kept } : {}), models: [...models.values()] };
}

/** For a report: null and "nothing set up" read the same. */
export const secondOutlineLine = ({ asked, shown, kept, models }: SecondOutlineTotals): string =>
  `second outline: ${asked} photo(s) tried, ${shown} with a picture to look at` + (kept ? `, ${kept} you accepted earlier kept` : '') + models.filter(model => model.unavailable).map(model => `; ${model.name} could not finish (${model.unavailable})`).join('');
