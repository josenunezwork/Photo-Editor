/**
 * `npm run automation:run -- --automation FILE --in DIR --out DIR [--recursive]`
 *
 * Repeats a recorded automation (draft ADR rec-automate, decision 12) on a
 * folder of photos, headless and offline. Only the "same on every photo" tier
 * runs here, through the role-program catalogue runner. Steps that change the
 * document (text, layer properties) need the app: every photo is then held as
 * `needs-the-app` and nothing is written but `report.json`.
 *
 * Exit codes: 0 every photo released, 2 at least one photo held, 1 the file,
 * folders or flags are not usable. No provider is imported or called.
 */
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, realpath, rmdir, stat, lstat, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { canonicalStableJson, hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { sha256Text } from '@/lib/automation/core/digest';
import {
  createFallbackCataloguePorts, InMemoryLayerRenderCache, prepareRoleProgramCatalogue,
  runRoleProgramPhoto, summarizeRoleProgramCatalogue,
  type CataloguePhotoInput, type RoleProgramCatalogueContext,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import type { Verdict } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  projectRoleProgram, readProjectRoleMethod, ROLE_METHOD_SCHEMA, runProjectRoleMethodPhoto, type ProjectRoleMethod,
} from '@/lib/automation/generalImage/projectMethodSynthesis';
import { digestRoleProgram, RECORDED_HOLD_ONE_TEMPLATE_ID } from '@/lib/automation/generalImage/roleProgram';
import type {
  CatalogueOutlier, CatalogueOutlierReason, CataloguePhotoMeasurement, RoleMatteExpr, RoleProgram,
} from '@/lib/automation/generalImage/roleProgramTypes';
import {
  RECORDED_AUTOMATION_LIMITS,
} from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  importRecordedAutomationFileV1,
} from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { batchInput, batchJson, batchOutputRoot, batchRead, missing, refuseHeldOutPath } from '../catalogue/batchJournal';
import { firstSameFile } from '../catalogue/nameOnDisk';
import { publishNewFile } from '../catalogue/publishNewFile';
import { hash } from '../catalogue/identity';
import { inside } from '../catalogue/storage';
import { ROLE_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';

export type RecordedRunHoldReason = 'needs-the-app' | 'has-a-person' | 'needs-a-look' | 'could-not-read';

export interface RecordedRunRow {
  readonly input: string;
  readonly sha256: string | null;
  readonly status: 'released' | 'held';
  readonly output: string | null;
  readonly reason: RecordedRunHoldReason | null;
  /** Plain-language notes for a held row. */
  readonly notes: readonly string[];
}

/** Something in the photo folder that is no photo this run takes. Links are never followed. */
export interface RecordedRunLeftOut {
  readonly name: string;
  readonly kind: 'link' | 'other-file' | 'subfolder';
}

export interface RecordedRunReport {
  readonly schema: 'recorded-run-report-v1';
  readonly automation: { readonly name: string };
  /** The code that made these photos (scripts/methodLocalDigest/runCode.ts). Reports written before it was recorded lack it. */
  readonly code: string;
  readonly counts: { readonly photos: number; readonly released: number; readonly held: number };
  readonly heldByReason: Readonly<Record<string, number>>;
  readonly rows: readonly RecordedRunRow[];
  /** Reports written before it was recorded lack it. */
  readonly leftOut?: readonly RecordedRunLeftOut[];
}

class Usage extends Error {}

const SUPPORTED = ['.jpeg', '.jpg', '.png', '.webp'];
const MAX_PHOTO_BYTES = 128 * 1024 ** 2;
const STAGING = '.batch-pending';
const NOT_EMPTY = 'The output folder is not empty. Choose a new or empty folder.';

export const RECORDED_RUN_USAGE = 'Usage: npm run automation:run -- --automation FILE --in DIR --out DIR [--recursive]';

const RECORDED_RUN_HELP = [
  RECORDED_RUN_USAGE,
  '',
  'Repeats a saved recorded automation on a folder of photos locally (no uploads or model calls).',
  'Per-photo progress goes to stderr; the summary line and any error go to stdout.',
  'Exit codes: 0 all photos released, 2 at least one photo held (see report.json), 1 unusable file, folder or option.',
].join('\n');

function parseFlags(argv: readonly string[]): { automation: string; input: string; out: string; recursive: boolean } {
  const values = new Map<string, string>();
  let recursive = false;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]!;
    if (flag === '--') continue;
    if (flag === '--recursive') { recursive = true; continue; }
    if (flag !== '--automation' && flag !== '--in' && flag !== '--out') throw new Usage('Unknown option ' + flag + '. ' + RECORDED_RUN_USAGE);
    const value = argv[++index];
    if (value === undefined || value.startsWith('--') || values.has(flag)) throw new Usage(RECORDED_RUN_USAGE);
    values.set(flag, value);
  }
  const automation = values.get('--automation'), input = values.get('--in'), out = values.get('--out');
  if (!automation || !input || !out) throw new Usage(RECORDED_RUN_USAGE);
  for (const path of [automation, input, out]) if (/holdout|heldout/iu.test(path)) throw new Usage('Held-out paths are refused.');
  return { automation, input, out, recursive };
}

