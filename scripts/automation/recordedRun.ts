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
import { mkdir, readFile, readdir, rmdir, stat, lstat } from 'node:fs/promises';
import { dirname, extname, join, sep } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import {
  createFallbackCataloguePorts, prepareRoleProgramCatalogue, type CataloguePhotoInput,
  type RoleProgramCatalogueContext,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import {
  RECORDED_AUTOMATION_LIMITS,
} from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  importRecordedAutomationFileV1, parseStoredRecordedAutomationV1,
} from '@/lib/automation/recorded/recordedAutomationValidation';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { batchInput, batchJson, batchOutputRoot, batchRead, batchWrite, refuseHeldOutPath } from '../catalogue/batchJournal';
import { hash } from '../catalogue/identity';
import { roleBatchWorker } from '../catalogue/roleProgramBatch';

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

export interface RecordedRunReport {
  readonly schema: 'recorded-run-report-v1';
  readonly automation: { readonly name: string };
  readonly counts: { readonly photos: number; readonly released: number; readonly held: number };
  readonly heldByReason: Readonly<Record<string, number>>;
  readonly rows: readonly RecordedRunRow[];
}

class Usage extends Error {}

const SUPPORTED = ['.jpeg', '.jpg', '.png', '.webp'];
const MAX_PHOTO_BYTES = 128 * 1024 ** 2;

export const RECORDED_RUN_USAGE = 'Usage: npm run automation:run -- --automation FILE --in DIR --out DIR [--recursive]';

function parseFlags(argv: readonly string[]): { automation: string; input: string; out: string; recursive: boolean } {
  const values = new Map<string, string>();
  let recursive = false;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index]!;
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
  // File rules first: duplicate keys, size, and steps a file may not carry.
  const imported = importRecordedAutomationFileV1(text);
  if (imported.status === 'refused') throw new Usage('This automation file cannot be used: ' + imported.errors.join(' '));
  if (!hasNoDuplicateJsonKeys(text, 64)) throw new Usage('This automation file cannot be used: repeated keys.');
  // The app's prepared run plan is dropped on import, so read it from the validated stored shape.
  const stored = parseStoredRecordedAutomationV1(JSON.parse(text));
  if (!stored.ok) throw new Usage('This automation file cannot be used: ' + stored.errors.join(' '));
  return stored.automation;
}

async function listPhotos(root: string, recursive: boolean): Promise<string[]> {
  const found: string[] = [];
  async function walk(relative: string): Promise<void> {
    const entries = await readdir(join(root, relative), { withFileTypes: true });
    for (const entry of entries) {
      refuseHeldOutPath(entry.name);
      if (entry.name.startsWith('.')) continue;
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory() && recursive) await walk(path);
      else if (entry.isFile() && SUPPORTED.includes(extname(entry.name).toLowerCase())) found.push(path);
    }
  }
  await walk('');
  // Plain code-unit order: the same on every machine.
  return found.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

async function requireEmptyOutput(out: string): Promise<void> {
  const info = await lstat(out).catch(() => null);
  if (!info) return;
  if (!info.isDirectory()) throw new Usage('The output path is not a folder.');
  if ((await readdir(out)).length) throw new Usage('The output folder is not empty. Choose a new or empty folder.');
}

function heldRow(input: string, sha256: string | null, reason: RecordedRunHoldReason, notes: readonly string[]): RecordedRunRow {
  return { input, sha256, status: 'held', output: null, reason, notes };
}

export function recordedRunReport(name: string, rows: readonly RecordedRunRow[]): RecordedRunReport {
  const heldByReason: Record<string, number> = {};
  for (const row of rows) if (row.reason) heldByReason[row.reason] = (heldByReason[row.reason] ?? 0) + 1;
  const released = rows.filter(row => row.status === 'released').length;
  return {
    schema: 'recorded-run-report-v1', automation: { name },
    counts: { photos: rows.length, released, held: rows.length - released },
    heldByReason: Object.fromEntries(Object.entries(heldByReason).sort(([a], [b]) => (a < b ? -1 : 1))),
    rows,
  };
}

