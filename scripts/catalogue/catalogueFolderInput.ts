/**
 * The one folder scan for the folder commands (`catalogue:release`, `audit-set`): which entries are originals the batch
 * CLI reads (the shared `isBatchCliImageFileName` list: PNG, JPEG and WebP, plus HEIC/HEIF), and which are left out and why. With
 * `recursive`, subfolders are walked too and every path is relative to the input folder, with `/` separators.
 */
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { isBatchCliImageFileName } from '@/lib/image/openableImageFile';
import { refuseHeldOutPath } from './batchJournal';

/** HEIC/HEIF originals, read by the editor's own libheif decoder (`decodeSourceSrgb`); Prepare does not read them, Method does. */
const HEIC_NAME = /\.(heic|heif)$/iu;

/** A file name the catalogue folder commands read: the editor's batch list plus HEIC/HEIF. */
export const isCatalogueSourceFileName = (name: string): boolean => isBatchCliImageFileName(name) || HEIC_NAME.test(name);

/** Extensions a person would call a photo; any of them a folder run cannot read is reported, never dropped silently. */
const PHOTO_LIKE = /\.(jpe|webp|gif|bmp|avif|tiff?|heic|heif|dng|raw|cr2|nef|arw|psd)$/iu;
const FIXTURE_BANK = 'Stage explicitly named fixture files outside the fixture bank first.';

export interface ReleaseSkipped { source: string; reason: 'unsupported-format' | 'subfolder-not-read' | 'not-an-image'; photo: boolean }

export interface CatalogueFolderScan {
  /** Originals the batch CLI reads, relative to the input folder, sorted by path. */
  readonly images: readonly string[];
  /** Entries left out. Subfolders appear here only when the scan is not recursive. Dotfiles are ignored. */
  readonly skipped: readonly ReleaseSkipped[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

/** Lists `input` (and, with `recursive`, its subfolders) once. Held-out names and nested fixture banks are refused. */
export async function scanCatalogueFolder(input: string, options: { readonly recursive?: boolean } = {}): Promise<CatalogueFolderScan> {
  const images: string[] = [];
  const skipped: ReleaseSkipped[] = [];
  const walk = async (relative: string): Promise<void> => {
    for (const entry of (await readdir(relative ? join(input, relative) : input, { withFileTypes: true })).sort(byName)) {
      if (entry.name.startsWith('.')) continue;
      refuseHeldOutPath(entry.name);
      const path = relative ? relative + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (!options.recursive) skipped.push({ source: path + '/', reason: 'subfolder-not-read', photo: true });
        else if (entry.name === 'fixtures') throw new Error(FIXTURE_BANK);
        else await walk(path);
      } else if (isCatalogueSourceFileName(entry.name)) {
        if (!entry.isFile()) throw new Error('Source images must be regular files.');
        images.push(path);
      } else skipped.push({ source: path, reason: PHOTO_LIKE.test(entry.name) ? 'unsupported-format' : 'not-an-image', photo: PHOTO_LIKE.test(entry.name) });
    }
  };
  await walk('');
  return { images, skipped };
}

/** The folder part of a relative path from `scanCatalogueFolder` (`''` for the input folder itself). */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

export const NO_ORIGINALS = 'Input needs PNG, JPEG, WebP or HEIC originals in a flat folder (or pass --recursive for subfolders).';