async function readAutomation(path: string): Promise<RecordedAutomationV1> {
  const checked = refuseHeldOutPath(path);
  const info = await stat(checked).catch(() => null);
  if (!info?.isFile()) throw new Usage('The automation file was not found.');
  if (info.size > RECORDED_AUTOMATION_LIMITS.maxJsonBytes * 2) throw new Usage('The automation file is too large.');
  const text = await readFile(checked, 'utf8');
  // File rules only: duplicate keys, size, and steps a file may not carry.
  // Any stored `compiled` field is stripped by import and rebuilt on-device.
  if (!hasNoDuplicateJsonKeys(text, 64)) throw new Usage('This automation file cannot be used: repeated keys.');
  const imported = importRecordedAutomationFileV1(text);
  if (imported.status === 'refused') throw new Usage('This automation file cannot be used: ' + imported.errors.join(' '));
  return imported.automation;
}

function matteRefersTo(expr: RoleMatteExpr, role: string): boolean {
  if ('role' in expr) return expr.role === role;
  if ('part' in expr) return expr.part === role;
  if ('union' in expr) return expr.union.some(item => matteRefersTo(item, role));
  if ('intersect' in expr) return expr.intersect.some(item => matteRefersTo(item, role));
  if ('minus' in expr) return expr.minus.some(item => matteRefersTo(item, role));
  if ('ring' in expr) return matteRefersTo(expr.ring, role);
  if ('holesOf' in expr) return matteRefersTo(expr.holesOf, role);
  if ('box' in expr) return expr.of !== undefined && matteRefersTo(expr.of, role);
  return matteRefersTo(expr.not, role);
}

function outlierReasonApplies(template: RoleProgram, reason: CatalogueOutlierReason): boolean {
  // The in-app role-method path has no absolute fill or centering hold; keeping
  // detectCatalogueOutliers' backdrop-threshold fill/centering checks over-holds
  // clean framed edits (for example when brightening a pale surround).
  if (reason === 'fill-outlier' || reason === 'centering-outlier') return false;
  const hasFrame = template.reframe?.kind === 'frame';
  const layers = [...template.pre, ...template.post];
  if (reason === 'subject-missing' || reason === 'subject-unreliable') {
    return hasFrame
      || template.templateId === RECORDED_HOLD_ONE_TEMPLATE_ID
      || layers.some(layer => matteRefersTo(layer.where, 'subject') || (layer.protect !== undefined && matteRefersTo(layer.protect, 'subject')));
  }
  if (reason === 'background-residual-outlier' || reason === 'white-balance-outlier') {
    return (template.reframe?.kind === 'frame' && Array.isArray(template.reframe.padding))
      || layers.some(layer => layer.kind === 'patch' && 'fill' in layer.source && matteRefersTo(layer.where, 'backdrop'));
  }
  return true;
}

/**
 * Decides whether a photo rendered by the role-program runner must be held after
 * `summarizeRoleProgramCatalogue` / `detectCatalogueOutliers`, mirroring the
 * in-app role-method holds (including `no-measured-change`) without over-holding
 * unframed edits or framed fill/centering variations.
 */
