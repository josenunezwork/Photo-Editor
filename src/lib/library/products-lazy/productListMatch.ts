/**
 * Which listed product each photo shows, from file names and codes alone. `sure` needs a whole, unambiguous match with
 * nothing left over that could name another product; everything weaker is offered to the person, who decides.
 */
import type { LibraryDocumentRef, LibraryProductDetails, LibraryProject } from '@/lib/library/types';
import { freeFamilyId, type ProductPlacement } from './productEdits';
import { compactCode, type ListDetail, type ListedProduct } from './productListTable';
import { newProductId, readProductSheet, type ProductRow } from '@/lib/library/productSheet';
import { isShotWord } from './productShots';
import { nameTokens, withoutImageExtension } from './productText';

export interface MatchPhoto {
  readonly id: string;
  readonly title: string;
  readonly fileName: string | null;
  /** The product row the photo is in now, so a group's odd photo out can follow the others. */
  readonly rowId: string | null;
  /** That row as the page shows it. A saved one says what the photo shows, however the photo is named. */
  readonly row?: Pick<ProductRow, 'name' | 'code' | 'variant' | 'saved'> | undefined;
}
export type MatchReason = 'file' | 'code' | 'name' | 'group';
export interface PhotoMatch {
  readonly photoId: string;
  /** Best first. `sure` has exactly one. */
  readonly options: readonly { readonly key: string; readonly reason: MatchReason }[];
  readonly sure: boolean;
}

const MAX_OPTIONS = 5;
const MAX_JOINED = 8;

const push = <K, V>(map: Map<K, V[]>, key: K, value: V) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };

/** What may follow a product in a file name without naming another one: a short number or a shot. */
const isFiller = (token: string) => /^\d{1,3}$/u.test(token) || isShotWord(token) || token === 'in' || token === 'copy' || token === 'final';

/** A code strong enough to be believed inside a longer name: at least four characters, one of them a digit. */
const isStrongCode = (code: string) => code.length >= 4 && /\d/u.test(code);

interface Span { readonly from: number; readonly to: number; readonly products: readonly ListedProduct[] }

/** Every run of tokens that spells a key of `index`, without the ones inside a longer run. */
function spans(tokens: readonly string[], index: ReadonlyMap<string, readonly ListedProduct[]>): Span[] {
  const found: Span[] = [];
  for (let from = 0; from < tokens.length; from += 1) {
    let joined = '';
    for (let to = from; to < tokens.length && to < from + MAX_JOINED; to += 1) {
      joined += tokens[to]!;
      const products = index.get(joined);
      if (products) found.push({ from, to, products });
    }
  }
  return found.filter(span => !found.some(other => other !== span && other.from <= span.from && other.to >= span.to && other.to - other.from > span.to - span.from));
}

