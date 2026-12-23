import { isRecord } from '@/lib/guards';
import { fnv1a64 } from '@/lib/automation/core/fnv1a64';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

/**
 * What Ask kept on each saved photo, so a later visit can build on it: the kept operations' names and
 * numbers, the words that asked for them, and the ids and fingerprints of the adjustment nodes the
 * Keep wrote, so a later visit can tell whether the photo still carries them. No pixels, masks or regions. It sits under its own key beside the photo conversations; a build that
 * does not know the key never reads it, and a record of any other version reads as nothing remembered.
 */
export const ASK_PHOTO_EDIT_MEMORY_KEY = 'gimpshop:ask-photo-edit-memory:v1';
export const ASK_PHOTO_EDIT_MEMORY_VERSION = 1;
export const ASK_PHOTO_EDIT_MEMORY_PHOTO_LIMIT = 400;
export const ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT = 4;
/** UTF-16 bytes of the whole serialized record; the oldest photos give way first. */
export const ASK_PHOTO_EDIT_MEMORY_STORAGE_BYTES = 256 * 1024;
const OPERATION_LIMIT = 8;
const FIELD_LIMIT = 12;
const WORDING_LIMIT = 8;
const EFFECT_LIMIT = 24;
const BAKE_SCOPE_LIMIT = 45;
const EARLIER_SETTINGS_LIMIT = 4000;

/** One kept operation: its kind and its numeric fields, exactly as the draft graph held them. */
export type StoredAskKeptOperation = Readonly<{ kind: string; values: Readonly<Record<string, number>> }>;
/**
 * An adjustment node the Keep wrote: its document id, its type, and a fingerprint of its type and settings. `earlier` is
 * there when the Keep changed a node an earlier visit had left: the settings to go back to, and their fingerprint.
 */
export type StoredAskKeptEffect = Readonly<{ id: string; type: string; print: string; earlier?: Readonly<{ params: AdjustmentNode['params']; print: string }> }>;
export interface StoredAskKeep {
  /** One Ask visit to the photo. A second Keep in the same visit replaces that visit's entry, since it carries the first. */
  readonly visit: string;
  readonly operations: readonly StoredAskKeptOperation[];
  readonly wordings: readonly string[];
  readonly effects: readonly StoredAskKeptEffect[];
  /** The live documents or exact saved snapshots whose pixels carry this Keep. */
  readonly bakedIn?: readonly string[];
  /** Ask took this Keep off again on a later visit. It counts only while the photo does not carry the Keep. */
  readonly takenOff?: true;
}
interface PhotoMemory { key: string; keeps: readonly StoredAskKeep[] }

const shortText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function isKeptOperation(value: unknown): value is StoredAskKeptOperation {
  if (!isRecord(value) || !shortText(value.kind, 40) || !isRecord(value.values)) return false;
  const entries = Object.entries(value.values);
  return entries.length <= FIELD_LIMIT && entries.every(([field, amount]) => field.length <= 40 && typeof amount === 'number' && Number.isSafeInteger(amount));
}
const isKeptEffect = (value: unknown): value is StoredAskKeptEffect => isRecord(value) && shortText(value.id, 160) && shortText(value.type, 40) && shortText(value.print, 80)
  && (value.earlier === undefined || isRecord(value.earlier) && shortText(value.earlier.print, 80) && isRecord(value.earlier.params)
    && JSON.stringify(value.earlier.params).length <= EARLIER_SETTINGS_LIMIT);
function isKeep(value: unknown): value is StoredAskKeep {
  return isRecord(value) && shortText(value.visit, 80) && (value.takenOff === undefined || value.takenOff === true)
    && (value.bakedIn === undefined || Array.isArray(value.bakedIn) && value.bakedIn.length <= BAKE_SCOPE_LIMIT
      && value.bakedIn.every(scope => shortText(scope, 240)))
    && Array.isArray(value.effects) && value.effects.length > 0 && value.effects.length <= EFFECT_LIMIT && value.effects.every(isKeptEffect)
    && Array.isArray(value.operations) && value.operations.length <= OPERATION_LIMIT && value.operations.every(isKeptOperation)
    && Array.isArray(value.wordings) && value.wordings.length <= WORDING_LIMIT && value.wordings.every(wording => shortText(wording, 2000));
}
/** Only fields this version names survive a read, so nothing unexpected is carried forward on the next write. */
function copyKeep(keep: StoredAskKeep): StoredAskKeep {
  return {
    visit: keep.visit, wordings: [...keep.wordings],
    effects: keep.effects.map(effect => ({ id: effect.id, type: effect.type, print: effect.print,
      ...(effect.earlier ? { earlier: { params: structuredClone(effect.earlier.params), print: effect.earlier.print } } : {}) })),
    operations: keep.operations.map(operation => ({ kind: operation.kind, values: { ...operation.values } })),
    ...(keep.bakedIn?.length ? { bakedIn: [...keep.bakedIn] } : {}),
    ...(keep.takenOff ? { takenOff: true as const } : {}),
  };
}

export function askAdjustmentPrint(node: AdjustmentNode): string {
  const params = Object.keys(node.params).sort().map(name => [name, node.params[name]]);
  // The same look may be there twice, once over the whole photo and once inside a selection.
  return fnv1a64(JSON.stringify([node.type, node.enabled, node.opacity ?? 1, params, ...(node.area ? [node.area.id] : [])]));
}

