/**
 * The product list that goes with an export: a CSV in the shape Shopify's product import reads, with this export's
 * pictures in its picture columns. Two ways to make it:
 *
 * - From the shop's own list. Every row and cell goes out as it came in; only picture cells change. A picture already
 *   in the list is replaced in its place, and any other joins its product after them. An old picture this export has no
 *   file for (a held photo) keeps its row, so the shop does not lose it.
 * - Without one: handle, title and pictures, for photos matched to a product list earlier. No other column is written,
 *   because an import empties a field whose column is there but blank.
 *
 * Nothing is made up: a photo without a product is named, not given a handle, since a guessed one adds a second product.
 */
export interface ShopListPhoto {
  /** The photo's own name in the project: names it to the person, and finds its old picture in the list. */
  readonly title: string;
  /** The exported file's name, without a folder. */
  readonly file: string;
  readonly sku?: string;
  readonly handle?: string;
  readonly productTitle?: string;
  readonly imagePosition?: number;
}

export interface ShopTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export type ShopTableProblem = 'empty' | 'broken' | 'no-handle';

export interface ShopListOptions {
  /** What every picture's web address starts with, ending in a slash; null leaves the addresses for the person to fill in. */
  readonly addressStart: string | null;
  /** Write the product's title where a picture has no description. */
  readonly titleAsAltText: boolean;
}

export interface ShopList {
  readonly csv: string;
  readonly products: number;
  readonly replaced: number;
  readonly added: number;
  readonly unplaced: readonly { readonly photo: ShopListPhoto; readonly why: 'no-product' | 'not-in-list' }[];
}

/** Both of Shopify's own spellings: the long-standing one and the newer template's. */
const HEADINGS = {
  handle: ['handle', 'url handle'],
  title: ['title'],
  sku: ['variant sku', 'sku'],
  image: ['image src', 'product image url'],
  position: ['image position'],
  alt: ['image alt text'],
  variantImage: ['variant image', 'variant image url'],
} as const;
type Columns = Record<keyof typeof HEADINGS, number>;

/** For the person who fills the addresses in: which file belongs in the row. An import has no field of this name. */
const FILE_COLUMN = 'Image File';
const VARIANT_FILE_COLUMN = 'Variant Image File';

/** Cells exactly as written, spaces and line breaks too; null when a quote never closes, because the rest is then a guess. */
function readCells(text: string, delimiter: string): string[][] | null {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, started = false;
  const endCell = () => { row.push(cell); cell = ''; started = false; };
  const endRow = () => { endCell(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') { cell += '"'; at += 1; }
      else quoted = false;
    } else if (char === '"' && !started) { quoted = true; started = true; }
    else if (char === delimiter) endCell();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at += 1;
      endRow();
    } else { cell += char; started = true; }
  }
  if (quoted) return null;
  if (cell !== '' || started || row.length > 0) endRow();
  return rows;
}

const headingWords = (cell: string) => cell.toLowerCase().replace(/[^a-z0-9]+/gu, ' ').trim();

function columnsOf(header: readonly string[]): Columns {
  const words = header.map(headingWords);
  const find = (names: readonly string[]) => names.map(name => words.indexOf(name)).find(at => at >= 0) ?? -1;
  return Object.fromEntries(Object.entries(HEADINGS).map(([key, names]) => [key, find(names)])) as Columns;
}

export function readShopTable(raw: string): ShopTable | ShopTableProblem {
  const text = raw.replace(/^\ufeff/u, '');
  let broken = false;
  for (const delimiter of [',', ';', '\t']) {
    const cells = readCells(text, delimiter);
    if (cells === null) { broken = true; continue; }
    if (cells.length < 2) continue;
    if (columnsOf(cells[0]!).handle >= 0) return { header: cells[0]!, rows: cells.slice(1) };
  }
  return broken ? 'broken' : text.trim() === '' || !/[\r\n]\s*\S/u.test(text) ? 'empty' : 'no-handle';
}

/**
 * No mark before a cell that starts like a formula, unlike the app's other lists: a shop reads this one, and the mark
 * would become part of the product's text.
 */