function matchOne(names: readonly string[], byFile: ReadonlyMap<string, readonly ListedProduct[]>, byCode: ReadonlyMap<string, readonly ListedProduct[]>,
  byName: ReadonlyMap<string, readonly ListedProduct[]>, byWord: ReadonlyMap<string, readonly ListedProduct[]>): Omit<PhotoMatch, 'photoId'> | null {
  const option = (products: Iterable<ListedProduct>, reason: MatchReason) => [...new Set([...products].map(product => product.key))].slice(0, MAX_OPTIONS).map(key => ({ key, reason }));
  const files = option(names.flatMap(name => byFile.get(name.toLowerCase()) ?? byFile.get(withoutImageExtension(name).toLowerCase()) ?? []), 'file');
  if (files.length > 0) return { options: files, sure: files.length === 1 };

  let weak: Omit<PhotoMatch, 'photoId'> | null = null;
  for (const [index, reason] of [[byCode, 'code'], [byName, 'name']] as const) {
    for (const name of names) {
      const tokens = nameTokens(withoutImageExtension(name));
      const hits = spans(tokens, index);
      if (hits.length === 0) continue;
      const products = [...new Set(hits.flatMap(hit => hit.products))];
      const rest = tokens.filter((_, at) => !hits.some(hit => at >= hit.from && at <= hit.to));
      // Colours that share a name are told apart by the colour in the file name.
      const variants = products.length > 1 ? products.filter(product => product.variant && nameTokens(product.variant).every(word => rest.includes(word))) : products;
      const chosen = variants.length === 1 ? variants[0]! : null;
      if (!chosen) { weak ??= { options: option(products, reason), sure: false }; continue; }
      const known = new Set([...nameTokens(chosen.name), ...nameTokens(chosen.variant ?? '')]);
      const clean = rest.every(token => isFiller(token) || known.has(token));
      const strong = reason === 'name' || rest.length === 0 || isStrongCode(compactCode(chosen.code ?? ''));
      if (clean && strong) return { options: option([chosen], reason), sure: true };
      weak ??= { options: option([chosen, ...products], reason), sure: false };
    }
    if (weak) return weak;
  }

  // Most of a product's words, in any order: worth asking about, never worth assuming.
  const words = new Set(names.flatMap(name => nameTokens(withoutImageExtension(name))));
  const score = new Map<ListedProduct, number>();
  for (const word of words) for (const product of byWord.get(word) ?? []) score.set(product, (score.get(product) ?? 0) + 1);
  const likely = [...score]
    .map(([product, count]) => ({ product, count, share: count / new Set(nameTokens(product.name)).size }))
    .filter(entry => entry.count >= 2 && entry.share >= 0.6)
    .sort((a, b) => b.share - a.share || b.count - a.count)
    .map(entry => entry.product);
  return likely.length > 0 ? { options: option(likely, 'name'), sure: false } : null;
}

type Match = Omit<PhotoMatch, 'photoId'>;
const wordsKey = (name: string, variant: string | null | undefined) => `${nameTokens(name).join(' ')}|${nameTokens(variant ?? '').join(' ')}`;

/** Listed products without a color whose name is listed once: such a one can be the only saved product of that name, whatever its color. */
function listedWithoutColor(products: readonly ListedProduct[]): ReadonlyMap<string, ListedProduct> {
  const byName = new Map<string, ListedProduct[]>();
  for (const product of products) push(byName, wordsKey(product.name, null), product);
  return new Map([...byName].flatMap(([name, listed]) => (listed.length === 1 && !listed[0]!.variant ? [[name, listed[0]!] as const] : [])));
}

/**
 * What the list calls the product a photo is already in. The same name and color under another number can be a corrected
 * number or another product, and a number that now has another name can have changed hands: both are asked, never assumed.
 */
function matchOwnRow(row: MatchPhoto['row'], byCode: ReadonlyMap<string, readonly ListedProduct[]>, byWords: ReadonlyMap<string, readonly ListedProduct[]>,
  taken: ReadonlySet<ListedProduct>, colorless: ListedProduct | undefined): Match | null {
  if (!row?.saved) return null;
  const code = compactCode(row.code ?? '');
  const numbered = code ? byCode.get(code) ?? [] : [], named = byWords.get(wordsKey(row.name, row.variant)) ?? (colorless ? [colorless] : []);
  const both = numbered.filter(product => named.includes(product));
  if (both.length === 1) return { options: [{ key: both[0]!.key, reason: 'code' }], sure: true };
  const free = named.filter(product => !taken.has(product));
  const options = [...new Set([...free, ...numbered])];
  if (options.length === 0) return null;
  const sure = options.length === 1 && (numbered.length === 1 || !code || !options[0]!.code);
  return { options: options.slice(0, MAX_OPTIONS).map(({ key }) => ({ key, reason: numbered.some(product => product.key === key) ? 'code' : 'name' })), sure };
}

