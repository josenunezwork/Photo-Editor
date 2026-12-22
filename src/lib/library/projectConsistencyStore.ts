/**
 * What Check Consistency remembers on this device: one measurement row per photo, and one row per project with the
 * chosen target and what the person said is fine. Numbers and ids only, never pixels, names or paths; nothing here is
 * uploaded. A photo row answers only for the exact photo version it was measured from (`sourceKey`) under the current
 * rule, so a kept edit is measured again and nothing else is. Rows go when their project is deleted for good.
 */
import { isRecord } from '@/lib/guards';
import { createIndexedDbEnvelope, idbRequestResult } from '@/lib/platform/indexedDb';

export const CONSISTENCY_DATABASE = 'gimpshop-project-consistency';
const PHOTOS = 'photos';
const SETTINGS = 'settings';
/** Bump when a measurement means something new: older rows are then measured again. */
export const CONSISTENCY_RULE = 1;
/** About 12 MB of rows. Past this the oldest measurements go; they are only a cache. */
export const MAX_CONSISTENCY_PHOTO_ROWS = 40_000;
export const MAX_LEFT_ALONE_PER_KIND = 5_000;
const MAX_LEFT_ALONE_KINDS = 32;
const FAILED = 'Consistency results are unavailable.';

/** `plain`: one quiet backdrop. `scene`: a room or a busy surround. `cutout`: a transparent surround. */
export type ConsistencyBackdropKind = 'plain' | 'scene' | 'cutout';

/** Colour without brightness, from sRGB values: how warm (+) or cool (-), how green (+) or pink (-). */
export interface ConsistencyTint { readonly warm: number; readonly green: number }

export interface ConsistencyMeasurement {
  readonly width: number;
  readonly height: number;
  readonly kind: ConsistencyBackdropKind;
  /** The backdrop's colour as 0-255 sRGB; null unless `plain`. */
  readonly backdrop: readonly [number, number, number] | null;
  /** Lightest minus darkest part of the plain backdrop, 0 to 1. */
  readonly uneven: number | null;
  /** Mean brightness of the whole photo and its near-brightest tone, 0 to 1. */
  readonly mean: number;
  readonly highlight: number;
  /** The near-darkest tone of what is not backdrop, 0 to 1; with the highlight, the photo's contrast. */
  readonly shadow: number;
  /** Tint of the near-grey pixels: the product's own on a plain backdrop, the whole frame's in a scene. */
  readonly neutral: ConsistencyTint | null;
  /** The product's box: how much of the tighter side it fills, and its centre, as fractions of the frame. */
  readonly framing: { readonly fill: number; readonly x: number; readonly y: number } | null;
  readonly cropped: boolean;
  /** How steep the crispest edges are, 0 to 1; null with too few edges to say. */
  readonly sharpness: number | null;
}

export interface ConsistencyPhotoRow {
  readonly refId: string;
  readonly sourceKey: string;
  readonly measurement: ConsistencyMeasurement;
}

export type ConsistencyTarget =
  | { readonly kind: 'set' }
  | { readonly kind: 'photo'; readonly refId: string }
  | { readonly kind: 'color'; readonly hex: string };

export interface ConsistencySettings {
  readonly target: ConsistencyTarget;
  /** Finding kind to the photos the person said are fine. */
  readonly leftAlone: ReadonlyMap<string, ReadonlySet<string>>;
}

export const DEFAULT_CONSISTENCY_SETTINGS: ConsistencySettings = { target: { kind: 'set' }, leftAlone: new Map() };

export interface ConsistencyProjectKey { readonly id: string; readonly createdAt: number }

const database = createIndexedDbEnvelope({
  databaseName: CONSISTENCY_DATABASE,
  version: 1,
  messages: { unavailable: FAILED, openFailed: FAILED, blocked: FAILED, timeout: FAILED, transactionAborted: FAILED, transactionFailed: FAILED },
  upgrade(db) {
    const photos = db.createObjectStore(PHOTOS, { keyPath: ['projectId', 'projectCreatedAt', 'refId'] });
    photos.createIndex('byMeasuredAt', 'measuredAt');
    db.createObjectStore(SETTINGS, { keyPath: ['projectId', 'projectCreatedAt'] });
  },
});
const request = <T>(value: IDBRequest<T>) => idbRequestResult(value, FAILED);
const rowsOf = ({ id, createdAt }: ConsistencyProjectKey) => IDBKeyRange.bound([id, createdAt], [id, createdAt, []]);