export function recordedCatalogueHold(
  template: RoleProgram,
  rawVerdict: Verdict,
  finalized: Readonly<{
    readonly sourceSha256?: string;
    readonly outputSha256?: string;
    readonly measurement: CataloguePhotoMeasurement;
    readonly verdict: Verdict;
    readonly outlier: CatalogueOutlier | null;
  }>,
  holdPerson: boolean,
): { readonly reason: RecordedRunHoldReason; readonly notes: readonly string[] } | null {
  const m = finalized.measurement;
  if (holdPerson && m.personDetected) {
    return { reason: 'has-a-person', notes: ['A person was found in this photo.'] };
  }
  const notes: string[] = [];
  const addNote = (note: string) => { if (note && !notes.includes(note)) notes.push(note); };
  if (rawVerdict.state !== 'clean') {
    for (const doubt of rawVerdict.doubts) addNote(doubt.note);
    if (!notes.length) addNote('This photo needs a look before release.');
  }
  const outlier = finalized.outlier;
  if (outlier) {
    // detectCatalogueOutliers pushes one extra doubt per non-gating-doubt reason in order.
    const extraDoubts = outlier.doubts.slice(rawVerdict.doubts.length);
    let extraIndex = 0;
    for (const reason of outlier.reasons) {
      const doubt = reason === 'gating-doubt' ? undefined : extraDoubts[extraIndex++];
      if (!outlierReasonApplies(template, reason)) continue;
      addNote(doubt?.note ?? (reason === 'gating-doubt' ? outlier.note : reason));
    }
  }
  const expectedW = template.reframe ? (template.reframe.width || m.width) : m.width;
  const expectedH = template.reframe ? (template.reframe.height || m.height) : m.height;
  if (m.outputWidth !== expectedW || m.outputHeight !== expectedH) {
    addNote(`Rendered ${m.outputWidth} × ${m.outputHeight} px instead of ${expectedW} × ${expectedH} px.`);
  }
  if (
    !notes.length
    && finalized.sourceSha256 !== undefined
    && finalized.outputSha256 !== undefined
    && finalized.sourceSha256 === finalized.outputSha256
    && m.width === m.outputWidth
    && m.height === m.outputHeight
  ) {
    addNote('The automation made no measured change to this photo.');
  }
  return notes.length ? { reason: 'needs-a-look', notes } : null;
}

const TONE_NOTES: Readonly<Record<string, string>> = {
  'tone-check-unsupported': 'Match brightness across the set can only be checked for a plain exposure on the product. Open it in the app to review.',
  'outside-set-median:exposureLog2': "Its brightness is still too far from the set's median after matching.",
  'measurement-missing:exposureLog2': "Its brightness could not be measured against the set's median.",
};
const TONE_UNCHECKED_NOTE = 'Match brightness across the set could not be checked.';

function hasSetMedianLayer(template: RoleProgram): boolean {
  return [...template.pre, ...template.post].some(layer => layer.kind === 'adjust' && layer.toneSync?.mode === 'set-median');
}

/**
 * The app's set-median tone check (`scoreAgainstRun` / `setMedianCheckSupported` in projectMethodSynthesis) is not
 * exported, so the CLI reaches it through the app's own runner: an in-memory method for this program whose proof
 * carries one placeholder sample with no metrics. With no approved metrics the sample-range part of the score is
 * empty, so the only reasons the app can add are its set-median ones, which depend on the program, the run median and
 * the tone move alone. The record never leaves this process and is never written. Null (refused) holds fail-closed.
 */
async function setMedianToneScorer(template: RoleProgram): Promise<ProjectRoleMethod | null> {
  const program = projectRoleProgram(template);
  if (!program) return null;
  // Same limits as projectMethodSynthesis' METHOD_BUDGET; a record past them fails the read, which holds every row.
  const budget = { maxDepth: 24, maxNodes: 4_200, maxStringCodeUnits: 120_000, maxUtf8Bytes: 250_000 };
  const hashRecord = (record: object, domain: string) => sha256Text(canonicalStableJson(record, budget), { domain });
  const placeholder = await sha256Text('no approved samples', { domain: 'recorded-run-tone-check-v1' });
  const proofSchema = 'project-role-method-proof-v1';
  const proofBody = { schema: proofSchema, programDigest: await digestRoleProgram(program),
    samples: [{ photoId: 'recorded-run', sourceDigest: placeholder, outputDigest: placeholder, metrics: {} }] };
  const proof = { ...proofBody, digest: await hashRecord(proofBody, proofSchema) };
  const body = { schema: ROLE_METHOD_SCHEMA, methodId: randomUUID(), version: 1, parentDigest: null, program, proof };
  return readProjectRoleMethod({ ...body, contentDigest: await hashRecord(body, ROLE_METHOD_SCHEMA) }).catch(() => null);
}