/** The product a photo is in and the photo's name, weighed together: where they disagree the person is asked. */
function weighed(own: Match | null, named: Match | null): Match | null {
  if (!own || !named || named.options[0]!.reason === 'file') return named ?? own;
  if (own.sure && (!named.sure || named.options[0]!.key === own.options[0]!.key)) return own;
  const options = [...own.options, ...named.options.filter(option => !own.options.some(({ key }) => key === option.key))];
  return { options: options.slice(0, MAX_OPTIONS), sure: options.length === 1 && named.sure };
}

/** One entry per photo that some listed product could be; the rest match nothing. */
export function matchPhotosToList(photos: readonly MatchPhoto[], products: readonly ListedProduct[]): PhotoMatch[] {
  const byFile = new Map<string, ListedProduct[]>(), byCode = new Map<string, ListedProduct[]>();
  const byName = new Map<string, ListedProduct[]>(), byWord = new Map<string, ListedProduct[]>();
  for (const product of products) {
    for (const file of product.files) {
      push(byFile, file.toLowerCase(), product);
      const stem = withoutImageExtension(file).toLowerCase();
      if (stem !== file.toLowerCase()) push(byFile, stem, product);
    }
    const code = compactCode(product.code ?? '');
    if (code.length >= 2) push(byCode, code, product);
    const words = nameTokens(product.name);
    if (words.join('').length >= 3) push(byName, words.join(''), product);
    for (const word of new Set(words)) if (word.length >= 3 && !isShotWord(word)) push(byWord, word, product);
  }
  const byWords = new Map<string, ListedProduct[]>();
  for (const product of products) push(byWords, wordsKey(product.name, product.variant), product);
  // Listed products some photo's row already is, by number and name: no other row was renumbered to them.
  const taken = new Set<ListedProduct>();
  for (const { row } of photos) {
    if (!row?.saved || !row.code) continue;
    for (const product of byCode.get(compactCode(row.code)) ?? []) if (wordsKey(product.name, product.variant) === wordsKey(row.name, row.variant)) taken.add(product);
  }
  const colorless = listedWithoutColor(products), rowsOfName = new Map<string, Set<string | null>>();
  for (const { row, rowId } of photos) {
    if (row?.saved) rowsOfName.set(wordsKey(row.name, null), (rowsOfName.get(wordsKey(row.name, null)) ?? new Set()).add(rowId));
  }
  const matches = new Map<string, PhotoMatch>();
  for (const photo of photos) {
    // The file's own name first: a title may have been edited.
    const names = [...new Set([photo.fileName, photo.title].filter((name): name is string => Boolean(name)))];
    const name = wordsKey(photo.row?.name ?? '', null);
    const match = weighed(matchOwnRow(photo.row, byCode, byWords, taken, rowsOfName.get(name)?.size === 1 ? colorless.get(name) : undefined), matchOne(names, byFile, byCode, byName, byWord));
    if (match) matches.set(photo.id, { photoId: photo.id, ...match });
  }
  const rows = new Map<string, Set<string>>();
  for (const photo of photos) {
    const match = matches.get(photo.id);
    if (photo.rowId === null || !match?.sure) continue;
    rows.set(photo.rowId, (rows.get(photo.rowId) ?? new Set()).add(match.options[0]!.key));
  }
  for (const photo of photos) {
    const own = photo.rowId === null ? undefined : rows.get(photo.rowId);
    if (matches.has(photo.id) || own?.size !== 1) continue;
    matches.set(photo.id, { photoId: photo.id, options: [{ key: [...own][0]!, reason: 'group' }], sure: false });
  }
  return photos.flatMap(photo => matches.get(photo.id) ?? []);
}

/** The saved product a listed one is, by code, or by name and color when neither side has a code to compare. */
function savedMatch(saved: readonly LibraryProductDetails[], product: ListedProduct, colorless: ReadonlyMap<string, ListedProduct>): LibraryProductDetails | undefined {
  const code = compactCode(product.code ?? '');
  const numbered = code ? saved.find(row => compactCode(row.code ?? '') === code) : undefined;
  if (numbered) return numbered;
  const name = wordsKey(product.name, null), own = wordsKey(product.name, product.variant);
  const named = saved.filter(row => wordsKey(row.name, null) === name);
  const free = named.filter(row => !code || !row.code);
  return free.find(row => wordsKey(row.name, row.variant) === own) ?? (named.length === 1 && colorless.get(name) === product ? free[0] : undefined);
}

