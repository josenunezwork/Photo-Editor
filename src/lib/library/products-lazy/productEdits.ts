/**
 * Edits to a project's products, each a function from the stored project to the next one, and the patch that takes an
 * edit back. Every edit runs inside one write of the project's row, so product details, grouping, shots and photo names
 * change together or not at all.
 */
import { isRecord } from '@/lib/guards';
import type { ProjectChangeUndo } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProductDetails, LibraryProductShot, LibraryProject } from '@/lib/library/types';
import { MAX_PRODUCTS, PRODUCT_LIMITS, cleanProductText, familyIdOf, pinnedFamilyId, readProductSheet, storedProductSheet, type ProductRow } from '@/lib/library/productSheet';

type PhotoField = 'title' | 'product' | 'productFamily' | 'shot';
const PHOTO_FIELDS: readonly PhotoField[] = ['title', 'product', 'productFamily', 'shot'];

export type ProductPatchEntry =
  | { readonly kind: 'photo'; readonly id: string; readonly field: PhotoField; readonly before: unknown; readonly after: unknown }
  /** `at` is where the row stood, so taking back a removal puts it there again. */
  | { readonly kind: 'product'; readonly id: string; readonly at: number; readonly before: LibraryProductDetails | null; readonly after: LibraryProductDetails | null }
  | { readonly kind: 'shots'; readonly before: readonly LibraryProductShot[] | null; readonly after: readonly LibraryProductShot[] | null };

/** Refused inside a write; `reason` is what the page explains. */
export class ProductEditRefusal extends Error {
  constructor(readonly reason: 'moved' | 'newer' | 'full') { super(`Product edit refused: ${reason}`); }
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((entry, index) => same(entry, b[index]));
  if (!isRecord(a) || !isRecord(b)) return (a ?? null) === (b ?? null);
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(key => same(a[key], b[key]));
};

/** The rows as stored, readable or not: an edit never drops a row this build cannot read. */
function rawProducts(project: LibraryProject): readonly LibraryProductDetails[] {
  const products: unknown = project.productSheet?.products;
  return Array.isArray(products) ? products as LibraryProductDetails[] : [];
}
function rawShots(project: LibraryProject): readonly LibraryProductShot[] | null {
  const shots: unknown = project.productSheet?.shots;
  return Array.isArray(shots) ? shots as LibraryProductShot[] : null;
}

function withSheet(project: LibraryProject, products: readonly LibraryProductDetails[], shots: readonly LibraryProductShot[] | null): LibraryProject {
  if (!readProductSheet(project).writable) throw new ProductEditRefusal('newer');
  if (products.length > MAX_PRODUCTS && products.length > rawProducts(project).length) throw new ProductEditRefusal('full');
  const sheet = storedProductSheet(products, shots);
  const next: LibraryProject = { ...project };
  const stored: unknown = project.productSheet;
  const { version: _version, shots: _shots, products: _products, ...added } = isRecord(stored) ? stored : {};
  if (sheet) next.productSheet = { ...added, ...sheet };
  else if (Object.keys(added).length > 0) next.productSheet = { ...added, version: 1, products: [] };
  else delete next.productSheet;
  return next;
}

/** The new details over the stored row: a field another build added to it stays. */
function overStored(stored: unknown, next: LibraryProductDetails): LibraryProductDetails {
  if (!isRecord(stored)) return next;
  const { id: _id, name: _name, code: _code, variant: _variant, note: _note, notInList: _notInList, ...added } = stored;
  return { ...added, ...next };
}

function withProduct(products: readonly LibraryProductDetails[], id: string, next: LibraryProductDetails | null, at = products.length): LibraryProductDetails[] {
  // Only the first row with the id, which is the one a patch records: a second one could not be put back.
  const index = products.findIndex(row => isRecord(row) && row.id === id);
  const rest = [...products];
  if (index >= 0) rest.splice(index, 1);
  if (next) rest.splice(index >= 0 ? index : Math.min(at, rest.length), 0, next);
  return rest;
}

export function editPhotos(project: LibraryProject, ids: ReadonlySet<string>, edit: (photo: LibraryDocumentRef) => LibraryDocumentRef): LibraryProject {
  return { ...project, documents: project.documents.map(photo => (ids.has(photo.id) ? edit(photo) : photo)) };
}

/** Every photo an edit names must still be in the project. */
function requirePhotos(project: LibraryProject, ids: ReadonlySet<string>): void {
  let found = 0;
  for (const photo of project.documents) if (ids.has(photo.id)) found += 1;
  if (found !== ids.size) throw new ProductEditRefusal('moved');
}

export interface ProductFields { readonly name: string; readonly code: string; readonly variant: string; readonly note: string }

