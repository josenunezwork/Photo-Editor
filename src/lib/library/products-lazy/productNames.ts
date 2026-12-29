/** Photo names from product data. A name is what the project shows and exports use; files on disk keep theirs. */
import type { LibraryDocumentRef, LibraryProductShot, LibraryProject } from '@/lib/library/types';
import { familyIdOf, photoShotId, readProductSheet, type ProductRow } from '@/lib/library/productSheet';
import type { PhotoNaming } from './productEdits';
import { compactCode } from './productListTable';
import { foldSearchText } from '@/lib/library/searchFold';

export const DEFAULT_NAME_PATTERN = '{code}_{shot}_{n}';
export const PRODUCT_RENAME_PATTERN_KEY = 'gimpshop.productRenamePattern.v1';

export function readSavedRenamePattern(): string | null {
  try {
    const stored = globalThis.localStorage?.getItem(PRODUCT_RENAME_PATTERN_KEY);
    return typeof stored === 'string' && stored.trim().length > 0 && stored.length <= 200 ? stored : null;
  } catch { return null; }
}

export function saveRenamePattern(pattern: string): void {
  const trimmed = pattern.trim();
  if (!trimmed || trimmed.length > 200) return;
  try { globalThis.localStorage?.setItem(PRODUCT_RENAME_PATTERN_KEY, pattern); } catch { /* Storage unavailable: keep going. */ }
}
export const NAME_PARTS = ['code', 'name', 'variant', 'shot', 'n'] as const;
type NamePart = (typeof NAME_PARTS)[number];
const MAX_NAME = 256;
const PART = /\{(code|name|variant|shot|n)\}/gu;

export interface NamePlan {
  readonly changes: readonly PhotoNaming[];
  /** Photos whose product has no value for a part the name cannot do without. */
  readonly skipped: readonly { readonly photo: LibraryDocumentRef; readonly part: 'code' | 'name' }[];
  /** New names that two photos would share, or that another photo in the project already has. */
  readonly clashes: ReadonlySet<string>;
  /** Photos that already have the name. */
  readonly unchanged: number;
}

/** Characters a file system refuses become dashes, since exports use these names. */
const fileSafe = (text: string) => text.replace(/[\\/:*?"<>|]+/gu, '-');

/** An empty colour or shot takes the separator before it along, so no name has "__" in it. */
function render(pattern: string, value: (part: NamePart) => string): string {
  let text = '';
  let last = 0;
  for (const match of pattern.matchAll(PART)) {
    const between = pattern.slice(last, match.index);
    const part = value(match[1] as NamePart);
    last = match.index + match[0].length;
    text += part === '' && /^[\s_.-]*$/u.test(between) ? '' : between + part;
  }
  text += pattern.slice(last);
  return fileSafe(text).replace(/^[\s_-]+|[\s_-]+$/gu, '').slice(0, MAX_NAME).trim();
}

export function planPhotoNames(
  rows: readonly ProductRow[], documents: readonly LibraryDocumentRef[], shots: readonly LibraryProductShot[], pattern: string,
): NamePlan {
  const uses = (part: NamePart) => pattern.includes(`{${part}}`);
  const label = new Map(shots.map(shot => [shot.id, shot.label]));
  const order = new Map(shots.map((shot, index) => [shot.id, index]));
  const changes: PhotoNaming[] = [];
  const skipped: NamePlan['skipped'][number][] = [];
  const counts = new Map<string, number>();
  const named = new Set<string>();
  let unchanged = 0;
  for (const row of rows) {
    const photos = row.photos.map(photo => ({ photo, shot: photoShotId(photo, shots) }))
      .sort((a, b) => (order.get(a.shot ?? '') ?? shots.length) - (order.get(b.shot ?? '') ?? shots.length));
    for (const { photo, shot } of photos) {
      const part = uses('code') && !row.code ? 'code' : uses('name') && !row.name ? 'name' : null;
      if (part) { skipped.push({ photo, part }); continue; }
      const values = { code: row.code ?? '', name: row.name, variant: row.variant ?? '', shot: shot === null ? '' : label.get(shot) ?? '' };
      // Counted by the rest of the name, so {n} starts at 1 for every product and shot and never repeats.
      const rest = foldSearchText(render(pattern, name => (name === 'n' ? '' : values[name])));
      const count = (counts.get(rest) ?? 0) + 1;
      counts.set(rest, count);
      const after = render(pattern, name => (name === 'n' ? count.toString() : values[name]));
      if (!after) { skipped.push({ photo, part: 'name' }); continue; }
      named.add(photo.id);
      if (after === photo.title) unchanged += 1;
      changes.push({ id: photo.id, before: photo.title, after });
    }
  }
  const seen = new Map<string, number>();
  const count = (name: string) => seen.set(foldSearchText(name), (seen.get(foldSearchText(name)) ?? 0) + 1);
  for (const change of changes) count(change.after);
  for (const photo of documents) if (!named.has(photo.id)) count(photo.title);
  return {
    changes: changes.filter(change => change.after !== change.before),
    skipped,
    clashes: new Set(changes.filter(change => seen.get(foldSearchText(change.after))! > 1).map(change => change.after)),
    unchanged,
  };
}

/** Photos whose product number changed in an import while their title still carries the old number. */
export function countPhotosNamedByOldCode(before: LibraryProject, after: LibraryProject): number {
  const codeMap = (project: LibraryProject) => new Map(readProductSheet(project).products.flatMap(product => (product.code ? [[product.id, product.code] as const] : [])));
  const beforeCodes = codeMap(before), afterCodes = codeMap(after);
  const codeOf = (photo: LibraryDocumentRef, codes: ReadonlyMap<string, string>) => codes.get(familyIdOf(photo) ?? '') ?? photo.product?.sku ?? null;
  const earlier = new Map(before.documents.map(photo => [photo.id, photo]));
  let stale = 0;
  for (const photo of after.documents) {
    const prev = earlier.get(photo.id);
    if (!prev) continue;
    const oldCode = compactCode(codeOf(prev, beforeCodes) ?? '');
    const newCode = compactCode(codeOf(photo, afterCodes) ?? '');
    if (oldCode.length < 2 || !newCode || oldCode === newCode) continue;
    const title = compactCode(photo.title);
    if (title.includes(oldCode) && (oldCode.includes(newCode) || !title.includes(newCode))) stale += 1;
  }
  return stale;
}
