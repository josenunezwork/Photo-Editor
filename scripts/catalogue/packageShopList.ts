/** The product list a shop imports, for the pictures of a package: the app's own Shop List, made on the command line. */
import { lstat, realpath } from 'node:fs/promises';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { pictureAddressStart, readShopTable, shopListFromTable, type ShopListPhoto, type ShopTableProblem } from '@/lib/library/deliverables/shopList';
import { decodeListBytes } from '@/lib/library/products-lazy/productListTable';
import { missing, refuseHeldOutPath } from './batchJournal';
import { readRegularMethodFile, writeVerifiedMethodArchive } from './methodFileIO';
import { inside, message } from './storage';

const MAX_LIST_BYTES = 32 * 1024 ** 2;
const PROBLEMS: Readonly<Record<ShopTableProblem, string>> = {
  empty: 'there are no products in that file.',
  broken: 'a quote mark in that file never closes, so its columns cannot be told apart. Export it from the shop again.',
  'no-handle': 'that file has no Handle column. Use the product export from Shopify.',
};

export interface PackageShopListOptions {
  /** The new list to write. An existing file is refused. */
  readonly file: string;
  /** The product list exported from the shop; only read. */
  readonly products: string;
  /** Web address of one uploaded picture or of its folder. Without it the list names each file in its own column. */
  readonly pictureAddress?: string;
  readonly titleAsAltText?: boolean;
}

export interface PackagedPicture {
  readonly source: string;
  /** Path inside the package. */
  readonly name: string;
  readonly sku?: string;
}

export interface PackageShopList {
  readonly file: string;
  readonly products: number;
  readonly replaced: number;
  readonly added: number;
  /** Photos in the package that no product in the list fits. */
  readonly unplaced: readonly string[];
  /** The address names a file that is not in the package, so the shop may have changed the names. */
  readonly otherName?: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** Works the whole list out and refuses what is wrong with it, before the package is written. `save` then writes it. */
export async function planPackageShopList(
  options: PackageShopListOptions, pictures: readonly PackagedPicture[], separateFrom: readonly string[],
): Promise<{ readonly save: () => Promise<PackageShopList> }> {
  const requested = refuseHeldOutPath(resolve(options.file));
  if (!requested.toLowerCase().endsWith('.csv')) throw new Error('--shop-list must end in .csv.');
  const parent = await realpath(dirname(requested)).catch(error => {
    if (missing(error)) throw new Error(`The folder for --shop-list does not exist: ${dirname(requested)}`);
    throw error;
  });
  const file = refuseHeldOutPath(join(parent, basename(requested)));
  if (separateFrom.some(other => inside(other, file))) throw new Error('--shop-list must be outside the release, its input photos, and the package.');
  if (await lstat(file).catch(error => { if (missing(error)) return null; throw error; })) {
    throw new Error('Choose a new --shop-list path. Existing files are never overwritten.');
  }
  const address = options.pictureAddress === undefined ? null : pictureAddressStart(options.pictureAddress);
  if (options.pictureAddress !== undefined && !address) throw new Error('--picture-address needs the whole web address, starting with https://.');
  const bytes = await readRegularMethodFile(refuseHeldOutPath(resolve(options.products)), MAX_LIST_BYTES)
    .catch(error => { throw new Error('--products could not be read: ' + message(error), { cause: error }); });
  const table = readShopTable(decodeListBytes(bytes));
  if (typeof table === 'string') throw new Error('--products: ' + PROBLEMS[table]);

  const listOptions = { addressStart: address?.start ?? null, titleAsAltText: options.titleAsAltText === true };
  const photos = pictures.map((picture): ShopListPhoto => ({ title: posix.basename(picture.source), file: posix.basename(picture.name) }));
  const placed = (tried: readonly ShopListPhoto[]) => {
    const out = new Set(shopListFromTable(table, tried, listOptions).unplaced.map(entry => entry.photo));
    return tried.map(photo => !out.has(photo));
  };
  // A name from --sku-map is a handle or a code, or one with a number after it (MUG-001-2), and decides the product
  // before the photo's own name does. The own name stays where it means something to the list, because it also finds the
  // picture to replace; elsewhere the number in the given name sets the order, and a name without one comes first.
  const byWholeName = placed(photos.map((photo, index) => ({ title: '', file: photo.file, handle: pictures[index]!.sku, sku: pictures[index]!.sku })));
  const byOwnName = placed(photos);
  const named = photos.map((photo, index): ShopListPhoto => {
    const sku = pictures[index]!.sku;
    if (!sku) return photo;
    const code = byWholeName[index] ? sku : /^(.*[^_-])[_-]+\d{1,3}$/u.exec(sku)?.[1] ?? sku;
    return { title: byOwnName[index] ? photo.title : code === sku ? sku + '-0' : sku, file: photo.file, handle: code, sku: code };
  });
  const made = shopListFromTable(table, named, listOptions);
  const unplaced = new Set(made.unplaced.map(entry => entry.photo));
  if (made.replaced + made.added === 0) {
    throw new Error('No picture can go into the shop list: no product in --products fits any of these photos. Name them by handle or product code, or pass --sku-map.');
  }
  // A shop keeps uploaded files in one folder, so two pictures of one name would show the same picture on both products.
  const byName = new Map<string, string[]>();
  named.forEach((photo, index) => {
    if (unplaced.has(photo)) return;
    const key = photo.file.normalize('NFC').toLowerCase();
    byName.set(key, [...byName.get(key) ?? [], pictures[index]!.name]);
  });
  const shared = [...byName.values()].filter(names => names.length > 1);
  if (shared.length) {
    throw new Error('Pictures in different folders have the same file name, and a shop keeps only one of each. Pass --sku-map to give them their own names.\n'
      + shared.map(names => names.map(name => JSON.stringify(name)).join(', ')).join('\n'));
  }
  const otherName = address?.file && !photos.some(photo => photo.file.normalize('NFC') === address.file!.normalize('NFC')) ? address.file : null;
  return { save: async () => {
    const written = await writeVerifiedMethodArchive(file, new Blob([made.csv]))
      .catch(error => { throw new Error('The package is saved, but the shop list is not: ' + message(error), { cause: error }); });
    return { file: written.file, products: made.products, replaced: made.replaced, added: made.added,
      unplaced: named.flatMap((photo, index) => (unplaced.has(photo) ? [pictures[index]!.source] : [])),
      ...(otherName ? { otherName } : {}), bytes: written.bytes, sha256: written.sha256 };
  } };
}
