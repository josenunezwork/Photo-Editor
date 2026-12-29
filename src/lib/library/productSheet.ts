/**
 * Products as the project stores them: `LibraryProject.productSheet` (details and the shot list) and
 * `LibraryDocumentRef.shot`. Both live in the project's own row, so one write changes a product, its photos' grouping
 * and their shots together, Undo takes all of it back, and deleting the project deletes it.
 *
 * A product's id is the family id its photos store in `productFamily`. An automatic group has no stored id and can take
 * another one when photos are added, renamed or measured, so saving details also stores the id on every photo of the
 * group (`pinnedFamilyId`), as moving a photo by hand does.
 *
 * Not in `products-lazy/`: By Product reads it too, and the Products page imports By Product's grouping, so in that chunk
 * the two would import each other, and Ask cannot open in a build with a chunk cycle.
 */
import type { LibraryDocumentRef, LibraryProductDetails, LibraryProductSheet, LibraryProductShot, LibraryProject } from '@/lib/library/types';
import { isRecord } from '@/lib/guards';

export const MAX_PRODUCTS = 2_000;
export const MAX_SHOTS = 12;
export const PRODUCT_LIMITS = Object.freeze({ id: 240, name: 120, code: 64, variant: 60, note: 500, shotId: 32, shotLabel: 24 });

export const DEFAULT_SHOTS: readonly LibraryProductShot[] = Object.freeze([
  { id: 'front', label: 'Front' },
  { id: 'angle', label: 'Angle' },
  { id: 'detail', label: 'Detail' },
  { id: 'in-use', label: 'In use' },
]);

/** One line of text without control characters, cut to `max`, or undefined when nothing is left. */
export function cleanProductText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/gu, ' ').normalize('NFC').trim();
  // By character, so a cut never leaves half of one.
  const cut = text.length > max ? [...text].reduce((kept, char) => (kept.length + char.length > max ? kept : kept + char), '').trim() : text;
  return cut || undefined;
}

function validText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function readProduct(value: unknown): LibraryProductDetails | null {
  if (!isRecord(value) || !validText(value.id, PRODUCT_LIMITS.id) || !validText(value.name, PRODUCT_LIMITS.name)) return null;
  const optional = (key: 'code' | 'variant' | 'note') => (validText(value[key], PRODUCT_LIMITS[key]) ? { [key]: value[key] } : {});
  return { id: value.id, name: value.name, ...optional('code'), ...optional('variant'), ...optional('note'), ...(value.notInList === true ? { notInList: true as const } : {}) };
}

function readShot(value: unknown): LibraryProductShot | null {
  return isRecord(value) && validText(value.id, PRODUCT_LIMITS.shotId) && validText(value.label, PRODUCT_LIMITS.shotLabel)
    ? { id: value.id, label: value.label } : null;
}

function readRows<T extends { readonly id: string }>(value: unknown, read: (row: unknown) => T | null, max: number): T[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const rows: T[] = [];
  for (const entry of value) {
    if (rows.length >= max) break;
    const row = read(entry);
    if (!row || seen.has(row.id)) continue;
    seen.add(row.id);
    rows.push(row);
  }
  return rows;
}

export interface ProductSheetView {
  readonly products: readonly LibraryProductDetails[];
  readonly shots: readonly LibraryProductShot[];
  /** False when a newer build wrote the sheet: it reads as empty and must not be written over. */
  readonly writable: boolean;
}

/** The stored sheet, row by row: a row this build cannot read is skipped, never the list. */
export function readProductSheet(project: Pick<LibraryProject, 'productSheet'>): ProductSheetView {
  const sheet: unknown = project.productSheet;
  if (sheet === undefined || sheet === null) return { products: [], shots: DEFAULT_SHOTS, writable: true };
  if (!isRecord(sheet) || typeof sheet.version !== 'number') return { products: [], shots: DEFAULT_SHOTS, writable: true };
  if (sheet.version !== 1) return { products: [], shots: DEFAULT_SHOTS, writable: false };
  const shots = readRows(sheet.shots, readShot, MAX_SHOTS);
  return { products: readRows(sheet.products, readProduct, MAX_PRODUCTS), shots: shots.length > 0 ? shots : DEFAULT_SHOTS, writable: true };
}