const number = (value: unknown, low: number, high: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function decodeMeasurement(value: unknown): ConsistencyMeasurement | null {
  if (!isRecord(value)) return null;
  const { width, height, kind, backdrop, uneven, mean, highlight, shadow, neutral, framing, cropped, sharpness } = value;
  if (!number(width, 1, 1e6) || !number(height, 1, 1e6) || (kind !== 'plain' && kind !== 'scene' && kind !== 'cutout')
    || !number(mean, 0, 1) || !number(highlight, 0, 1) || !number(shadow, 0, 1) || typeof cropped !== 'boolean'
    || (uneven !== null && !number(uneven, 0, 1)) || (sharpness !== null && !number(sharpness, 0, 1))) return null;
  if (kind === 'plain' ? !(Array.isArray(backdrop) && backdrop.length === 3 && backdrop.every(channel => number(channel, 0, 255))) : backdrop !== null) return null;
  if (neutral !== null && !(isRecord(neutral) && number(neutral.warm, -1, 1) && number(neutral.green, -1, 1))) return null;
  if (framing !== null && !(isRecord(framing) && number(framing.fill, 0, 1) && number(framing.x, 0, 1) && number(framing.y, 0, 1))) return null;
  return {
    width, height, kind, uneven, mean, highlight, shadow, cropped, sharpness,
    backdrop: backdrop as ConsistencyMeasurement['backdrop'],
    neutral: neutral as ConsistencyTint | null,
    framing: framing as ConsistencyMeasurement['framing'],
  };
}

/** Written by a later version of the app: it is never read as ours, nor written over. */
const newer = (row: unknown) => isRecord(row) && typeof row.v === 'number' && row.v > 1;

/** Rows this version can read, by photo id. A row it cannot read is passed over, and measured again. */
export async function readConsistencyRows(project: ConsistencyProjectKey): Promise<ReadonlyMap<string, ConsistencyPhotoRow>> {
  const stored = await database.transact(PHOTOS, 'readonly', tx => request(tx.objectStore(PHOTOS).getAll(rowsOf(project)) as IDBRequest<unknown[]>));
  const rows = new Map<string, ConsistencyPhotoRow>();
  for (const row of stored) {
    if (!isRecord(row) || row.v !== 1 || row.rule !== CONSISTENCY_RULE || !text(row.refId, 256) || !text(row.sourceKey, 4096)) continue;
    const measurement = decodeMeasurement(row.measurement);
    if (measurement) rows.set(row.refId, { refId: row.refId, sourceKey: row.sourceKey, measurement });
  }
  return rows;
}

export async function writeConsistencyRows(project: ConsistencyProjectKey, rows: readonly ConsistencyPhotoRow[], now = Date.now()): Promise<void> {
  if (!rows.length) return;
  await database.transact(PHOTOS, 'readwrite', async tx => {
    const store = tx.objectStore(PHOTOS);
    for (const { refId, sourceKey, measurement } of rows) {
      const kept = await request(store.get([project.id, project.createdAt, refId]) as IDBRequest<unknown>);
      if (newer(kept) || (isRecord(kept) && typeof kept.rule === 'number' && kept.rule > CONSISTENCY_RULE)) continue;
      store.put({ v: 1, projectId: project.id, projectCreatedAt: project.createdAt, refId, sourceKey, rule: CONSISTENCY_RULE, measuredAt: now, measurement });
    }
    let extra = await request(store.count()) - MAX_CONSISTENCY_PHOTO_ROWS;
    if (extra <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const cursor = store.index('byMeasuredAt').openCursor();
      cursor.onerror = () => reject(cursor.error ?? new Error(FAILED));
      cursor.onsuccess = () => {
        if (!cursor.result || extra-- <= 0) { resolve(); return; }
        cursor.result.delete();
        cursor.result.continue();
      };
    });
  });
}

/** Drops the rows of photos that left the project. */
export async function removeConsistencyRows(project: ConsistencyProjectKey, refIds: readonly string[]): Promise<void> {
  if (!refIds.length) return;
  await database.transact(PHOTOS, 'readwrite', async tx => {
    for (const refId of refIds) tx.objectStore(PHOTOS).delete([project.id, project.createdAt, refId]);
  });
}

function decodeTarget(value: unknown): ConsistencyTarget {
  if (isRecord(value)) {
    if (value.kind === 'photo' && text(value.refId, 256)) return { kind: 'photo', refId: value.refId };
    if (value.kind === 'color' && typeof value.hex === 'string' && /^#[0-9a-f]{6}$/u.test(value.hex)) return { kind: 'color', hex: value.hex };
  }
  return { kind: 'set' };
}

/** Rejects when the choices cannot be read, so a caller never writes a fresh start over them. */
export async function readConsistencySettings(project: ConsistencyProjectKey): Promise<ConsistencySettings> {
  const row = await database.transact(SETTINGS, 'readonly', tx => request(tx.objectStore(SETTINGS).get([project.id, project.createdAt]) as IDBRequest<unknown>));
  if (newer(row)) throw new Error(FAILED);
  if (!isRecord(row) || row.v !== 1) return DEFAULT_CONSISTENCY_SETTINGS;
  const leftAlone = new Map<string, ReadonlySet<string>>();
  if (Array.isArray(row.leftAlone)) for (const entry of row.leftAlone.slice(0, MAX_LEFT_ALONE_KINDS)) {
    if (!isRecord(entry) || !text(entry.kind, 40) || !Array.isArray(entry.refIds)) continue;
    leftAlone.set(entry.kind, new Set(entry.refIds.slice(0, MAX_LEFT_ALONE_PER_KIND).filter((id): id is string => text(id, 256))));
  }
  return { target: decodeTarget(row.target), leftAlone };
}

export async function writeConsistencySettings(project: ConsistencyProjectKey, settings: ConsistencySettings, now = Date.now()): Promise<void> {
  const leftAlone = [...settings.leftAlone].filter(([, ids]) => ids.size > 0).slice(0, MAX_LEFT_ALONE_KINDS)
    .map(([kind, ids]) => ({ kind, refIds: [...ids].slice(0, MAX_LEFT_ALONE_PER_KIND) }));
  await database.transact(SETTINGS, 'readwrite', async tx => {
    const store = tx.objectStore(SETTINGS), kept = await request(store.get([project.id, project.createdAt]) as IDBRequest<unknown>);
    if (newer(kept)) throw new Error(FAILED);
    store.put({ ...(isRecord(kept) ? kept : {}), v: 1, projectId: project.id, projectCreatedAt: project.createdAt, target: settings.target, leftAlone, updatedAt: now });
  });
}

/** Everything kept here for one project, when the project is deleted for good. */
export async function deleteProjectConsistency(project: ConsistencyProjectKey): Promise<void> {
  await database.transact([PHOTOS, SETTINGS], 'readwrite', async tx => {
    tx.objectStore(PHOTOS).delete(rowsOf(project));
    tx.objectStore(SETTINGS).delete([project.id, project.createdAt]);
  });
}
