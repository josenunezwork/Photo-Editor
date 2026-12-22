import { lstat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { PNG } from 'pngjs';
import { isRecord } from '@/lib/guards';
import { CAPS, demand, exactKeys, json, parse, sha256, type Frame, type Framing, type Photo, type Target } from './contract';
import { geometry, validMarks, type Box, type Size } from './geometry';
import { readFile, localPath } from './io';

/** Marks supplied as files instead of drawn on the page: a mask for each photo, or a box for each photo in one JSON file. */
export interface MarkRequest { maskDir: string | null; boxesPath: string | null }
export interface MarkRow { id: string; file: string | null; sha256: string | null; frame: Frame | null; reason: string | null }
export interface SuppliedMarks extends MarkRequest { version: 1; kind: 'photo-crop-marks'; boxesSha256: string | null; rows: MarkRow[] }
export type Verdict = 'pass' | 'look' | 'held';
export interface Assessment { verdict: Verdict; reason: string | null }

/** A mask value at or above this belongs to the subject, so soft edges stay inside the protected box. */
const SUBJECT = 16;

/** Mask names follow `marketplace:batch` (`uniqueStems` there): a repeated stem gets its extension, then a number. */
export function maskStems(names: string[]): Map<string, string> {
  const seen = new Set<string>(), stems = new Map<string, string>();
  for (const name of names.filter(n => /\.(png|jpe?g|webp)$/iu.test(n)).sort()) {
    let stem = basename(name, extname(name)).replace(/[^A-Za-z0-9._-]+/gu, '_') || 'image';
    if (seen.has(stem)) stem += '-' + extname(name).slice(1).toLowerCase();
    const base = stem;
    for (let n = 2; seen.has(stem); n++) stem = `${base}-${n}`;
    seen.add(stem); stems.set(name, stem);
  }
  return stems;
}
export function maskBox(bytes: Buffer, size: Size): { box: Box } | { reason: string } {
  if (bytes.length < 33 || bytes.toString('latin1', 1, 4) !== 'PNG' || bytes.toString('latin1', 12, 16) !== 'IHDR') return { reason: 'mask-unreadable: The mask is not a PNG.' };
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  // Checked from the header, so a mask can never allocate more than its own photo did.
  if (width !== size.width || height !== size.height) return { reason: `mask-size-mismatch: The mask is ${width} × ${height} px and the photo is ${size.width} × ${size.height} px. They must match.` };
  let data: Uint8Array;
  try { data = PNG.sync.read(bytes).data; } catch { return { reason: 'mask-unreadable: The mask PNG is damaged.' }; }
  let left = width, top = height, right = 0, bottom = 0, soft = 0, solid = 0;
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (data[i]! < SUBJECT) continue;
    soft++; if (data[i]! >= 128) solid++;
    if (x < left) left = x; if (x >= right) right = x + 1;
    if (y < top) top = y; bottom = y + 1;
  }
  if (solid < width * height * 0.001) return { reason: 'mask-empty: The mask marks nothing, or almost nothing.' };
  if (soft > width * height * 0.995) return { reason: 'mask-covers-whole-photo: The mask marks the whole photo, so it does not show where the product is.' };
  return { box: { left, top, right, bottom } };
}
/** Prefer 4% breathing room, unless that room would cost a size that fits without it. */
function frameFor(p: Photo, box: Box, ts: Target[], scope: string): Frame {
  const frame: Frame = { id: p.id, sourceSha256: p.sha256, width: p.width, height: p.height, orientation: 1, regions: [box], focus: null,
    margin: Math.round(Math.min(p.width, p.height) * 0.04), grant: true, scope };
  const fits = (margin: number, t: Target): boolean => geometry(p, t, { ...frame, margin }).status === 'ready';
  return ts.every(t => fits(frame.margin, t) || !fits(0, t)) ? frame : { ...frame, margin: 0 };
}
async function firstFile(folder: string, names: string[]): Promise<{ file: string; bytes: Buffer } | null> {
  for (const file of names) {
    const path = join(folder, file);
    if (!(await lstat(path).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; }))) continue;
    return { file, bytes: await readFile(path, CAPS.file) };
  }
  return null;
}
export async function readMarks(request: MarkRequest, photos: Photo[], ts: Target[]): Promise<SuppliedMarks> {
  const maskDir = request.maskDir === null ? null : localPath(request.maskDir), boxesPath = request.boxesPath === null ? null : localPath(request.boxesPath);
  if (maskDir) demand((await lstat(maskDir).catch(() => null))?.isDirectory(), 'mask-folder-not-found: ' + maskDir);
  let boxes: Record<string, unknown> = {}, boxesSha256: string | null = null;
  if (boxesPath) {
    const bytes = await readFile(boxesPath, CAPS.json), value = parse(bytes);
    demand(isRecord(value), 'marks-file-must-map-photo-names-to-boxes'); boxes = value; boxesSha256 = sha256(bytes);
    for (const name of Object.keys(boxes)) demand(photos.some(p => p.name === name), 'marks-file-names-a-photo-that-is-not-in-the-folder: ' + JSON.stringify(name));
  }
  const stems = maskStems(photos.map(p => p.name)), rows: MarkRow[] = [];
  for (const p of photos) {
    const row: MarkRow = { id: p.id, file: null, sha256: null, frame: null, reason: null }; rows.push(row);
    if (p.status === 'held') continue;
    // A box is the more specific instruction, so it wins over a mask for the same photo.
    if (Object.hasOwn(boxes, p.name)) {
      const box = boxes[p.name]; exactKeys(box, ['left', 'top', 'right', 'bottom']);
      const { left, top, right, bottom } = box;
      if ([left, top, right, bottom].every(n => typeof n === 'number')
        && validMarks(p, { regions: [box as unknown as Box], focus: null, margin: 0 })) row.frame = frameFor(p, { left, top, right, bottom } as Box, ts, 'Product box from the supplied marks file');
      else row.reason = `box-outside-photo: The box must lie inside the photo, ${p.width} × ${p.height} px, with right after left and bottom after top.`;
      continue;
    }
    if (!maskDir) continue;
    const names = [`${p.sha256}.png`, `${stems.get(p.name)}.png`];
    let found: Awaited<ReturnType<typeof firstFile>>;
    try { found = await firstFile(maskDir, names); }
    catch { row.reason = 'mask-unreadable: The mask file could not be read.'; continue; }
    if (!found) continue;
    row.file = found.file; row.sha256 = sha256(found.bytes);
    const result = maskBox(found.bytes, p);
    if ('box' in result) row.frame = frameFor(p, result.box, ts, 'Product area from the supplied mask'); else row.reason = result.reason;
  }
  return { version: 1, kind: 'photo-crop-marks', maskDir, boxesPath, boxesSha256, rows };
}
/** The supplied files must still be the ones the marks came from. */
export async function fenceMarks(marks: SuppliedMarks): Promise<void> {
  if (marks.boxesPath) demand(sha256(await readFile(marks.boxesPath, CAPS.json)) === marks.boxesSha256, 'marks-file-changed');
  for (const r of marks.rows) if (r.file) demand(marks.maskDir && sha256(await readFile(join(marks.maskDir, basename(r.file)), CAPS.file)) === r.sha256, 'mask-changed: ' + r.file);
}
export async function checkMarks(value: unknown, photos: Photo[], ts: Target[]): Promise<void> {
  exactKeys(value, ['version', 'kind', 'maskDir', 'boxesPath', 'boxesSha256', 'rows']);
  demand([value.maskDir, value.boxesPath].every(v => v === null || typeof v === 'string'), 'invalid-supplied-marks');
  demand(json(await readMarks({ maskDir: value.maskDir as string | null, boxesPath: value.boxesPath as string | null }, photos, ts)) === json(value), 'supplied-marks-changed');
}
export const blankFrame = (p: Photo): Frame => ({ id: p.id, sourceSha256: p.sha256, width: p.width, height: p.height, orientation: 1,
  regions: [], focus: null, margin: 0, grant: false, scope: '' });