export function productDetails(id: string, fields: ProductFields): LibraryProductDetails | null {
  const name = cleanProductText(fields.name, PRODUCT_LIMITS.name);
  if (!name) return null;
  const code = cleanProductText(fields.code, PRODUCT_LIMITS.code);
  const variant = cleanProductText(fields.variant, PRODUCT_LIMITS.variant);
  const note = cleanProductText(fields.note, PRODUCT_LIMITS.note);
  return { id, name, ...(code ? { code } : {}), ...(variant ? { variant } : {}), ...(note ? { note } : {}) };
}

/**
 * Stores the product on its photos: the group, and the code as the photo's SKU where the photo has none, still has
 * the product's earlier one, or still carries another product's code from this sheet. A SKU of its own stays.
 */
function onPhoto(photo: LibraryDocumentRef, product: LibraryProductDetails, earlierCode: string | null, sheetCodes?: ReadonlySet<string>): LibraryDocumentRef {
  const next: LibraryDocumentRef = { ...photo, productFamily: { kind: 'family', id: product.id, label: product.name } };
  const sku = photo.product?.sku;
  if (sku !== undefined && sku !== earlierCode && !sheetCodes?.has(sku)) return next;
  const { sku: _earlier, ...rest } = photo.product ?? {};
  const details = product.code ? { ...rest, sku: product.code } : rest;
  if (Object.keys(details).length > 0) next.product = details; else delete next.product;
  return next;
}

/** An id for this row that no photo outside it already stores. */
export function freeFamilyId(project: LibraryProject, row: Pick<ProductRow, 'id' | 'photos'>): string {
  const base = pinnedFamilyId(row);
  if (base === row.id) return base;
  const own = new Set(row.photos.map(photo => photo.id));
  const taken = new Set(project.documents.filter(photo => !own.has(photo.id)).map(familyIdOf));
  for (const product of readProductSheet(project).products) taken.add(product.id);
  let id = base;
  for (let count = 2; taken.has(id); count += 1) id = `${base}:${count.toString()}`;
  return id;
}

/** Saves a product and holds its photos together under its id, which is what keeps the details with them. */
export function saveProduct(project: LibraryProject, row: Pick<ProductRow, 'id' | 'photos' | 'code'>, fields: ProductFields): LibraryProject {
  const ids = new Set(row.photos.map(photo => photo.id));
  requirePhotos(project, ids);
  const product = productDetails(freeFamilyId(project, row), fields);
  if (!product) return project;
  const products = rawProducts(project);
  const stored = products.find(entry => isRecord(entry) && entry.id === product.id);
  const kept = isRecord(stored) && stored.notInList === true ? { ...product, notInList: true as const } : product;
  const sheetCodes = new Set(readProductSheet(project).products.flatMap(entry => (entry.code ? [entry.code] : [])));
  const next = withSheet(project, withProduct(products, product.id, overStored(stored, kept)), rawShots(project));
  return editPhotos(next, ids, photo => onPhoto(photo, kept, row.code, sheetCodes));
}

/**
 * Changes some of a product's details and keeps the rest as stored now, not as shown: an edit made while an earlier
 * one was still being saved must not bring back the earlier values.
 */
export function editProduct(project: LibraryProject, row: ProductRow, patch: Partial<ProductFields>): LibraryProject {
  const ids = new Set(row.photos.map(photo => photo.id));
  const photos = project.documents.filter(photo => ids.has(photo.id));
  const stored = [...new Set(photos.map(familyIdOf))];
  const id = stored.length === 1 && stored[0] ? stored[0] : row.id;
  const saved = readProductSheet(project).products.find(product => product.id === id);
  const family = photos[0]?.productFamily;
  const now = saved ?? { name: row.name, code: row.code, variant: row.variant, note: row.note };
  return saveProduct(project, { id, photos: row.photos, code: now.code ?? null }, {
    name: family?.kind === 'family' ? family.label : now.name, code: now.code ?? '', variant: now.variant ?? '', note: now.note ?? '', ...patch,
  });
}

/** Moves photos into a product. A photo's code follows it only when the photo had it from its own product list. */
export function movePhotosToProduct(project: LibraryProject, target: ProductRow, photos: ReadonlyMap<string, string | null>): LibraryProject {
  const held = editProduct(project, target, {});
  const product = readProductSheet(held).products.find(row => row.id === (target.photos.length > 0
    ? familyIdOf(held.documents.find(photo => photo.id === target.photos[0]!.id)!) : target.id));
  if (!product) throw new ProductEditRefusal('moved');
  const byCode = new Map<string | null, string[]>();
  for (const [id, code] of photos) byCode.set(code, [...(byCode.get(code) ?? []), id]);
  return placeProducts(held, [...byCode].map(([earlierCode, photoIds]) => ({ product, photoIds, earlierCode })));
}

