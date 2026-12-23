import { createHash } from 'node:crypto';
import { mkdir, readdir, realpath } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { projectRoleReviewQueue } from '@/lib/automation/generalImage/methodEscalation';
import { projectRoleToneSet, renderApprovedRolePhoto, type ProjectRoleBatchRow, type ProjectRolePhotoReader } from '@/lib/automation/generalImage/projectRoleBatch';
import type { CatalogueSetSummary } from '@/lib/automation/generalImage/roleProgramTypes';
import { holdProjectRolePhoto, MAX_ROLE_METHOD_PHOTOS, type ProjectRoleMethod } from '@/lib/automation/generalImage/projectMethodSynthesis';
import { localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodePngBytes, resizeRgbaBilinear } from '../engine-eval/imageIo';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { ROLE_RUN_CODE_DIGEST } from '../methodLocalDigest/runCode';
import { readRegularMethodFile } from './methodFileIO';
import { assertMethodDestination, writeVerified } from './methodRun';
import { openRoleMethodPeopleCheck } from './projectRoleMethodFilesPeople';

const sourceLimit = 128 * 1024 ** 2;
const controlLimit = 4 * 1024 ** 2;
const photoExtensions = ['.png', '.jpg', '.jpeg', '.webp'];
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 2) + '\n');
const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT';

function rejectHeldout(path: string): void {
  if (/holdout|heldout/i.test(path)) throw new Error('This command accepts development paths only.');
}

/** Refuses both the spelling supplied by the caller and the resolved target of every source. */
export async function roleMethodDevelopmentPath(path: string): Promise<string> {
  rejectHeldout(path);
  const absolute = resolve(path);
  rejectHeldout(absolute);
  const canonical = await realpath(absolute);
  rejectHeldout(canonical);
  return canonical;
}

export async function listRoleMethodImages(directory: string): Promise<{ root: string; names: string[] }> {
  const root = await roleMethodDevelopmentPath(directory);
  const names = (await readdir(root, { withFileTypes: true }))
    .filter(entry => !entry.name.startsWith('.') && entry.isFile() && photoExtensions.includes(extname(entry.name).toLowerCase()))
    .map(entry => entry.name).sort();
  return { root, names };
}

export function roleMethodFileReader(root: string) {
  const detector = openRoleMethodPeopleCheck();
  let decoder: Promise<BrowserColorDecoder> | undefined;
  return {
    async read(photo: string): ReturnType<ProjectRolePhotoReader> {
      if (photo !== basename(photo)) throw new Error('Expected one local photo filename.');
      const requested = join(root, photo);
      if (await roleMethodDevelopmentPath(requested) !== requested) throw new Error('Photo must be a regular file.');
      const raw = await readRegularMethodFile(requested, sourceLimit);
      const decoded = await decodeSourceSrgb(raw, () => decoder ??= startBrowserColorDecoder());
      if (!decoded.ok) throw new Error(decoded.reason);
      const { width, height, rgba } = decoded.source;
      const source = { width, height, data: rgba };
      try {
        const working = localMethodWorkingSource({ width, height, rgba });
        return { source, peopleChecked: await detector.check({ width: working.width, height: working.height, rgba: working.data }) };
      } catch {
        return { source };
      }
    },
    async close() {
      await Promise.all([detector.close(), (await decoder?.catch(() => undefined))?.close()]);
    },
  };
}

interface FileRow extends ProjectRoleBatchRow {
  readonly originalSha256: string;
  readonly file: Readonly<{ name: string; sha256: string }> | null;
}

function thumbnail(raster: Raster): string {
  const scale = Math.min(1, 176 / Math.max(raster.width, raster.height));
  const small = resizeRgbaBilinear(raster, Math.max(1, Math.round(raster.width * scale)), Math.max(1, Math.round(raster.height * scale)));
  return 'data:image/png;base64,' + Buffer.from(encodePngBytes(small)).toString('base64');
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, value => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[value]!);
}

export function roleMethodContactCard(photo: string, source: Raster | null, result: Raster | null, label: string): string {
  const image = (raster: Raster | null, alt: string) =>
    raster ? `<img alt="${alt}" src="${thumbnail(raster)}">` : '<span>Held</span>';
  return `<figure><div>${image(source, 'Before')}${image(result, 'After')}</div><figcaption>${escapeHtml(photo)}<br>${escapeHtml(label)}</figcaption></figure>`;
}

export async function writeRoleMethodContactSheet(path: string, cards: readonly string[], title: string): Promise<void> {
  rejectHeldout(path);
  const parent = await roleMethodDevelopmentPath(dirname(path));
  const sheet = new TextEncoder().encode(`<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>body{margin:24px;background:#202124;color:#eee;font:14px system-ui}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}figure{background:#303136;padding:12px;margin:0}figure div{display:flex;align-items:center;justify-content:space-evenly;gap:8px}img{max-width:48%;max-height:176px;background:#fff}figcaption{margin-top:6px;overflow-wrap:anywhere}</style>
<h1>${escapeHtml(title)}</h1><p>Original on the left, ready output on the right.</p><main>${cards.join('')}</main>`);
  await writeOrVerify(join(parent, basename(path)), sheet);
}