/** Null when another version owns the record: this build neither reads nor overwrites it. */
function readAll(): PhotoMemory[] | null {
  const encoded = localStorage.getItem(ASK_PHOTO_EDIT_MEMORY_KEY);
  if (!encoded || encoded.length * 2 > ASK_PHOTO_EDIT_MEMORY_STORAGE_BYTES) return [];
  let raw: unknown;
  try { raw = JSON.parse(encoded); } catch { return []; }
  if (isRecord(raw) && raw.version !== ASK_PHOTO_EDIT_MEMORY_VERSION) return null;
  if (!isRecord(raw) || !Array.isArray(raw.photos)) return [];
  return raw.photos.flatMap((entry): PhotoMemory[] => {
    if (!isRecord(entry) || !shortText(entry.key, 1000) || !Array.isArray(entry.keeps) || entry.keeps.length > ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT
      || !entry.keeps.every(isKeep)) return [];
    return [{ key: entry.key, keeps: entry.keeps.map(copyKeep) }];
  });
}
const serialize = (photos: readonly PhotoMemory[]) => JSON.stringify({ version: ASK_PHOTO_EDIT_MEMORY_VERSION, photos });
const isQuotaError = (error: unknown) => isRecord(error) && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED');
/** Writes within the byte budget, dropping the oldest photos first, and again whenever the browser reports it is full. */
function writeAll(photos: readonly PhotoMemory[]): void {
  const kept = [...photos];
  while (kept.length && serialize(kept).length * 2 > ASK_PHOTO_EDIT_MEMORY_STORAGE_BYTES) kept.shift();
  for (;;) {
    if (kept.length === 0) { localStorage.removeItem(ASK_PHOTO_EDIT_MEMORY_KEY); return; }
    try { localStorage.setItem(ASK_PHOTO_EDIT_MEMORY_KEY, serialize(kept)); return; }
    catch (error) { if (!isQuotaError(error)) throw error; kept.shift(); }
  }
}

/** The photo's kept edits, oldest first. Empty when nothing is remembered or the record cannot be read. */
export function readAskPhotoEditMemory(key: string): readonly StoredAskKeep[] {
  try { return readAll()?.find(entry => entry.key === key)?.keeps ?? []; }
  catch { return []; }
}

/** Records a Keep. False when storage refused it; a Keep never depends on this succeeding. */
export function recordAskPhotoKeep(key: string, keep: StoredAskKeep): boolean {
  if (!isKeep(keep)) return false;
  try {
    const photos = readAll();
    if (!photos) return false;
    const current = photos.find(entry => entry.key === key);
    const keeps = [...(current?.keeps ?? []).filter(entry => entry.visit !== keep.visit), copyKeep(keep)].slice(-ASK_PHOTO_EDIT_MEMORY_KEEP_LIMIT);
    const next = [...photos.filter(entry => entry !== current), { key, keeps }].slice(-ASK_PHOTO_EDIT_MEMORY_PHOTO_LIMIT);
    writeAll(next);
    return true;
  } catch { return false; }
}

function updateAskPhotoKeeps(key: string, update: (keep: StoredAskKeep) => StoredAskKeep): readonly string[] {
  try {
    const photos = readAll();
    const photo = photos?.find(entry => entry.key === key);
    if (!photos || !photo) return [];
    const keeps = photo.keeps.map(update);
    const changed = keeps.filter((keep, index) => keep !== photo.keeps[index]).map(keep => keep.visit);
    if (changed.length) {
      writeAll([...photos.filter(entry => entry !== photo), { key, keeps }]);
    }
    return changed;
  } catch { /* History owns the edit even when photo memory storage is unavailable. */ }
  return [];
}

export const askLiveBakeScope = (documentId: string): string => `live:${documentId}`;
export const askSavedBakeScope = (tileDocumentId: string): string => `snapshot:${tileDocumentId}`;

function addBakeScope(keep: StoredAskKeep, scope: string): StoredAskKeep {
  if (keep.bakedIn?.includes(scope)) return keep;
  return { ...keep, bakedIn: [...(keep.bakedIn ?? []), scope].slice(-BAKE_SCOPE_LIMIT) };
}

export function markAskPhotoKeepsBaked(key: string, scope: string, rasterizedAdjustments: readonly AdjustmentNode[]): readonly string[] {
  const ids = new Set(rasterizedAdjustments.map(node => node.id));
  const prints = new Set(rasterizedAdjustments.map(askAdjustmentPrint));
  return updateAskPhotoKeeps(key, keep => keep.effects.some(effect => ids.has(effect.id) || prints.has(effect.print))
    ? addBakeScope(keep, scope) : keep);
}

export function unmarkAskPhotoKeepsBaked(key: string, scope: string, visits: readonly string[]): void {
  updateAskPhotoKeeps(key, keep => visits.includes(keep.visit) && keep.bakedIn?.includes(scope)
    ? { ...keep, bakedIn: keep.bakedIn.filter(entry => entry !== scope) } : keep);
}

/** Remembers that Ask took the Keep of `visit` off the photo, so the next "undo" goes on to the one before it. */
export function markAskPhotoKeepTakenOff(key: string, visit: string): void {
  updateAskPhotoKeeps(key, keep => keep.visit === visit ? { ...keep, takenOff: true } : keep);
}

export function rememberAskPhotoBakedSnapshot(key: string, visits: readonly string[], tileDocumentId: string): void {
  if (visits.length) updateAskPhotoKeeps(key, keep => visits.includes(keep.visit)
    ? addBakeScope(keep, askSavedBakeScope(tileDocumentId)) : keep);
}

export function clearAskPhotoEditMemory(key: string): boolean {
  try {
    const photos = readAll();
    if (!photos) return false;
    if (photos.some(entry => entry.key === key)) writeAll(photos.filter(entry => entry.key !== key));
    return true;
  } catch { return false; }
}
