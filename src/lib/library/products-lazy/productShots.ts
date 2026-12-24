/** Which shot a photo looks like, and which shots a product still needs. A guess is only ever offered. */
import type { LibraryDocumentRef, LibraryProductShot } from '@/lib/library/types';
import { MAX_SHOTS, PRODUCT_LIMITS, cleanProductText, photoShotId, type ProductRow } from '@/lib/library/productSheet';
import { nameTokens } from './productText';

/** Words that mean the same shot in file names. The first word of each row is matched against the project's shot names. */
const SHOT_WORDS: readonly (readonly string[])[] = [
  ['front', 'hero', 'main', 'face'],
  ['angle', 'angled', 'threequarter', 'quarter', 'perspective', '45'],
  ['side', 'left', 'right', 'profile'],
  ['back', 'rear', 'behind'],
  ['top', 'above', 'overhead', 'flatlay'],
  ['inside', 'interior', 'open', 'inner'],
  ['detail', 'details', 'closeup', 'close', 'macro', 'zoom', 'texture'],
  ['use', 'inuse', 'lifestyle', 'room', 'scene', 'context', 'insitu', 'styled', 'model'],
  ['scale', 'size', 'dimensions', 'dimension'],
  ['package', 'packaging', 'packed', 'box'],
];
const ALL_SHOT_WORDS = new Set(SHOT_WORDS.flat());

export const isShotWord = (token: string): boolean => ALL_SHOT_WORDS.has(token);

function wordsFor(shot: LibraryProductShot): Set<string> {
  const own = nameTokens(shot.label);
  const words = new Set([...own, own.join('')]);
  for (const row of SHOT_WORDS) if (row.some(word => words.has(word))) for (const word of row) words.add(word);
  // "in" alone names nothing.
  words.delete('in');
  return words;
}

/**
 * The shot a file name says, reading from its end, where the view usually is. Words of the product's own name are
 * skipped: "Front Loading Box" is not a front shot.
 */
export function suggestShot(
  fileName: string,
  product: { readonly name: string; readonly code?: string | null },
  shots: readonly LibraryProductShot[],
  scene = false,
): string | null {
  const ignored = [...nameTokens(product.name), ...nameTokens(product.code ?? '')];
  const tokens = nameTokens(fileName);
  for (const word of ignored) {
    const at = tokens.indexOf(word);
    if (at >= 0) tokens.splice(at, 1);
  }
  const words = shots.map(shot => ({ id: shot.id, own: new Set(nameTokens(shot.label)), all: wordsFor(shot) }));
  for (const token of tokens.reverse()) {
    const hit = words.find(shot => token !== 'in' && shot.own.has(token)) ?? words.find(shot => shot.all.has(token));
    if (hit) return hit.id;
  }
  return scene ? words.find(shot => shot.all.has('lifestyle'))?.id ?? null : null;
}

export interface ProductCoverage {
  /** Photos by shot, assigned ones first, then the ones only suggested. */
  readonly byShot: ReadonlyMap<string, { readonly photos: readonly LibraryDocumentRef[]; readonly confirmed: boolean }>;
  /** Shots with neither an assigned nor a suggested photo. */
  readonly missing: readonly LibraryProductShot[];
  readonly unassigned: readonly LibraryDocumentRef[];
}

export function productCoverage(
  row: Pick<ProductRow, 'photos'>,
  shots: readonly LibraryProductShot[],
  suggestions: ReadonlyMap<string, string>,
): ProductCoverage {
  const assigned = new Map<string, LibraryDocumentRef[]>();
  const suggested = new Map<string, LibraryDocumentRef[]>();
  const unassigned: LibraryDocumentRef[] = [];
  for (const photo of row.photos) {
    const own = photoShotId(photo, shots);
    if (own === null) unassigned.push(photo);
    const id = own ?? suggestions.get(photo.id);
    if (id === undefined) continue;
    const into = own === null ? suggested : assigned;
    into.set(id, [...(into.get(id) ?? []), photo]);
  }
  const byShot = new Map<string, { photos: readonly LibraryDocumentRef[]; confirmed: boolean }>();
  for (const { id } of shots) {
    const sure = assigned.get(id) ?? [];
    const photos = [...sure, ...(suggested.get(id) ?? [])];
    if (photos.length > 0) byShot.set(id, { photos, confirmed: sure.length > 0 });
  }
  return { byShot, missing: shots.filter(({ id }) => !byShot.has(id)), unassigned };
}

/**
 * The edited shot list. A shot keeps its id when it is renamed, so photos keep their shot; a new one takes an id no
 * shot had, so photos of a removed shot never move to it.
 */
export function editedShots(entries: readonly { readonly id: string | null; readonly label: string }[], taken: Iterable<string>): LibraryProductShot[] {
  const used = new Set(taken);
  const labels = new Set<string>();
  const shots: LibraryProductShot[] = [];
  for (const entry of entries) {
    const label = cleanProductText(entry.label, PRODUCT_LIMITS.shotLabel);
    if (!label || labels.has(label.toLowerCase()) || shots.length >= MAX_SHOTS) continue;
    labels.add(label.toLowerCase());
    let id = entry.id;
    if (id === null) {
      const base = (nameTokens(label).join('-').replace(/[^a-z0-9-]/gu, '') || 'shot').slice(0, 24);
      id = base;
      for (let count = 2; used.has(id); count += 1) id = `${base}-${count.toString()}`;
      used.add(id);
    }
    shots.push({ id, label });
  }
  return shots;
}