/** What to store, or undefined when nothing is left to say. */
export function storedProductSheet(products: readonly LibraryProductDetails[], shots: readonly LibraryProductShot[] | null): LibraryProductSheet | undefined {
  if (products.length === 0 && shots === null) return undefined;
  return { version: 1, ...(shots ? { shots } : {}), products };
}

/** The photo's shot, when it is one the project still lists. */
export function photoShotId(photo: Pick<LibraryDocumentRef, 'shot'>, shots: readonly LibraryProductShot[]): string | null {
  const shot: unknown = photo.shot;
  return typeof shot === 'string' && shots.some(entry => entry.id === shot) ? shot : null;
}

/** The parts of a By Product group this layer uses. */
export interface ProductGroup {
  readonly id: string;
  /** The id a photo moved here stores, when it is not `id`. */
  readonly storedId?: string;
  readonly label: string;
  readonly photos: readonly LibraryDocumentRef[];
}

export interface ProductRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly variant: string | null;
  readonly note: string | null;
  readonly photos: readonly LibraryDocumentRef[];
  /** A person saved details for it; otherwise it is only a group the page found. */
  readonly saved: boolean;
  /** True when the last imported product list no longer included this saved product. */
  readonly notInList?: boolean;
}

export const familyIdOf = (photo: Pick<LibraryDocumentRef, 'productFamily'>): string | null =>
  photo.productFamily?.kind === 'family' ? photo.productFamily.id : null;

/** The one SKU all of these photos carry, from a product list matched to them earlier. */
function sharedSku(photos: readonly LibraryDocumentRef[]): string | null {
  const sku = photos[0]?.product?.sku;
  return sku && photos.every(photo => photo.product?.sku === sku) ? sku : null;
}

/**
 * The project's products: every group By Product shows, then saved products no group holds. A saved product with one
 * photo is not a group, so its photo is found by the family id it stores.
 */
export function productRows(
  documents: readonly LibraryDocumentRef[],
  products: readonly LibraryProductDetails[],
  groups: readonly ProductGroup[],
): ProductRow[] {
  const byId = new Map(products.map(product => [product.id, product]));
  const placed = new Set<string>();
  const rows: ProductRow[] = [];
  const add = (id: string, saved: LibraryProductDetails | undefined, name: string, photos: readonly LibraryDocumentRef[]) => {
    rows.push({ id, name, code: saved ? saved.code ?? null : sharedSku(photos), variant: saved?.variant ?? null, note: saved?.note ?? null, photos, saved: saved !== undefined, notInList: saved?.notInList === true });
    if (saved) placed.add(saved.id);
  };
  const grouped = new Set<string>();
  for (const group of groups) {
    for (const photo of group.photos) grouped.add(photo.id);
    const own = group.storedId ?? group.id;
    const candidates = [own, group.id, ...group.photos.map(familyIdOf)];
    const saved = candidates.map(id => (id !== null && !placed.has(id) ? byId.get(id) : undefined)).find(product => product !== undefined);
    // By Product renames a group on its photos, so the group's name is the newer one.
    add(saved?.id ?? own, saved, group.label, group.photos);
  }
  const alone = new Map<string, LibraryDocumentRef[]>();
  for (const photo of documents) {
    const id = familyIdOf(photo);
    if (id === null || grouped.has(photo.id) || !byId.has(id) || placed.has(id)) continue;
    alone.set(id, [...(alone.get(id) ?? []), photo]);
  }
  for (const product of products) {
    if (placed.has(product.id)) continue;
    const photos = alone.get(product.id) ?? [];
    const label = photos[0]?.productFamily?.kind === 'family' ? photos[0].productFamily.label : product.name;
    add(product.id, product, label, photos);
  }
  return rows;
}

const SHAPE_ID = 'shape:';

/**
 * The id saving details stores on the photos of a row. A group found by shape alone is named after one of its photos,
 * and grouping looks that photo up again once the photos have file names worth reading; it gets an id of its own.
 */
export function pinnedFamilyId(row: Pick<ProductRow, 'id' | 'photos'>): string {
  if (!row.id.startsWith(SHAPE_ID) || row.photos.some(photo => familyIdOf(photo) === row.id)) return row.id;
  return `manual:${row.id.slice(SHAPE_ID.length)}`;
}

/** A new product's id, for one that no photo names. */
export function newProductId(): string {
  return `list:${globalThis.crypto.randomUUID()}`;
}
