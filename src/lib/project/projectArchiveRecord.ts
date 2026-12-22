/**
 * The rest of a stored project or photo record: fields the archive has no named place for, copied as they are so that
 * a field added by another build is not lost on restore. Every field a build knows must be given a rule here, or the
 * typecheck fails; a stored field with no rule travels, unless its name or its value says it belongs to this device.
 */
import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

/** `own`: written by name elsewhere in the archive. `never`: stays on this device. `raw`: copied without being read. */
type FieldRule = 'own' | 'never' | 'raw';
export type ProjectArchiveRecord = Readonly<Record<string, unknown>>;

const PROJECT_FIELDS: Readonly<Record<keyof LibraryProject | 'productSheet', FieldRule>> = {
  id: 'own', name: 'own', createdAt: 'own', updatedAt: 'own', documents: 'own', notes: 'own', colorTag: 'own', brief: 'own', decisions: 'own',
  editingSession: 'never', archivedAt: 'never', deletedAt: 'never', lastOpenedAt: 'never', openCount: 'never', sync: 'never', folderSource: 'never',
  productSheet: 'raw',
};

const DOCUMENT_FIELDS: Readonly<Record<keyof LibraryDocumentRef | 'shot', FieldRule>> = {
  id: 'own', title: 'own', width: 'own', height: 'own', layerCount: 'own', thumbnail: 'own', source: 'own', addedAt: 'own', rating: 'own', flag: 'own',
  product: 'own', productFamily: 'own', revisionAtAdd: 'own', storageBytes: 'own',
  originalHandle: 'never', originalFolder: 'never', lastOpenedAt: 'never', openCount: 'never', versions: 'never', capture: 'never',
  photoMeasurements: 'never', replacedSource: 'never', sourceByteHash: 'never', importedSnapshot: 'never',
  shot: 'raw',
};

/** A field no rule names is kept home when its name suggests an account, a key, money, consent or a link to this device. */
const DEVICE_FIELD = /account|consent|credential|secret|token|password|api.?key|spend|cost|payment|receipt|handle|grant|folder|path|sync|revision|hash|history|versions|conversation|lastOpened|openCount|__/iu;
const LIMITS = { project: 2_000_000, document: 64_000 };
const MAX_DEPTH = 32;

export function archiveRecordOf(kind: 'project' | 'document', stored: object): { record?: ProjectArchiveRecord; leftOut: number } {
  const rules: Readonly<Record<string, FieldRule>> = kind === 'project' ? PROJECT_FIELDS : DOCUMENT_FIELDS;
  const kept: [string, unknown][] = [];
  let leftOut = 0;
  let room = LIMITS[kind];
  for (const [key, value] of Object.entries(stored)) {
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
    if (rule === 'own' || rule === 'never' || value === undefined) continue;
    const size = (rule === 'raw' || !DEVICE_FIELD.test(key)) && isPlainJson(value, MAX_DEPTH) ? key.length + JSON.stringify(value).length : Infinity;
    if (size > room) { leftOut += 1; continue; }
    room -= size;
    kept.push([key, value]);
  }
  return { ...(kept.length > 0 ? { record: Object.fromEntries(kept) } : {}), leftOut };
}

/** The same rules on the way in, so a file cannot set a field the archive would never have written. */
export function parseArchiveRecord(kind: 'project' | 'document', value: unknown): { record?: ProjectArchiveRecord; leftOut: number } {
  if (value === undefined) return { leftOut: 0 };
  if (!isRecord(value)) return { leftOut: 1 };
  const { record } = archiveRecordOf(kind, value);
  return { ...(record ? { record } : {}), leftOut: Object.keys(value).length - Object.keys(record ?? {}).length };
}

/**
 * Points a copied record at the restored photos, which have new ids: a text or key that is exactly a photo's old id, or
 * a product group named after one, becomes the new one. Nothing else is touched.
 */
export function remapArchiveRecord(record: ProjectArchiveRecord, newIds: ReadonlyMap<string, string>): ProjectArchiveRecord {
  const move = (value: unknown): unknown => {
    if (typeof value === 'string') return remapPhotoId(value, newIds);
    if (Array.isArray(value)) return value.map(move);
    if (!isRecord(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [remapPhotoId(key, newIds), move(item)]));
  };
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, move(value)]));
}

/**
 * A product group made by hand, or found by outline, is named after one of its photos. Group ids made from file names
 * name no photo and stay as they are.
 */
export function remapPhotoId(text: string, newIds: ReadonlyMap<string, string>): string {
  const whole = newIds.get(text);
  if (whole !== undefined) return whole;
  const match = /^(manual|shape):(.+)$/su.exec(text);
  if (!match) return text;
  const [, kind, named] = match as unknown as [string, string, string];
  // A second group from the same photo ends in ":2", and its room scenes in ":scenes".
  const suffixAt = named.lastIndexOf(':');
  for (const oldId of suffixAt > 0 ? [named, named.slice(0, suffixAt)] : [named]) {
    const newId = newIds.get(oldId);
    if (newId !== undefined) return `${kind}:${newId}${named.slice(oldId.length)}`;
  }
  return text;
}

/** File handles, dates, buffers and the like are not plain JSON, so they never travel. */
function isPlainJson(value: unknown, depth: number): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || depth === 0) return false;
  if (Array.isArray(value)) return value.every(item => isPlainJson(item, depth - 1));
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Object.entries(value).every(([key, item]) => key !== '__proto__' && (item === undefined || isPlainJson(item, depth - 1)));
}