/** Takes a product without photos off the list. */
export function removeProduct(project: LibraryProject, id: string): LibraryProject {
  if (project.documents.some(photo => familyIdOf(photo) === id)) throw new ProductEditRefusal('moved');
  return withSheet(project, withProduct(rawProducts(project), id, null), rawShots(project));
}

export function setShotList(project: LibraryProject, shots: readonly LibraryProductShot[]): LibraryProject {
  return withSheet(project, rawProducts(project), shots);
}

export function setPhotoShots(project: LibraryProject, shots: ReadonlyMap<string, string | null>): LibraryProject {
  const ids = new Set(shots.keys());
  requirePhotos(project, ids);
  if (!readProductSheet(project).writable) throw new ProductEditRefusal('newer');
  return editPhotos(project, ids, photo => {
    const shot = shots.get(photo.id) ?? null;
    if ((photo.shot ?? null) === shot) return photo;
    const next = { ...photo };
    if (shot === null) delete next.shot; else next.shot = shot;
    return next;
  });
}

export interface ProductPlacement { readonly product: LibraryProductDetails; readonly photoIds: readonly string[]; readonly earlierCode: string | null }

export interface PlaceProductsOptions {
  /** Mark saved products absent from `placements` as not in the imported list, and clear the mark on those present. */
  readonly markUnlisted?: boolean;
}

/** Saves many products at once and puts the listed photos in them. */
export function placeProducts(project: LibraryProject, placements: readonly ProductPlacement[], options?: PlaceProductsOptions): LibraryProject {
  const byPhoto = new Map<string, ProductPlacement>();
  for (const placement of placements) for (const id of placement.photoIds) byPhoto.set(id, placement);
  const ids = new Set(byPhoto.keys());
  requirePhotos(project, ids);
  const products = [...rawProducts(project)];
  const at = new Map<unknown, number>();
  products.forEach((row, index) => { if (isRecord(row) && !at.has(row.id)) at.set(row.id, index); });
  const placedIds = new Set<string>();
  for (const { product } of placements) {
    placedIds.add(product.id);
    const index = at.get(product.id);
    if (index === undefined) { at.set(product.id, products.length); products.push(product); }
    else {
      const existing = products[index];
      const next = !options?.markUnlisted && isRecord(existing) && existing.notInList === true ? { ...product, notInList: true as const } : product;
      products[index] = overStored(existing, next);
    }
  }
  if (options?.markUnlisted) {
    const valid = new Set(readProductSheet(project).products.map(row => row.id));
    for (const [id, index] of at) {
      if (typeof id !== 'string' || placedIds.has(id) || !valid.has(id)) continue;
      const existing = products[index];
      if (isRecord(existing) && existing.notInList !== true) products[index] = { ...existing, notInList: true };
    }
  }
  const sheetProducts = readProductSheet(project).products;
  const codes = new Map(sheetProducts.map(row => [row.id, row.code]));
  const sheetCodes = new Set(sheetProducts.flatMap(row => (row.code ? [row.code] : [])));
  return editPhotos(withSheet(project, products, rawShots(project)), ids, photo => {
    const { product, earlierCode } = byPhoto.get(photo.id)!;
    // The code of the product it leaves (or any product in the sheet) is not its own: kept, exports would file it under that number.
    const leaving = codes.get(familyIdOf(photo) ?? '');
    return onPhoto(photo, product, leaving !== undefined && photo.product?.sku === leaving ? leaving : earlierCode, sheetCodes);
  });
}

export interface PhotoNaming { readonly id: string; readonly before: string; readonly after: string }

/**
 * Renames photos. Automatic groups come from names, so each photo's group is stored in the same write: renaming never
 * moves a photo to another product.
 */
export function renamePhotos(project: LibraryProject, names: readonly PhotoNaming[], rows: readonly ProductRow[]): LibraryProject {
  const byId = new Map(names.map(entry => [entry.id, entry]));
  requirePhotos(project, new Set(byId.keys()));
  if (project.documents.some(photo => byId.has(photo.id) && byId.get(photo.id)!.before !== photo.title)) throw new ProductEditRefusal('moved');
  const groups = new Map<string, { id: string; label: string }>();
  for (const row of rows) {
    if (row.photos.length === 0 || !row.photos.some(photo => byId.has(photo.id))) continue;
    const group = { id: freeFamilyId(project, row), label: row.name.slice(0, PRODUCT_LIMITS.id) };
    for (const photo of row.photos) groups.set(photo.id, group);
  }
  return {
    ...project,
    documents: project.documents.map(photo => {
      const name = byId.get(photo.id), group = groups.get(photo.id);
      if (!name && !group) return photo;
      return {
        ...photo,
        ...(name ? { title: name.after } : {}),
        ...(group && photo.productFamily?.kind !== 'family' ? { productFamily: { kind: 'family' as const, ...group } } : {}),
      };
    }),
  };
}