/**
 * What to save for a list and the person's choices. A product already saved keeps its id; one whose photos are exactly
 * a group on the page, or a saved product whose number the list no longer has, takes over that row; any other gets a
 * new id, so photos nobody chose stay where they are.
 */
export function planPlacements(
  project: LibraryProject, rows: readonly ProductRow[], products: readonly ListedProduct[], chosen: ReadonlyMap<string, string>,
): ProductPlacement[] {
  const here = new Set(project.documents.map((photo: LibraryDocumentRef) => photo.id));
  const photosOf = new Map<string, string[]>();
  for (const [photoId, key] of chosen) if (here.has(photoId)) push(photosOf, key, photoId);
  const savedRows = readProductSheet(project).products;
  const used = new Set<string>();
  const colorless = listedWithoutColor(products);
  const listedCodes = new Set(products.map(product => compactCode(product.code ?? '')));
  return products.map(product => {
    const photoIds = photosOf.get(product.key) ?? [];
    const earlier = savedMatch(savedRows, product, colorless);
    let id = earlier && !used.has(earlier.id) ? earlier.id : null;
    let earlierCode = earlier?.code ?? null;
    if (id === null && photoIds.length > 0) {
      const own = new Set(photoIds);
      const group = rows.find(row => row.photos.length > 0 && (!row.saved || !listedCodes.has(compactCode(row.code ?? ''))) && !used.has(row.id)
        && row.photos.every(photo => own.has(photo.id)));
      if (group) { id = group.saved ? group.id : freeFamilyId(project, group); earlierCode = group.code; }
    }
    if (id === null || (used.has(id))) { id = newProductId(); earlierCode = null; }
    used.add(id);
    // What the list has no column for stays; an empty cell empties. A row taken over for a product of another name keeps nothing.
    const taken = earlier?.id === id ? earlier : savedRows.find(row => row.id === id && wordsKey(row.name, null) === wordsKey(product.name, null));
    const kept = (column: ListDetail) => (product.emptied?.includes(column) ? undefined : taken?.[column]);
    // A list without names calls a product by its code; that never replaces a name the person has saved.
    const name = product.name === product.code ? kept('name') ?? product.name : product.name;
    const { code = kept('code'), variant = kept('variant'), note = kept('note') } = product;
    return { product: { id, name, ...(code ? { code } : {}), ...(variant ? { variant } : {}), ...(note ? { note } : {}) }, photoIds, earlierCode };
  });
}

/** Saved products on the page that the imported list, placed as in `placements`, does not include. */
export function savedProductsNotInList(rows: readonly ProductRow[], placements: readonly ProductPlacement[]): ProductRow[] {
  const placedIds = new Set(placements.map(placement => placement.product.id));
  return rows.filter(row => row.saved && !placedIds.has(row.id));
}

/** A saved detail that importing the list takes away, and the product as it is saved now. */
export interface EmptiedValue { readonly column: ListDetail; readonly product: LibraryProductDetails }

/** By column, then in the list's order. A name counts when the product is called by its code from then on. */
export function valuesEmptiedByList(project: LibraryProject, placements: readonly ProductPlacement[]): EmptiedValue[] {
  const saved = new Map(readProductSheet(project).products.map(product => [product.id, product]));
  return (['name', 'code', 'variant', 'note'] as const).flatMap(column => placements.flatMap(({ product: next }) => {
    const product = saved.get(next.id);
    if (!product?.[column]) return [];
    const isEmptied = column === 'name' ? next.name === next.code && next.name !== product.name : next[column] === undefined;
    return isEmptied ? [{ column, product }] : [];
  }));
}
