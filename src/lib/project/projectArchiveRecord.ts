/**
 * Fields of a stored project or photo record that the archive copies without a named place for them. Every field a
 * build knows must be given a rule here, or the typecheck fails. A stored field with no rule stays home, both ways:
 * this build cannot know what it says about the person, and a file must not plant a value a later build would trust.
 */
import { isRecord } from '@/lib/guards';
import type { LibraryProject, StoredLibraryDocumentRef } from '@/lib/library/types';

/** `own`: written by name elsewhere in the archive. `never`: stays on this device. `raw`: copied without being read, except for {@link PRIVATE_KEY}. */
type FieldRule = 'own' | 'never' | 'raw';
export type ProjectArchiveRecord = Readonly<Record<string, unknown>>;

const PROJECT_FIELDS: Readonly<Record<keyof LibraryProject | 'productSheet', FieldRule>> = {
  id: 'own', name: 'own', createdAt: 'own', updatedAt: 'own', documents: 'own', notes: 'own', colorTag: 'own', brief: 'own', decisions: 'own',
  editingSession: 'never', archivedAt: 'never', deletedAt: 'never', lastOpenedAt: 'never', openCount: 'never', sync: 'never', folderSource: 'never',
  productSheet: 'raw',
  // Counted in the archive's own list of what it left out.
  unreadablePhotos: 'own',
};

const DOCUMENT_FIELDS: Readonly<Record<keyof StoredLibraryDocumentRef | 'shot', FieldRule>> = {
  id: 'own', title: 'own', width: 'own', height: 'own', layerCount: 'own', thumbnail: 'own', source: 'own', addedAt: 'own', rating: 'own', flag: 'own',
  edited: 'own', product: 'own', productFamily: 'own', revisionAtAdd: 'own', storageBytes: 'own',
  originalHandle: 'never', originalFolder: 'never', linkedFile: 'never', lastOpenedAt: 'never', openCount: 'never', versions: 'never', capture: 'never',
  photoMeasurements: 'never', replacedSource: 'never', sourceByteHash: 'never', importedSnapshot: 'never', thumbnailRev: 'never', headPinned: 'never',
  shot: 'raw', editedBefore: 'raw',
};

/** Dropped at any depth inside a `raw` field: an account, a key, money, consent, a link to this device, or a prototype. */
const PRIVATE_KEY = /account|auth(?!or)|session|cookie|consent|permission|allow|credential|secret|token|passw|api.?key|private|spend|paid|cost|payment|billing|usd|receipt|handle|grant|folder|path|device|sync|revision|hash|history|versions|conversation|shared|lastOpened|openCount|^(?:__.*|constructor|prototype)$/iu;
const LIMITS = { project: 2_000_000, document: 64_000 };
const MAX_DEPTH = 32;

export function archiveRecordOf(kind: 'project' | 'document', stored: object): { record?: ProjectArchiveRecord; leftOut: number } {
  const kept: [string, unknown][] = [];
  let leftOut = 0;
  let room = LIMITS[kind];
  for (const [key, value] of Object.entries(stored)) {
    const rule = ruleOf(kind, key);
    if (rule === 'own' || rule === 'never' || value === undefined) continue;
    if (rule !== 'raw' || !isPlainJson(value, MAX_DEPTH)) { leftOut += 1; continue; }
    const { value: copy, dropped } = withoutPrivateKeys(value);
    leftOut += dropped;
    const size = key.length + JSON.stringify(copy).length;
    if (size > room) { leftOut += 1; continue; }
    room -= size;
    kept.push([key, copy]);
  }
  return { ...(kept.length > 0 ? { record: Object.fromEntries(kept) } : {}), leftOut };
}

/** The same rules on the way in, so a file cannot set a field the archive would never have written. */
export function parseArchiveRecord(kind: 'project' | 'document', value: unknown): { record?: ProjectArchiveRecord; leftOut: number } {
  if (value === undefined) return { leftOut: 0 };
  if (!isRecord(value)) return { leftOut: 1 };
  const { record, leftOut } = archiveRecordOf(kind, value);
  const misplaced = Object.keys(value).filter(key => ruleOf(kind, key) === 'own' || ruleOf(kind, key) === 'never').length;
  return { ...(record ? { record } : {}), leftOut: leftOut + misplaced };
}

function ruleOf(kind: 'project' | 'document', key: string): FieldRule | undefined {
  const rules: Readonly<Record<string, FieldRule>> = kind === 'project' ? PROJECT_FIELDS : DOCUMENT_FIELDS;
  return Object.hasOwn(rules, key) ? rules[key] : undefined;
}

function withoutPrivateKeys(value: unknown): { value: unknown; dropped: number } {
  let dropped = 0;
  const copy = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(copy);
    if (!isRecord(item)) return item;
    return Object.fromEntries(Object.entries(item).flatMap(([key, inner]) => {
      if (!PRIVATE_KEY.test(key)) return [[key, copy(inner)]];
      dropped += 1;
      return [];
    }));
  };
  return { value: copy(value), dropped };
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
  return Object.entries(value).every(([, item]) => item === undefined || isPlainJson(item, depth - 1));
}