/** Runs the whole command; returns the exit code and never throws for a usage problem. */
export async function runRecordedAutomation(argv: readonly string[], log: (line: string) => void): Promise<0 | 1 | 2> {
  try {
    const flags = parseFlags(argv);
    const automation = await readAutomation(flags.automation);
    const root = await batchInput(flags.input);
    if (!(await stat(root).catch(() => null))?.isDirectory()) throw new Usage('The photo folder was not found.');
    const notReady = automation.steps.filter(step => step.status !== 'decided');
    if (notReady.length) throw new Usage('This automation has ' + notReady.length.toString() + ' step(s) that cannot repeat or still need a decision. Open it in the app first.');
    const compiled = automation.compiled;
    if (!compiled) throw new Usage('This automation has not been prepared yet. Open it in the app and save it again.');
    const needsApp = compiled.documentSteps.length > 0 || automation.steps.some(step => step.kind === 'document');
    if (!compiled.roleProgram && !needsApp) throw new Usage('This automation has nothing to repeat.');
    const names = await listPhotos(root, flags.recursive);
    if (!names.length) throw new Usage('No photos (PNG, JPEG or WebP) were found in the input folder.');
    const outputs = names.map(name => name.replace(/\.[^./]+$/u, '') + '-result.png');
    if (new Set(outputs.map(name => name.toLowerCase())).size !== names.length) throw new Usage('Two photos would write the same output name. Rename one of them.');
    await requireEmptyOutput(flags.out);
    await mkdir(flags.out, { recursive: true });
    const out = await batchOutputRoot(flags.out, root);

    const sources = [] as { name: string; path: string; digest: string | null }[];
    for (const name of names) {
      const path = join(root, ...name.split('/'));
      const bytes = await batchRead(path, MAX_PHOTO_BYTES).catch(() => null);
      sources.push({ name, path, digest: bytes ? hash(bytes) : null });
    }

    const rows: RecordedRunRow[] = [];
    if (needsApp || !compiled.roleProgram) {
      for (const source of sources) rows.push(heldRow(source.name, source.digest, 'needs-the-app', ['This automation adds or changes text or layers, which only the app can do yet.']));
    } else {
      const template = compiled.roleProgram;
      const holdPerson = automation.constraints.some(constraint => constraint.kind === 'hold-if' && constraint.role === 'person');
      let decoder: Promise<BrowserColorDecoder> | undefined;
      const readable = sources.filter(source => source.digest);
      const decode = async (source: { path: string; name: string; digest: string | null }): Promise<CataloguePhotoInput> => {
        const decoded = await decodeSourceSrgb(await batchRead(source.path, MAX_PHOTO_BYTES), () => decoder ??= startBrowserColorDecoder());
        if (!decoded.ok) throw new Error(decoded.reason);
        const { width, height, rgba } = decoded.source;
        return { photoId: source.name, sourceSha256: source.digest!, source: { width, height, data: rgba } };
      };
      const worker = roleBatchWorker();
      try {
        const photos = async function* () {
          for (const source of readable) {
            const photo = await decode(source).catch(() => null);
            if (photo) yield photo;
          }
        };
        const context: RoleProgramCatalogueContext = await prepareRoleProgramCatalogue({ template }, createFallbackCataloguePorts('browser-only'), readable.length, photos);
        for (const [index, source] of sources.entries()) {
          if (!source.digest) { rows.push(heldRow(source.name, null, 'could-not-read', ['The photo could not be read.'])); continue; }
          let rendered: Awaited<ReturnType<typeof worker.request>>;
          try { rendered = await worker.request({ source, template, context }); }
          catch (error) {
            rows.push(heldRow(source.name, source.digest, 'could-not-read', [error instanceof Error ? error.message : 'The photo could not be processed.']));
            continue;
          }
          const { evidence, png } = rendered;
          if (holdPerson && evidence.measurement.personDetected) {
            rows.push(heldRow(source.name, source.digest, 'has-a-person', ['A person was found in this photo.']));
          } else if (evidence.verdict.state !== 'clean') {
            rows.push(heldRow(source.name, source.digest, 'needs-a-look', evidence.verdict.doubts.map(doubt => doubt.note)));
          } else {
            const output = outputs[index]!;
            if (output.includes('/')) await mkdir(join(out, dirname(output).split('/').join(sep)), { recursive: true });
            await batchWrite(out, output, png);
            rows.push({ input: source.name, sha256: source.digest, status: 'released', output, reason: null, notes: [] });
          }
        }
      } finally {
        await worker.close();
        await (await decoder?.catch(() => undefined))?.close();
      }
    }

    await batchJson(out, 'report.json', recordedRunReport(automation.name, rows));
    await rmdir(join(out, '.batch-pending')).catch(() => undefined);
    const held = rows.filter(row => row.status === 'held').length;
    log('Released ' + (rows.length - held).toString() + ' of ' + rows.length.toString() + ' photos' + (held ? '; held ' + held.toString() + ' (see report.json).' : '.'));
    return held ? 2 : 0;
  } catch (error) {
    log(error instanceof Usage || (error instanceof Error && /held-out/u.test(error.message)) ? (error as Error).message : 'The automation could not be run: ' + (error instanceof Error ? error.message : 'unknown problem') + '.');
    return 1;
  }
}

// vite-node hides the script path from argv, so the only guard is "not under the test runner".
if (!process.env.VITEST) {
  runRecordedAutomation(process.argv.slice(2), line => console.log(line)).then(code => { process.exitCode = code; });
}