/** Plain notes for the app's set-median holds on one photo, or none when the app's tone check passes it. */
async function setMedianToneHold(scorer: ProjectRoleMethod | null, photo: CataloguePhotoInput,
  setSummary: NonNullable<RoleProgramCatalogueContext['preSetSummary']>): Promise<readonly string[]> {
  if (!scorer) return [TONE_UNCHECKED_NOTE];
  // Person protection stays with the CLI's own holds; `clear` only lets the app path reach its tone check.
  const result = await runProjectRoleMethodPhoto(scorer, { photoId: photo.photoId, source: photo.source, setSummary, peopleChecked: 'clear' })
    .catch(() => null);
  if (!result) return [TONE_UNCHECKED_NOTE];
  if (result.raster) return [];
  const notes = result.confidence.reasons.flatMap(reason => TONE_NOTES[reason] ?? []);
  // Any other hold by the app's runner here is one the CLI's own checks missed: hold it too (fail-closed).
  return notes.length ? notes : ['The app holds this photo too: ' + (result.confidence.reasons.join(', ') || 'needs a look') + '.'];
}

async function stageOutput(out: string, bytes: Uint8Array): Promise<string> {
  const pending = join(out, STAGING, randomUUID());
  const handle = await open(pending, 'wx');
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close().catch(() => undefined);
    await unlink(pending).catch(() => undefined);
    throw error;
  }
  await handle.close();
  return pending;
}

async function publishStaged(out: string, name: string, pending: string): Promise<void> {
  const target = resolve(out, refuseHeldOutPath(name));
  if (!inside(out, target) || target === out) throw new Error('Unsafe batch output path: ' + name);
  if (name.includes('/')) await mkdir(join(out, dirname(name).split('/').join(sep)), { recursive: true });
  if (await realpath(dirname(target)) !== dirname(target)) throw new Error('Unsafe batch output path: ' + name);
  await publishNewFile(pending, target);
}

async function listPhotos(root: string, recursive: boolean): Promise<{ names: string[]; leftOut: RecordedRunLeftOut[] }> {
  const found: string[] = [], leftOut: RecordedRunLeftOut[] = [];
  async function walk(relative: string): Promise<void> {
    const entries = await readdir(join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      refuseHeldOutPath(entry.name);
      if (entry.name.startsWith('.')) continue;
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory() && recursive) await walk(path);
      else if (entry.isFile() && SUPPORTED.includes(extname(entry.name).toLowerCase())) found.push(path);
      else leftOut.push({ name: path, kind: entry.isSymbolicLink() ? 'link' : entry.isDirectory() ? 'subfolder' : 'other-file' });
    }
  }
  await walk('');
  // Plain code-unit order: the same on every machine.
  return { names: found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)), leftOut: leftOut.sort((a, b) => (a.name < b.name ? -1 : 1)) };
}

/** What the folder held beside the photos, in one sentence, or nothing when it held nothing else. */
function leftOutWords(leftOut: readonly RecordedRunLeftOut[]): string {
  if (!leftOut.length) return '';
  const count = (kind: RecordedRunLeftOut['kind'], one: string, many: string) => {
    const number = leftOut.filter(item => item.kind === kind).length;
    return number ? [`${number.toString()} ${number === 1 ? one : many}`] : [];
  };
  const subfolders = count('subfolder', 'subfolder', 'subfolders');
  return ` ${leftOut.length.toString()} other ${leftOut.length === 1 ? 'thing' : 'things'} in the folder ${leftOut.length === 1 ? 'was' : 'were'} not touched: `
    + [...count('link', 'link', 'links'), ...count('other-file', 'file of another kind', 'files of another kind'), ...subfolders].join(', ')
    + (subfolders.length ? '. Add --recursive to take subfolders too.' : '.');
}

async function requireEmptyOutput(out: string): Promise<void> {
  const info = await lstat(out).catch(() => null);
  if (!info) return;
  if (!info.isDirectory()) throw new Usage('The output path is not a folder.');
  if ((await readdir(out)).length) throw new Usage(NOT_EMPTY);
}

