import { join } from 'node:path';
import { digestGeneralImageMethodDefinition, parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { isRecord } from '@/lib/guards';
import { batchRead, missing } from '../batchJournal';

export const SHOWN_PRODUCTS = 'shown-products.json', SHOWN_FOLDER = 'shown-products';
const SCHEMA = 'shown-products-v1';

export interface ShownPicture {
  readonly sourceSha256: string;
  readonly methodDigest: string;
  readonly files: readonly { readonly path: string; readonly sha256: string }[];
  readonly by: string;
  readonly at: string;
}
export interface ShownPhotoRecord {
  readonly kept: readonly ShownPicture[];
  readonly left?: { readonly why: string; readonly by: string; readonly at: string };
}
export type ShownProducts = Readonly<Record<string, ShownPhotoRecord>>;

export async function readShownProducts(root: string): Promise<ShownProducts> {
  const bytes = await batchRead(join(root, SHOWN_PRODUCTS)).catch(error => { if (missing(error)) return null; throw error; });
  if (!bytes) return {};
  let value: unknown;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { /* Refused below. */ }
  const isPicture = (item: unknown) => isRecord(item) && typeof item.sourceSha256 === 'string' && typeof item.methodDigest === 'string' && Array.isArray(item.files)
    && item.files.every(file => isRecord(file) && typeof file.path === 'string' && file.path.startsWith(SHOWN_FOLDER + '/') && typeof file.sha256 === 'string');
  if (!isRecord(value) || value.schema !== SCHEMA || !isRecord(value.photos)
    || !Object.values(value.photos).every(photo => isRecord(photo) && Array.isArray(photo.kept) && photo.kept.every(isPicture))) throw new Error(`${join(root, SHOWN_PRODUCTS)} cannot be read. It was not changed.`);
  return value.photos as ShownProducts;
}
export const shownProductsRecord = (photos: ShownProducts) => ({ schema: SCHEMA, photos });

export function shownFiles(photos: ShownProducts, row: { readonly source: string; readonly sourceSha256: string | null }, methodDigest: unknown): ShownPicture['files'] | undefined {
  const last = photos[row.source]?.kept.at(-1);
  return last && last.sourceSha256 === row.sourceSha256 && last.methodDigest === methodDigest ? last.files : undefined;
}

export async function readReleaseLookDigest(folder: string): Promise<string | undefined> {
  const raw = await batchRead(join(folder, 'remove-logo.look.json')).then(bytes => JSON.parse(bytes.toString('utf8')) as unknown, () => null);
  const parsed = parseStoredGeneralImageMethodDefinition(raw);
  return parsed ? digestGeneralImageMethodDefinition(parsed) : undefined;
}

export async function readReleaseShown(folder: string): Promise<Readonly<{ photos: ShownProducts; methodDigest: string | undefined }>> {
  const photos = await readShownProducts(folder);
  return { photos, methodDigest: Object.keys(photos).length ? await readReleaseLookDigest(folder) : undefined };
}