const csvCell = (value: string) => /[",\r\n]|^\s|\s$/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
const csvOf = (rows: readonly (readonly string[])[]) => rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';

const same = (text: string | undefined) => text?.normalize('NFC').trim().toLowerCase() ?? '';
const withoutQuery = (address: string) => address.trim().split(/[?#]/u)[0]!;

/** The file's name in an address or path, without its ending, as two names are compared. */
function pictureName(value: string): string {
  let name = withoutQuery(value).split(/[/\\]/u).pop() ?? '';
  try { name = decodeURIComponent(name); } catch { /* Not an encoded address: use it as written. */ }
  return same(name.replace(/\.(?:jpe?g|png|webp|gif|tiff?|avif|heic|psd)$/iu, ''));
}

/**
 * The part every picture's address shares, from the address of one uploaded picture or of its folder; null when the
 * text is no web address. `file` is the picture it named, so the caller can see whether the shop kept the name.
 */
export function pictureAddressStart(text: string): { readonly start: string; readonly file: string | null } | null {
  const address = withoutQuery(text);
  if (!/^https?:\/\/[^/\s]+\/\S*$/iu.test(address)) return null;
  const cut = address.lastIndexOf('/') + 1;
  let file = address.slice(cut);
  try { file = decodeURIComponent(file); } catch { /* As written. */ }
  return { start: address.slice(0, cut), file: file || null };
}

/** `mug-3` as the third photo of `mug`: how photos are named after a product's handle or code. */
function numberedName(title: string): { readonly of: string; readonly number: number } | null {
  const found = /^(.*[^\s._-])[\s._-]+(\d{1,3})$/u.exec(pictureName(title));
  return found ? { of: found[1]!, number: Number(found[2]) } : null;
}

/** In the order a shop shows them: by the position the list gave, then by the number in the name, then as the project has them. */
function inOrder(photos: readonly ShopListPhoto[]): ShopListPhoto[] {
  const place = (photo: ShopListPhoto) => photo.imagePosition ?? numberedName(photo.title)?.number ?? Number.MAX_SAFE_INTEGER;
  return [...photos].sort((a, b) => place(a) - place(b));
}

export function shopListFromPhotos(photos: readonly ShopListPhoto[], options: ShopListOptions): ShopList {
  // The handles that matched photos carry, so `mug-3` joins `mug` here as it does with the shop's own list.
  const handles = new Set(photos.map(photo => same(photo.handle)).filter(Boolean));
  const groups = new Map<string, ShopListPhoto[]>();
  const unplaced: ShopList['unplaced'][number][] = [];
  for (const photo of photos) {
    const of = numberedName(photo.title)?.of ?? '';
    const key = same(photo.handle) || (handles.has(of) ? of : '');
    if (key === '') unplaced.push({ photo, why: 'no-product' });
    else groups.set(key, [...groups.get(key) ?? [], photo]);
  }
  const { addressStart, titleAsAltText } = options;
  const header = ['Handle', 'Title', 'Image Src', 'Image Position', ...(titleAsAltText ? ['Image Alt Text'] : []), ...(addressStart === null ? [FILE_COLUMN] : [])];
  const rows = [...groups.values()].flatMap(group => {
    const title = group.find(photo => photo.productTitle)?.productTitle ?? '';
    const handle = group.find(photo => photo.handle)!.handle!;
    return inOrder(group).map((photo, index) => [
      handle, index === 0 ? title : '', addressStart === null ? '' : addressStart + encodeURIComponent(photo.file), (index + 1).toString(),
      ...(titleAsAltText ? [title] : []), ...(addressStart === null ? [photo.file] : []),
    ]);
  });
  return { csv: csvOf([header, ...rows]), products: groups.size, replaced: 0, added: rows.length, unplaced };
}

interface Product { readonly handle: string; readonly rows: string[][]; readonly skus: Set<string>; readonly photos: ShopListPhoto[] }

export function shopListFromTable(table: ShopTable, photos: readonly ShopListPhoto[], options: ShopListOptions): ShopList {
  const { addressStart, titleAsAltText } = options;
  const header = [...table.header];
  const at = columnsOf(header);
  const column = (known: number, name: string) => (known >= 0 ? known : header.push(name) - 1);
  const image = column(at.image, 'Image Src');
  const position = column(at.position, 'Image Position');
  const alt = titleAsAltText ? column(at.alt, 'Image Alt Text') : at.alt;
  const file = addressStart === null ? header.push(FILE_COLUMN) - 1 : -1;
  const variantFile = addressStart === null && at.variantImage >= 0 ? header.push(VARIANT_FILE_COLUMN) - 1 : -1;
  const cell = (row: readonly string[], index: number) => (index < 0 ? '' : row[index] ?? '');

  // A row without a handle belongs to the product above it. Rows keep their order even when a handle comes back later.
  const byHandle = new Map<string, Product>();
  const owners: (Product | null)[] = [];
  const rows = table.rows.map(cells => [...cells, ...Array<string>(Math.max(0, header.length - cells.length)).fill('')]);
  for (const row of rows) {
    const key = same(cell(row, at.handle));
    let product: Product | null = key === '' ? owners.at(-1) ?? null : byHandle.get(key) ?? null;
    if (key !== '' && !product) {
      product = { handle: cell(row, at.handle), rows: [], skus: new Set(), photos: [] };
      byHandle.set(key, product);
    }
    product?.rows.push(row);
    const sku = same(cell(row, at.sku));
    if (sku !== '') product?.skus.add(sku);
    owners.push(product);
  }

  // A code or a picture name that two products share says nothing about which one a photo belongs to.
  const only = (keysOf: (product: Product) => Iterable<string>) => {
    const found = new Map<string, Product | null>();
    for (const product of byHandle.values()) for (const key of new Set(keysOf(product))) if (key !== '') found.set(key, found.has(key) ? null : product);
    return found;
  };
  const bySku = only(product => product.skus);
  const byPicture = only(product => product.rows.map(row => pictureName(cell(row, image))));
  const unplaced: ShopList['unplaced'][number][] = [];
  for (const photo of photos) {
    const name = pictureName(photo.title), of = numberedName(photo.title)?.of ?? name;
    const product = byHandle.get(same(photo.handle)) ?? bySku.get(same(photo.sku)) ?? byPicture.get(name)
      ?? byHandle.get(name) ?? bySku.get(name) ?? byHandle.get(of) ?? bySku.get(of);
    if (product) product.photos.push(photo);
    else unplaced.push({ photo, why: 'not-in-list' });
  }

  let replaced = 0, added = 0;
  const more = new Map<Product, string[][]>();
  for (const product of byHandle.values()) {
    if (product.photos.length === 0) continue;
    const pictured = product.rows.filter(row => cell(row, image).trim() !== '');
    const title = product.rows.map(row => cell(row, at.title)).find(text => text.trim() !== '') ?? '';
    const placed = new Map<ShopListPhoto, string[]>();
    const taken = new Set<string[]>();
    const place = (photo: ShopListPhoto, row: string[] | undefined) => { if (row) { placed.set(photo, row); taken.add(row); } };
    const waiting = inOrder(product.photos);
    // By its name first; a position alone decides only for a picture that no photo's name claims.
    for (const photo of waiting) place(photo, pictured.find(row => !taken.has(row) && pictureName(cell(row, image)) === pictureName(photo.title)));
    for (const photo of waiting) {
      if (!placed.has(photo) && photo.imagePosition !== undefined) place(photo, pictured.find(row => !taken.has(row) && Number(cell(row, position)) === photo.imagePosition));
    }
    replaced += placed.size;
    let last = Math.max(pictured.length, ...pictured.map(row => Number(cell(row, position)) || 0));
    const free = product.rows.filter(row => cell(row, image).trim() === '');
    const olds = new Map<string, ShopListPhoto>();
    for (const [photo, row] of placed) olds.set(withoutQuery(cell(row, image)), photo);
    for (const photo of waiting) {
      if (placed.has(photo)) continue;
      let row = free.shift();
      if (!row) {
        row = Array<string>(header.length).fill('');
        row[at.handle] = product.handle;
        more.set(product, [...more.get(product) ?? [], row]);
      }
      last += 1;
      row[position] = last.toString();
      placed.set(photo, row);
      added += 1;
    }
    for (const [photo, row] of placed) {
      if (addressStart === null) row[file] = photo.file;
      else row[image] = addressStart + encodeURIComponent(photo.file);
      if (titleAsAltText && cell(row, alt).trim() === '') row[alt] = title;
    }
    if (at.variantImage < 0) continue;
    // A variant shows one of the product's pictures: the new file of the one it had, or the first photo with its own
    // code. Photos that all carry one code were matched to the product, not to a variant, so they fill nothing in.
    const perVariant = product.skus.size > 1 && new Set(product.photos.map(photo => same(photo.sku)).filter(sku => product.skus.has(sku))).size > 1;
    for (const row of product.rows) {
      const old = withoutQuery(cell(row, at.variantImage)), sku = same(cell(row, at.sku));
      const photo = old !== '' ? olds.get(old) : perVariant && sku !== '' ? waiting.find(entry => same(entry.sku) === sku) : undefined;
      if (!photo) continue;
      if (addressStart === null) row[variantFile] = photo.file;
      else row[at.variantImage] = addressStart + encodeURIComponent(photo.file);
    }
  }

  // New rows go right after their product's last one: Shopify reads a product from rows that stand together.
  const lastRow = new Map<Product, number>();
  owners.forEach((product, index) => { if (product) lastRow.set(product, index); });
  const out = rows.flatMap((row, index) => {
    const product = owners[index];
    return product && lastRow.get(product) === index ? [row, ...more.get(product) ?? []] : [row];
  });
  const products = [...byHandle.values()].filter(product => product.photos.length > 0).length;
  return { csv: csvOf([header, ...out]), products, replaced, added, unplaced };
}