/** Takes the empty output folder for this run alone: of two runs started together, `mkdir` lets one through. */
async function claimOutput(out: string): Promise<void> {
  await requireEmptyOutput(out);
  await mkdir(out, { recursive: true });
  await mkdir(join(out, STAGING)).catch((error: unknown) => {
    throw (error as NodeJS.ErrnoException).code === 'EEXIST' ? new Usage('Another run is writing into the output folder. Choose a new or empty folder.') : error;
  });
  // The other run may have finished between the two looks. On a USB stick macOS adds a `._` file to every folder made there.
  if ((await readdir(out)).some(name => name !== STAGING && name !== '._' + STAGING)) {
    await rmdir(join(out, STAGING));
    throw new Usage(NOT_EMPTY);
  }
}

/** A result has a longer name than its photo; found out here, not after the whole folder is rendered. */
async function requireShortNames(out: string, names: readonly string[], outputs: readonly string[]): Promise<void> {
  for (const [index, output] of outputs.entries()) {
    await lstat(join(out, basename(output))).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENAMETOOLONG') throw new Usage(`The name of ${names[index]!} is too long to add "-result" to it. Give it a shorter name.`);
    });
  }
}

function heldRow(input: string, sha256: string | null, reason: RecordedRunHoldReason, notes: readonly string[]): RecordedRunRow {
  return { input, sha256, status: 'held', output: null, reason, notes };
}

export function recordedRunReport(name: string, rows: readonly RecordedRunRow[], leftOut: readonly RecordedRunLeftOut[] = []): RecordedRunReport {
  const heldByReason: Record<string, number> = {};
  for (const row of rows) if (row.reason) heldByReason[row.reason] = (heldByReason[row.reason] ?? 0) + 1;
  const released = rows.filter(row => row.status === 'released').length;
  return {
    schema: 'recorded-run-report-v1', automation: { name }, code: ROLE_RUN_CODE_DIGEST,
    counts: { photos: rows.length, released, held: rows.length - released },
    heldByReason: Object.fromEntries(Object.entries(heldByReason).sort(([a], [b]) => (a < b ? -1 : 1))),
    rows, leftOut,
  };
}

