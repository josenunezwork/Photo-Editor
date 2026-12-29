import { isRecord } from '@/lib/guards';
import { MAX_PRODUCTS, familyIdOf, readProductSheet } from '@/lib/library/productSheet';
import type { LibraryDocumentRef, LibraryProductSheet, LibraryProject } from '@/lib/library/types';

/** The stored rows of the products these photos belong to, as written, so a field this build does not know goes along. */
function productsOf(source: LibraryProject, photos: readonly LibraryDocumentRef[]): LibraryProductSheet['products'] {
  const ids = new Set(photos.map(familyIdOf));
  const rows: unknown = source.productSheet?.products;
  return Array.isArray(rows) ? rows.filter(row => isRecord(row) && typeof row.id === 'string' && ids.has(row.id)) : [];
}

/** For a new project: the shot list and the details of the copied photos' products. A newer build's sheet goes along whole. */
export function productSheetForCopy(source: LibraryProject, photos: readonly LibraryDocumentRef[]): LibraryProductSheet | undefined {
  const sheet = source.productSheet;
  if (!sheet || !readProductSheet(source).writable) return sheet;
  const products = productsOf(source, photos);
  return products.length > 0 || sheet.shots ? { ...sheet, products } : undefined;
}

/** For a project that exists: only products it does not have yet. Its own details and shot list stay as they are. */
export function productSheetWithCopies(target: LibraryProject, source: LibraryProject, photos: readonly LibraryDocumentRef[]): LibraryProductSheet | undefined {
  const own = target.productSheet;
  if (!readProductSheet(target).writable || !readProductSheet(source).writable) return own;
  const products = own?.products ?? [];
  const has = new Set(products.map(product => product.id));
  const added = productsOf(source, photos).filter(product => !has.has(product.id)).slice(0, Math.max(0, MAX_PRODUCTS - products.length));
  return added.length > 0 ? { ...own, version: 1, products: [...products, ...added] } : own;
}