async function writeJson(path: string, value: unknown) {
  const bytes = json(value);
  await writeVerified(path, bytes, hash(bytes));
}

async function writeOrVerify(path: string, bytes: Uint8Array) {
  const current = await readRegularMethodFile(path, bytes.byteLength).catch(error => {
    if (absent(error)) return null;
    throw error;
  });
  if (current) {
    if (hash(current) !== hash(bytes)) throw new Error('An existing method output differs from this run.');
  } else {
    await writeVerified(path, bytes, hash(bytes));
  }
}

const finiteNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value);

/** Shape check for a summary read back from run.json; the saved receipts must also agree with it. */
function validToneSet(value: unknown): value is CatalogueSetSummary {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const summary = value as Record<string, unknown>;
  const exposure = summary.exposureLog2 as Record<string, unknown> | null | undefined;
  return summary.schema === 'catalogue-set-summary-v1' && typeof summary.templateDigest === 'string' && finiteNumber(summary.count)
    && typeof exposure === 'object' && exposure !== null && finiteNumber(exposure.median) && finiteNumber(exposure.count);
}

export async function runProjectRoleMethodFiles(options: {
  readonly method: ProjectRoleMethod;
  readonly input: string;
  readonly out: string;
  readonly photos?: readonly string[];
  readonly resume?: boolean;
  readonly dryRun?: boolean;
  readonly proofSheet?: string;
  readonly recordQueue?: boolean;
}) {
  const { root, names } = await listRoleMethodImages(options.input);
  const photos = options.photos ?? names;
  if (!photos.length || photos.length > MAX_ROLE_METHOD_PHOTOS || new Set(photos).size !== photos.length
    || photos.some(photo => !names.includes(photo))) throw new Error('Choose up to 300 distinct local photos.');
  for (const photo of photos) {
    const file = join(root, photo);
    if (await roleMethodDevelopmentPath(file) !== file) throw new Error('Photo must be a regular file.');
  }
  rejectHeldout(options.out);
  const out = join(await roleMethodDevelopmentPath(dirname(resolve(options.out))), basename(options.out));
  assertMethodDestination(root, out);
  if (options.proofSheet) {
    rejectHeldout(options.proofSheet);
    if (extname(options.proofSheet).toLowerCase() !== '.html') throw new Error('A role method proof sheet uses an .html file.');
    const sheetParent = await roleMethodDevelopmentPath(dirname(resolve(options.proofSheet))).catch(error => {
      if (absent(error) && dirname(resolve(options.proofSheet!)) === resolve(options.out)) return out;
      throw error;
    });
    assertMethodDestination(root, join(sheetParent, basename(options.proofSheet)));
  }
  if (options.dryRun) return { count: photos.length, planned: photos.length, written: 0, needsCheck: 0, providerCalls: 0, spendMicros: 0 };
  const runBinding = { schema: 'project-role-run-v1', methodDigest: options.method.contentDigest, code: ROLE_RUN_CODE_DIGEST, input: root, photos };
  const reader = roleMethodFileReader(root);
  // The set-median summary is computed once over every photo (as the app does) and kept in run.json, so --resume
  // reuses it. run.json then holds `toneSet` (the summary) or `toneSetFailed: true`. A run.json with neither is one
  // main wrote, where every photo ran alone with no summary: a resume keeps doing exactly that.
  let setSummary = undefined as CatalogueSetSummary | undefined;
  let toneSetFailed = false;
  const needsToneSet = options.method.program.policies.toneSync === 'set-median' && photos.length >= 3;
  const invalidRun = () => new Error('Resume requires the original method and ordered photo list.');
  try {
    if (options.resume) {
      if (await roleMethodDevelopmentPath(out) !== out) throw new Error('Output directory must not be a symlink.');
      const saved = await readRegularMethodFile(join(out, 'run.json'), controlLimit);
      let parsed: unknown;
      try { parsed = JSON.parse(new TextDecoder().decode(saved)); } catch { throw invalidRun(); }
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalidRun();
      const { toneSet, toneSetFailed: failed, ...binding } = parsed as Record<string, unknown>;
      // A run.json without a code identity was saved before it was recorded, so what made its photos is unknown.
      if (binding.schema === runBinding.schema && binding.code !== runBinding.code) {
        throw new Error('Cannot continue this run: the code that renders role methods changed since it started, and its photos would not match. Run it again with a new --out directory and omit --resume.');
      }
      if (hash(json(binding)) !== hash(json(runBinding))) throw invalidRun();
      if (toneSet !== undefined || failed !== undefined) {
        if (!needsToneSet || (toneSet !== undefined && failed !== undefined)) throw new Error('Saved tone summary does not belong to this run.');
        if (toneSet !== undefined) {
          if (!validToneSet(toneSet)) throw new Error('Saved tone summary is invalid.');
          setSummary = toneSet;
        } else if (failed === true) toneSetFailed = true;
        else throw new Error('Saved tone summary is invalid.');
      }
    } else {
      if (needsToneSet) {
        setSummary = await projectRoleToneSet(options.method, photos, id => reader.read(id)).catch(() => {
          toneSetFailed = true;
          return undefined;
        });
      }
      await mkdir(out);
      await writeJson(join(out, 'run.json'), setSummary ? { ...runBinding, toneSet: setSummary }
        : toneSetFailed ? { ...runBinding, toneSetFailed: true } : runBinding);
    }
  } catch (error) {
    await reader.close();
    throw error;
  }
  const rows: FileRow[] = [];
  const cards: string[] = [];
  try {
    for (const [index, photo] of photos.entries()) {
      const inputPath = join(root, photo);
      const originalSha256 = hash(await readRegularMethodFile(inputPath, sourceLimit));
      const key = String(index + 1).padStart(3, '0');
      const resultName = `${key}-${basename(photo, extname(photo)).slice(0, 100)}-result.png`;
      const rowFile = join(out, `${key}.json`);
      const priorBytes = options.resume ? await readRegularMethodFile(rowFile, controlLimit).catch(error => {
        if (absent(error)) return null;
        throw error;
      }) : null;
      if (priorBytes && !options.proofSheet) {
        const saved = JSON.parse(new TextDecoder().decode(priorBytes)) as FileRow;
        if (saved.photoId !== photo || saved.originalSha256 !== originalSha256 || !saved.confidence
          || (saved.confidence.tier === 'auto-pass') !== Boolean(saved.output && saved.file)
          || json(saved.setSummary ?? null).toString() !== json(setSummary ?? null).toString()
          || (toneSetFailed && (saved.output || !saved.confidence.reasons?.includes('tone-set-unavailable')))) throw new Error('Invalid saved photo receipt.');
        if (saved.file && (saved.file.name !== resultName
          || hash(await readRegularMethodFile(join(out, resultName), sourceLimit)) !== saved.file.sha256)) {
          throw new Error('Saved result could not be verified.');
        }
        rows.push(saved);
        continue;
      }
      let before = null as Raster | null;
      const result = toneSetFailed ? holdProjectRolePhoto(photo, ['tone-set-unavailable'])
        : await renderApprovedRolePhoto(options.method, photo, async id => {
          const input = await reader.read(id);
          before = input.source;
          return input;
        }, setSummary);
      const row: ProjectRoleBatchRow = { photoId: photo, confidence: result.confidence,
        output: result.raster ? { sourceDigest: result.sourceDigest, outputDigest: result.outputDigest } : null,
        ...(setSummary ? { setSummary } : {}) };
      if (hash(await readRegularMethodFile(inputPath, sourceLimit)) !== originalSha256) throw new Error('A source changed during the run.');
      const raster = result.raster;
      const png = raster && encodePngBytes(raster);
      const file = png ? { name: resultName, sha256: hash(png) } : null;
      const receipt = { ...row, originalSha256, file };
      if (priorBytes && hash(priorBytes) !== hash(json(receipt))) throw new Error('Saved photo receipt differs from replay.');
      if (file && png) await writeOrVerify(join(out, file.name), png);
      else {
        const priorResult = await readRegularMethodFile(join(out, resultName), sourceLimit).catch(error => {
          if (absent(error)) return null;
          throw error;
        });
        if (priorResult) throw new Error('An output file already exists for a held photo.');
      }
      await writeOrVerify(rowFile, json(receipt));
      rows.push(receipt);
      if (options.proofSheet) cards.push(roleMethodContactCard(photo, before, raster,
        row.confidence.reasons.join(', ') || `Ready · ${Math.round(row.confidence.score * 100)}%`));
    }
  } finally {
    await reader.close();
  }
  const held = rows.filter(row => row.output === null);
  const summary = { methodDigest: options.method.contentDigest, count: rows.length, written: rows.length - held.length,
    needsCheck: held.length, providerCalls: 0, spendMicros: 0, rows };
  const queue = options.recordQueue ? projectRoleReviewQueue(options.method.contentDigest, held) : null;
  if (queue) await writeOrVerify(join(out, 'engine-queue.json'), json(queue));
  if (options.proofSheet) await writeRoleMethodContactSheet(options.proofSheet, cards, options.method.program.name);
  await writeOrVerify(join(out, 'receipt.json'), json(summary));
  return summary;
}