/** Runs the whole command; returns the exit code and never throws for a usage problem. */
export async function runRecordedAutomation(
  argv: readonly string[],
  log: (line: string) => void,
  progress: (line: string) => void = () => undefined,
): Promise<0 | 1 | 2> {
  if (argv.some(arg => arg === '--help' || arg === '-h')) {
    log(RECORDED_RUN_HELP);
    return 0;
  }
  let claimed: string | undefined;
  try {
    const flags = parseFlags(argv);
    const automation = await readAutomation(flags.automation);
    const root = await batchInput(flags.input);
    if (!(await stat(root).catch(() => null))?.isDirectory()) throw new Usage('The photo folder was not found.');
    const notReady = automation.steps.filter(step => step.status !== 'decided');
    if (notReady.length) throw new Usage('This automation has ' + notReady.length.toString() + ' step(s) that cannot repeat or still need a decision. Open it in the app first.');
    const compiled = compileRecordedForReplayV1(automation);
    if (compiled.unrepeatable.length) {
      const held = new Set(compiled.unrepeatable.map(entry => entry.stepId));
      const named = automation.steps.filter(step => held.has(step.id)).map(step => JSON.stringify(step.say)).join(', ');
      throw new Usage('This automation has ' + held.size.toString() + ' step(s) that cannot repeat as recorded: ' + named + '. Open it in the app first.');
    }
    const needsApp = compiled.documentSteps.length > 0 || compiled.crops !== undefined || compiled.boxLayers.some(({ shape }) => shape) || automation.steps.some(step => step.kind === 'document');
    if (!compiled.roleProgram && !needsApp) throw new Usage('This automation has nothing to repeat.');
    const { names, leftOut } = await listPhotos(root, flags.recursive);
    if (!names.length) throw new Usage('No photos (PNG, JPEG or WebP) were found in the input folder.' + leftOutWords(leftOut));
    const outputs = names.map(name => name.replace(/\.[^./]+$/u, '') + '-result.png');
    const same = firstSameFile(outputs);
    if (same) throw new Usage(`Two photos would write the same output name: ${names[same[0]]!} and ${names[same[1]]!}. Rename one of them.`);
    const out = await batchOutputRoot(flags.out, root);
    await claimOutput(out);
    claimed = out;
    await requireShortNames(out, names, outputs);

    const sources = [] as { name: string; path: string; digest: string | null }[];
    for (const name of names) {
      const path = join(root, ...name.split('/'));
      const bytes = await batchRead(path, MAX_PHOTO_BYTES).catch(() => null);
      sources.push({ name, path, digest: bytes ? hash(bytes) : null });
    }

    const rows: RecordedRunRow[] = [];
    const emitRowProgress = (row: RecordedRunRow) => {
      const reason = row.reason ? ` (${row.reason})` : '';
      progress(`[${rows.length.toString()}/${sources.length.toString()}] ${row.status} ${JSON.stringify(row.input)}${reason}`);
    };
    if (needsApp || !compiled.roleProgram) {
      for (const source of sources) {
        const row = heldRow(source.name, source.digest, 'needs-the-app', ['This automation crops the photo, sets its canvas, changes text or layers, or works in an area that is no rectangle, which only the app can do yet.']);
        rows.push(row);
        emitRowProgress(row);
      }
    } else {
      const template = compiled.roleProgram;
      const holdPerson = compiled.holds.some(constraint => constraint.role === 'person');
      const ports = createFallbackCataloguePorts('browser-only');
      const cache = new InMemoryLayerRenderCache(4);
      let decoder: Promise<BrowserColorDecoder> | undefined;
      const readable = sources.filter(source => source.digest);
      const decode = async (source: { path: string; name: string; digest: string | null }): Promise<CataloguePhotoInput> => {
        const bytes = await batchRead(source.path, MAX_PHOTO_BYTES);
        if (bytes.length > MAX_PHOTO_BYTES) throw new Error('Source exceeds 128 MiB');
        if (hash(bytes) !== source.digest) throw new Error('Source changed during catalogue processing');
        const decoded = await decodeSourceSrgb(bytes, () => decoder ??= startBrowserColorDecoder());
        if (!decoded.ok) throw new Error(decoded.reason);
        const { width, height, rgba } = decoded.source;
        // Omit sourceSha256 so runRoleProgramPhoto hashes decoded RGBA pixels, matching
        // renderProjectRolePhoto's no-measured-change comparison against outputSha256.
        return { photoId: source.name, source: { width, height, data: rgba } };
      };
      type RenderedPhotoEvidence = Omit<Awaited<ReturnType<typeof runRoleProgramPhoto>>, 'raster'>;
      type RenderEntry =
        | { readonly kind: 'failed'; readonly source: { name: string; digest: string | null }; readonly notes: readonly string[] }
        | {
            readonly kind: 'rendered';
            readonly source: { name: string; digest: string };
            readonly output: string;
            readonly evidence: RenderedPhotoEvidence;
            readonly stagedPath: string | null;
          };
      const stagedPaths = new Set<string>();
      try {
        const photos = async function* () {
          for (const source of readable) {
            const photo = await decode(source).catch(() => null);
            if (photo) yield photo;
          }
        };
        const context: RoleProgramCatalogueContext = await prepareRoleProgramCatalogue({ template }, ports, readable.length, photos);
        // The app holds rows of a set-median tone-synced run that its tone check cannot pass (projectRoleBatch). Only
        // when the run has a set summary (3 or more photos), as in the app; otherwise the tone layer runs as recorded.
        const toneSetSummary = hasSetMedianLayer(template) ? context.preSetSummary : undefined;
        const toneScorer = toneSetSummary ? await setMedianToneScorer(template) : null;
        const sourcesByName = new Map(sources.map(source => [source.name, source]));
        const entries: RenderEntry[] = [];
        for (const [index, source] of sources.entries()) {
          if (!source.digest) {
            entries.push({ kind: 'failed', source, notes: ['The photo could not be read.'] });
            continue;
          }
          let rendered: Awaited<ReturnType<typeof runRoleProgramPhoto>>;
          try {
            const photo = await decode(source);
            // Match the in-app role-method runner (`strictProjectMethod: true`): enables
            // `workingEdge: 1024` above GENERAL_IMAGE_LIMITS.maxPixels, strict subject/role
            // binding, and per-stage compound outside-matte checks. `peopleChecked` stays
            // unset because headless Node has no browser face check, keeping person protection
            // fail-closed.
            rendered = await runRoleProgramPhoto({
              photoId: photo.photoId,
              source: photo.source,
              template,
              ports,
              cache,
              setSummary: context.preSetSummary,
              strictProjectMethod: true,
            });
          } catch (error) {
            entries.push({ kind: 'failed', source, notes: [error instanceof Error ? error.message : 'The photo could not be processed.'] });
            continue;
          }
          const { raster, ...evidence } = rendered;
          // Stage provisionally clean PNGs on disk so RAM stays O(1) across 300-photo catalogues
          // and no held photo is ever published as `<name>-result.png`.
          const unchanged = evidence.sourceSha256 === evidence.outputSha256
            && evidence.measurement.width === evidence.measurement.outputWidth
            && evidence.measurement.height === evidence.measurement.outputHeight;
          let stagedPath = null as string | null;
          if (!evidence.measurement.personDetected && evidence.verdict.state === 'clean' && !unchanged) {
            stagedPath = await stageOutput(out, encodeRgba8Png(raster));
            stagedPaths.add(stagedPath);
          }
          entries.push({ kind: 'rendered', source: { name: source.name, digest: source.digest }, output: outputs[index]!, evidence, stagedPath });
          progress(`Rendered [${(index + 1).toString()}/${sources.length.toString()}] ${JSON.stringify(source.name)}`);
        }

        const evidences = entries.flatMap(entry => entry.kind === 'rendered' ? [entry.evidence] : []);
        const summarized = evidences.length ? summarizeRoleProgramCatalogue({ template }, context, evidences) : null;
        const finalizedById = new Map(summarized?.photos.map(item => [item.photoId, item]) ?? []);

        for (const entry of entries) {
          if (entry.kind === 'failed') {
            const row = heldRow(entry.source.name, entry.source.digest, 'could-not-read', entry.notes);
            rows.push(row);
            emitRowProgress(row);
            continue;
          }
          const finalized = finalizedById.get(entry.source.name) ?? entry.evidence;
          let hold = recordedCatalogueHold(template, entry.evidence.verdict, finalized, holdPerson);
          if (!hold && toneSetSummary) {
            const toneNotes = await setMedianToneHold(toneScorer, await decode(sourcesByName.get(entry.source.name)!), toneSetSummary);
            if (toneNotes.length) hold = { reason: 'needs-a-look', notes: toneNotes };
          }
          if (hold) {
            if (entry.stagedPath) {
              await unlink(entry.stagedPath).catch(error => { if (!missing(error)) throw error; });
              stagedPaths.delete(entry.stagedPath);
            }
            const row = heldRow(entry.source.name, entry.source.digest, hold.reason, hold.notes);
            rows.push(row);
            emitRowProgress(row);
          } else {
            if (!entry.stagedPath) throw new Error('Missing staged output for released photo: ' + entry.source.name);
            await publishStaged(out, entry.output, entry.stagedPath);
            stagedPaths.delete(entry.stagedPath);
            const row: RecordedRunRow = { input: entry.source.name, sha256: entry.source.digest, status: 'released', output: entry.output, reason: null, notes: [] };
            rows.push(row);
            emitRowProgress(row);
          }
        }
      } finally {
        for (const pending of stagedPaths) await unlink(pending).catch(() => undefined);
        await (await decoder?.catch(() => undefined))?.close();
      }
    }

    await batchJson(out, 'report.json', recordedRunReport(automation.name, rows, leftOut));
    const held = rows.filter(row => row.status === 'held').length;
    log('Released ' + (rows.length - held).toString() + ' of ' + rows.length.toString() + ' photos' + (held ? '; held ' + held.toString() + ' (see report.json).' : '.') + leftOutWords(leftOut));
    return held ? 2 : 0;
  } catch (error) {
    log(error instanceof Usage || (error instanceof Error && /held-out/u.test(error.message)) ? (error as Error).message : 'The automation could not be run: ' + (error instanceof Error ? error.message : 'unknown problem') + '.');
    return 1;
  } finally {
    if (claimed) await rmdir(join(claimed, STAGING)).catch(() => undefined);
  }
}

// vite-node hides the script path from argv, so the only guard is "not under the test runner".
if (!process.env.VITEST) {
  runRecordedAutomation(process.argv.slice(2), line => console.log(line), line => console.error(line)).then(code => { process.exitCode = code; });
}
