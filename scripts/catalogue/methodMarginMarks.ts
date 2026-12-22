import { createHash } from 'node:crypto';
import { lstat, readdir, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { hasNoDuplicateJsonKeys } from '@/lib/automation/core/canonicalJson';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  buildApprovedMarginTextSetting,
  buildLocalMethodMarkEvidence,
  encodeApprovedMarginMarkPng,
  groupProposedMarginMarks,
  proposeDetachedMarginMarks,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import { GENERAL_IMAGE_METHOD_RECIPE_LIMITS } from '@/lib/automation/generalImage/methodLocalCatalog';
import { decodeApprovedMarginMarkSpecs, validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import type { GeneralImageMethodApprovedMarginMark } from '@/lib/automation/generalImage/methodRecipeTypes';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { readBrandMarkFile } from './methodBrandMarkFile';
import { readRegularMethodFile } from './methodFileIO';

const schema = 'method-margin-marks-v1';
const heldOutPath = /hold[-_]?out|held[-_]?out/iu;
const supported = new Set(['.png', '.jpg', '.jpeg', '.jpe', '.webp', '.heic', '.heif', '.hif', '.dng', '.nef', '.arw']);
const maxProposalBytes = 1024 * 1024;
const exclusive = { flag: 'wx', mode: 0o600 } as const;

interface MarginMarkOptions {
  readonly input: string;
  readonly out: string;
  readonly contactSheet: string;
  readonly approveIds?: readonly string[];
  readonly brandMarks?: string;
}

function refuseHeldOut(path: string) {
  if (heldOutPath.test(path)) throw new Error('Margin marks cannot use held-out paths.');
}

async function directoryWithoutSymlinks(path: string): Promise<void> {
  const parent = dirname(path);
  if (parent !== path) await directoryWithoutSymlinks(parent);
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Margin marks require directories without symlinks.');
}

async function photoPaths(folder: string): Promise<string[]> {
  const paths = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const path = join(folder, entry.name);
    refuseHeldOut(path);
    if (entry.isSymbolicLink()) throw new Error('Margin marks cannot read symlinks.');
    if (entry.isDirectory()) paths.push(...await photoPaths(path));
    else if (entry.isFile() && supported.has(extname(entry.name).toLowerCase())) paths.push(path);
  }
  return paths;
}

async function newOutput(path: string, input: string) {
  await directoryWithoutSymlinks(dirname(path));
  if (path === input || path.startsWith(input + sep)) throw new Error('Margin-mark outputs must be outside the photo folder.');
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) throw new Error('Choose a new path for each margin-mark output. Existing files and symlinks are refused.');
}

