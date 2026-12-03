import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, open, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { BRAND_MARK_RULES, deserializeBrandMarkSet, serializeBrandMarkSet, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { MAX_DETACHED_BRAND_MARK_SET_BYTES } from '@/lib/automation/project/jobs/projectMethodStorage';
import { readRegularMethodFile } from './methodFileIO';

export interface LoadedBrandMarkFile {
  readonly markSet: BrandMarkSet;
  /** File name only, so receipts never carry the folder a person keeps their mark sets in. */
  readonly source: string;
  /** SHA-256 of the canonical serialized set, which is also the file's exact bytes. */
  readonly digest: string;
}

const digestOf = (json: string) => createHash('sha256').update(json, 'utf8').digest('hex');

/**
 * An imported set stands in for learning on the current folder, so it must carry the same evidence a learned set
 * needs: at least one shared mark, each seen on at least three distinct products in the folder it came from.
 */
function witnessIssue(markSet: BrandMarkSet): string | null {
  const minimum = BRAND_MARK_RULES.minimumWitnesses;
  const distinctPhotos = markSet.distinctPhotos ?? markSet.photos;
  if (markSet.templates.length === 0) return 'it has no shared marks';
  if (distinctPhotos < minimum || markSet.photos < distinctPhotos
    || markSet.templates.some(template => template.witnesses < minimum)
    || (markSet.overlayTemplates ?? []).some(overlay => overlay.witnesses < minimum)) {
    return `each mark must be seen on at least ${minimum} different photos`;
  }
  return null;
}

function checkedPath(path: string, flag: string) {
  if (!path.trim() || path.includes('\0')) throw new Error(`${flag} needs a file path.`);
}

export async function readBrandMarkFile(path: string): Promise<LoadedBrandMarkFile> {
  checkedPath(path, '--brand-marks');
  const bytes = await readRegularMethodFile(path, MAX_DETACHED_BRAND_MARK_SET_BYTES).catch(() => {
    throw new Error(`--brand-marks must name a regular brand-mark set file of at most ${MAX_DETACHED_BRAND_MARK_SET_BYTES} bytes (not a symlink).`);
  });
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = ''; }
  const markSet = text ? deserializeBrandMarkSet(text) : null;
  let canonical: string | null = null;
  try { canonical = markSet && serializeBrandMarkSet(markSet); } catch { canonical = null; }
  // Only the exact bytes a save writes are accepted, so no ignored field can ride along and the digest names the file.
  if (!markSet || canonical !== text) throw new Error('--brand-marks is not a saved brand-mark set (save one with --save-brand-marks).');
  const issue = witnessIssue(markSet);
  if (issue) throw new Error(`--brand-marks cannot be used because ${issue}.`);
  return { markSet, source: basename(path), digest: digestOf(canonical) };
}

const within = (folder: string, path: string) => {
  const rel = relative(folder, path);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
};

/** Resolves a save path that is new and outside the photos and the run folder, before any work starts. */
export async function assertNewBrandMarkSavePath(path: string, fenced: readonly string[]): Promise<string> {
  checkedPath(path, '--save-brand-marks');
  const requested = resolve(path);
  const parent = await realpath(dirname(requested)).catch(() => {
    throw new Error('--save-brand-marks must be in an existing folder.');
  });
  const target = join(parent, basename(requested));
  if (fenced.some(folder => within(folder, target))) {
    throw new Error('--save-brand-marks must be outside the input and output folders.');
  }
  const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) throw new Error('Choose a new --save-brand-marks path. Existing files are never overwritten.');
  return target;
}

export function savableBrandMarkSetIssue(markSet: BrandMarkSet | undefined): string | null {
  return markSet ? witnessIssue(markSet) : 'no marks were learned';
}

/** Publishes the canonical set under a new name in one step, readable only by its owner. */
export async function writeBrandMarkFile(path: string, markSet: BrandMarkSet) {
  const issue = witnessIssue(markSet);
  if (issue) throw new Error(`The brand-mark set was not saved because ${issue}.`);
  const json = serializeBrandMarkSet(markSet);
  const bytes = new TextEncoder().encode(json);
  if (bytes.byteLength > MAX_DETACHED_BRAND_MARK_SET_BYTES) throw new Error('The brand-mark set is too large to save.');
  const temp = join(dirname(path), `.brand-marks-${randomUUID()}.tmp`);
  const file = await open(temp, 'wx', 0o600);
  try {
    await file.writeFile(bytes);
    await file.sync();
    // A hard link refuses an existing name, so a file that appeared since the run started is never replaced.
    await link(temp, path);
    const parent = await open(dirname(path), constants.O_RDONLY);
    try { await parent.sync(); } finally { await parent.close(); }
  } finally {
    try { await file.close(); } finally { await unlink(temp).catch(() => undefined); }
  }
  return { file: path, bytes: bytes.byteLength, digest: digestOf(json) };
}