/** What an edit changed, field by field. */
export function productPatch(before: LibraryProject, after: LibraryProject): ProductPatchEntry[] {
  const entries: ProductPatchEntry[] = [];
  const earlier = new Map(before.documents.map(photo => [photo.id, photo]));
  for (const photo of after.documents) {
    const was = earlier.get(photo.id);
    if (!was || was === photo) continue;
    for (const field of PHOTO_FIELDS) {
      if (!same(was[field], photo[field])) entries.push({ kind: 'photo', id: photo.id, field, before: was[field] ?? null, after: photo[field] ?? null });
    }
  }
  const index = (project: LibraryProject) => {
    const rows = new Map<string, { readonly at: number; readonly row: LibraryProductDetails }>();
    rawProducts(project).forEach((row, at) => { if (isRecord(row) && typeof row.id === 'string' && !rows.has(row.id)) rows.set(row.id, { at, row }); });
    return rows;
  };
  const from = index(before), to = index(after);
  for (const id of new Set([...from.keys(), ...to.keys()])) {
    const old = from.get(id), now = to.get(id);
    if (!same(old?.row, now?.row)) entries.push({ kind: 'product', id, at: (old ?? now)!.at, before: old?.row ?? null, after: now?.row ?? null });
  }
  if (!same(rawShots(before), rawShots(after))) entries.push({ kind: 'shots', before: rawShots(before), after: rawShots(after) });
  return entries;
}

export const invertedPatch = (entries: readonly ProductPatchEntry[]): ProductPatchEntry[] =>
  entries.map(entry => ({ ...entry, before: entry.after, after: entry.before }) as ProductPatchEntry);

/**
 * Puts each `before` back where the project still holds the `after`. Counted per photo; a product or shot list without
 * photos in the step counts as one. With `whole`, one value that moved on refuses everything, which is what Redo needs.
 */
export function undonePatch(
  project: LibraryProject, createdAt: number, entries: readonly ProductPatchEntry[], whole = false,
): { readonly project: LibraryProject | null; readonly outcome: ProjectChangeUndo } {
  const none = { restored: 0, changedSince: 0, missing: 0 };
  if (project.createdAt !== createdAt) return { project: null, outcome: { status: 'gone', ...none } };
  if (project.deletedAt !== undefined) return { project: null, outcome: { status: 'deleted', ...none } };
  if (!readProductSheet(project).writable) return { project: null, outcome: { status: 'done', ...none, changedSince: 1 } };
  const byPhoto = new Map<string, Extract<ProductPatchEntry, { kind: 'photo' }>[]>();
  for (const entry of entries) if (entry.kind === 'photo') byPhoto.set(entry.id, [...(byPhoto.get(entry.id) ?? []), entry]);
  let restored = 0, changedSince = 0;
  const found = new Set<string>();
  const documents = project.documents.map(photo => {
    const own = byPhoto.get(photo.id);
    if (!own) return photo;
    found.add(photo.id);
    // One photo goes back whole or stays: a name without its group would let the photo change products.
    if (!own.every(entry => same(photo[entry.field] ?? null, entry.after))) { changedSince += 1; return photo; }
    restored += 1;
    const next: Record<string, unknown> = { ...photo };
    for (const { field, before } of own) { if (before === null) delete next[field]; else next[field] = before; }
    return next as unknown as LibraryDocumentRef;
  });
  let products = rawProducts(project), shots = rawShots(project), sheetRestored = 0, sheetChanged = 0;
  for (const entry of entries) {
    if (entry.kind === 'photo') continue;
    const current = entry.kind === 'shots' ? shots : products.find(row => isRecord(row) && row.id === entry.id);
    if (!same(current ?? null, entry.after)) { sheetChanged += 1; continue; }
    sheetRestored += 1;
    if (entry.kind === 'shots') shots = entry.before; else products = withProduct(products, entry.id, entry.before, entry.at);
  }
  changedSince += sheetChanged;
  if (byPhoto.size === 0) restored += sheetRestored;
  const missing = byPhoto.size - found.size;
  if (whole && changedSince + missing > 0) return { project: null, outcome: { status: 'done', restored: 0, changedSince, missing } };
  const next = restored + sheetRestored === 0 ? null : stamped(withSheet({ ...project, documents }, products, shots), project);
  return { project: next, outcome: { status: 'done', restored: restored || (sheetRestored > 0 ? sheetRestored : 0), changedSince, missing } };
}

export function stamped(next: LibraryProject, before: LibraryProject, now = Date.now()): LibraryProject {
  return { ...next, updatedAt: Math.max(now, before.updatedAt + 1) };
}