export function suppliedFraming(marks: SuppliedMarks, job: string, photos: Photo[]): Framing {
  return { version: 1, kind: 'photo-crop-framing', job, photos: photos.map((p, i) => marks.rows[i]!.frame ?? blankFrame(p)) };
}

/** One plain answer for each photo. `pass` needs every size to fit with the marked product clear of every edge. */
export function assess(p: Photo, frame: Frame | null, ts: Target[], problem: string | null = null): Assessment {
  if (p.status === 'held') return { verdict: 'held', reason: p.reason };
  if (problem) return { verdict: 'held', reason: problem };
  if (!frame?.grant) return { verdict: 'look', reason: 'needs-marks: Nothing says where the product is. Mark it on the review page, or supply a mask or a box.' };
  const box = { left: Math.min(...frame.regions.map(r => r.left)), top: Math.min(...frame.regions.map(r => r.top)),
    right: Math.max(...frame.regions.map(r => r.right)), bottom: Math.max(...frame.regions.map(r => r.bottom)) };
  const missing: string[] = [], tight: string[] = [];
  for (const t of ts) {
    const g = geometry(p, t, frame);
    if (g.status === 'held') { missing.push(`${t.name} (${g.reason === 'native-size-too-small' ? 'the photo is too small' : 'the product does not fit'})`); continue; }
    const c = g.crop, gap = Math.min(box.left - c.left, box.top - c.top, c.right - box.right, c.bottom - box.bottom);
    if (gap < Math.min(c.right - c.left, c.bottom - c.top) * 0.03) tight.push(t.name);
  }
  if (missing.length === ts.length) return { verdict: 'held', reason: 'no-size-fits: ' + missing.join(', ') + '.' };
  if (missing.length) return { verdict: 'look', reason: 'some-sizes-do-not-fit: ' + missing.join(', ') + '.' };
  if (box.left <= 1 || box.top <= 1 || box.right >= p.width - 1 || box.bottom >= p.height - 1) {
    return { verdict: 'look', reason: 'product-touches-photo-edge: The product reaches the edge of the photo and may be cut off.' };
  }
  if (tight.length) return { verdict: 'look', reason: 'product-close-to-crop-edge: ' + tight.join(', ') + '.' };
  return { verdict: 'pass', reason: null };
}