async function cleanCornerMark(image: BrandMarkRaster, markSet: BrandMarkSet | undefined) {
  if (!markSet) return null;
  const digest = createHash('sha256').update(image.rgba).digest('hex');
  const evidence = await buildLocalMethodMarkEvidence(image, markSet, digest);
  const validated = validateLocalMethodMarkEvidence(image, digest, evidence);
  return validated.ok ? validated.mark?.cleanedRgba ?? null : null;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/gu, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

type ReviewGroup = ReturnType<typeof groupProposedMarginMarks>['groups'][number];
type GroupSummary = Pick<ReviewGroup, 'id' | 'photoIds'> & { ambiguous: boolean };

function contactSheet(groups: readonly (GroupSummary & { crop: BrandMarkRaster })[]) {
  const cards = groups.map(({ id, ambiguous, photoIds, crop }) => {
    const png = encodeRgba8PngFastBytes({ width: crop.width, height: crop.height, data: crop.rgba });
    return `<figure><img alt="Proposed margin mark" src="data:image/png;base64,${Buffer.from(png).toString('base64')}">
<figcaption><code>${id}</code>${ambiguous ? ' — ambiguous, cannot approve' : ''}
<details><summary>${photoIds.length} photo(s)</summary><ul>${photoIds.map(photo => `<li>${escapeHtml(photo)}</li>`).join('')}</ul></details></figcaption></figure>`;
  });
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Margin marks</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>body{font:16px system-ui;margin:2rem;color:#222}figure{margin:1rem 0;padding:1rem;border:1px solid #bbb}
img{max-width:100%;background:white}code{overflow-wrap:anywhere}</style>
<h1>Margin marks</h1><p>Copy the IDs of the marks you want to leave out, including any text you want removed.</p>
${cards.join('\n') || '<p>No detached marks proposed.</p>'}</html>\n`;
}

async function selectApprovedGroups(groups: readonly (GroupSummary & { crop: BrandMarkRaster })[], ids: readonly string[]) {
  if (ids.length === 0 || new Set(ids).size !== ids.length) throw new Error('Pass distinct margin-mark IDs from the contact sheet.');
  const selected = ids.map(id => {
    const group = groups.find(candidate => candidate.id === id);
    if (!group) throw new Error(`Unknown margin-mark ID ${JSON.stringify(id)}. Review the current contact sheet.`);
    if (group.ambiguous) throw new Error(`Ambiguous margin-mark ID ${JSON.stringify(id)} cannot be approved.`);
    return group;
  });
  const encoded: GeneralImageMethodApprovedMarginMark[] = [];
  for (const group of selected) {
    try { encoded.push(await encodeApprovedMarginMarkPng(group.crop)); }
    catch { throw new Error(`Cannot store margin mark ${group.id} as a bounded PNG. Leave that ID out and review its photos separately.`); }
  }
  try { return await buildApprovedMarginTextSetting(encoded); }
  catch (error) {
    if (error instanceof Error && error.message.includes('storage limit')) {
      throw new Error(`${error.message} Approve fewer IDs per Look and review the remaining photos separately.`);
    }
    throw error;
  }
}

export async function writeMethodMarginMarks(options: MarginMarkOptions) {
  const input = resolve(options.input);
  const out = resolve(options.out);
  const sheet = resolve(options.contactSheet);
  const brandFile = options.brandMarks && resolve(options.brandMarks);
  for (const path of [options.input, options.out, options.contactSheet, options.brandMarks, input, out, sheet, brandFile]) {
    if (path !== undefined) refuseHeldOut(path);
  }
  if (sheet === out) throw new Error('--out and --contact-sheet must name different new files.');
  await directoryWithoutSymlinks(input);
  await newOutput(out, input);
  await newOutput(sheet, input);
  if (brandFile) await directoryWithoutSymlinks(dirname(brandFile));
  const markSet = brandFile ? (await readBrandMarkFile(brandFile)).markSet : undefined;

  const perPhoto = [];
  const photos = [];
  const files = (await photoPaths(input)).sort();
  let decoder = null as Promise<BrowserColorDecoder> | null;
  try {
    for (let index = 0; index < files.length; index++) {
      const path = files[index]!;
      const source = relative(input, path);
      const bytes = await readRegularMethodFile(path, GENERAL_IMAGE_METHOD_RECIPE_LIMITS.bytes);
      const decoded = await decodeSourceSrgbOrRaw(bytes, () => decoder ??= startBrowserColorDecoder());
      if (!decoded.ok) {
        photos.push({ source, marks: 0, cornerMarkCleaned: false, reason: decoded.reason });
        console.error(`[${index + 1}/${files.length}] margin-marks ${JSON.stringify(source)} (${decoded.reason})`);
        continue;
      }
      const { width, height, rgba } = decoded.source;
      // Use the same verified corner clean as project method review before looking for detached marks.
      const cleaned = await cleanCornerMark({ width, height, rgba }, markSet);
      const image = { width, height, rgba: cleaned ?? rgba };
      const proposal = proposeDetachedMarginMarks(image);
      photos.push({ source, marks: proposal.marks.length, cornerMarkCleaned: cleaned !== null, reason: proposal.reasonIfRejected ?? null });
      if (proposal.found && proposal.marks.length > 0) perPhoto.push({ photoId: source, image, proposal });
      console.error(`[${index + 1}/${files.length}] margin-marks ${JSON.stringify(source)} (${proposal.marks.length} mark(s))`);
    }
  } finally {
    if (decoder) await (await decoder.catch(() => null))?.close();
  }
  const grouped = groupProposedMarginMarks(perPhoto);
  if (grouped.overflow) throw new Error('Too many distinct margin marks to review. Use a smaller group of related photos.');
  const groups = grouped.groups.map(({ id, crop, photoIds, ambiguous }) => {
    // Bind the ID to the reviewed pixels so a different crop cannot inherit an earlier approval.
    const digest = createHash('sha256').update(`${crop.width}x${crop.height}:`).update(crop.rgba).digest('hex');
    return { id: `${id}-${digest}`, crop, photoIds, ambiguous: Boolean(ambiguous) };
  });
  const approval = options.approveIds === undefined ? null : await selectApprovedGroups(groups, options.approveIds);
  const summaries = groups.map(({ id, photoIds, ambiguous }) => ({ id, photoIds, ambiguous }));
  const proposal = {
    schema, photos, groups: summaries, approved: approval?.marks ?? [], leaveOut: approval?.leaveOut ?? null,
  };
  const json = JSON.stringify(proposal, null, 2) + '\n';
  if (Buffer.byteLength(json) > maxProposalBytes) throw new Error('The margin-mark proposal exceeds 1 MB. Use a smaller group of photos.');
  await writeFile(sheet, contactSheet(groups), exclusive);
  await writeFile(out, json, exclusive);
  return { exitCode: approval ? 0 : 2, file: out, contactSheet: sheet, groups: summaries,
    photos: photos.length, photosWithMarks: perPhoto.length, approved: proposal.approved.length, providerRequests: 0 };
}

function isApprovedMark(value: unknown): value is GeneralImageMethodApprovedMarginMark {
  const mark = readExactDataRecord(value, { required: ['pngBase64', 'sha256', 'width', 'height'] });
  return mark !== null && typeof mark.pngBase64 === 'string' && typeof mark.sha256 === 'string'
    && typeof mark.width === 'number' && typeof mark.height === 'number';
}

export async function readMethodMarginMarks(path: string) {
  const message = '--leave-out-margin-marks requires a verified file with approved margin marks.';
  refuseHeldOut(path);
  const resolved = resolve(path);
  refuseHeldOut(resolved);
  await directoryWithoutSymlinks(dirname(resolved));
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await readRegularMethodFile(resolved, maxProposalBytes));
  if (!hasNoDuplicateJsonKeys(text, 8)) throw new Error(message);
  const record = readExactDataRecord(JSON.parse(text), { required: ['schema', 'approved', 'leaveOut'], optional: ['photos', 'groups'] });
  if (record?.schema !== schema || typeof record.leaveOut !== 'string' || !Array.isArray(record.approved)
    || !record.approved.every(isApprovedMark)) throw new Error(message);
  const setting = { marks: record.approved, leaveOut: record.leaveOut };
  if ((await decodeApprovedMarginMarkSpecs(setting)).status !== 'approved') throw new Error(message);
  return buildApprovedMarginTextSetting(setting.marks);
}
