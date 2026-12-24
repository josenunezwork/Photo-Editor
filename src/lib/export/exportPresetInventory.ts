import { isRecord } from '@/lib/guards';
import {
  createExportWorkspacePreset, EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, MAX_EXPORT_PRESETS,
  MAX_EXPORT_QUEUE_ITEMS, type ExportWorkspacePreset,
} from './exportSizePresets';
import { topLevelElementTexts } from '@/lib/library/unreadableStoredRows';
import { parseExportDeliveryPreset } from './exportDeliveryPreset';

export type ScopedExportPreset = ExportWorkspacePreset & { scope: 'document' | 'selection' | 'active-layer' };
export interface StoredExportPreset {
  preset: ScopedExportPreset;
  /** The reviewed record, including legacy scope absence, must survive the fresh read exactly. */
  witness: string;
}
export type ExportPresetInventory =
  /** `unreadable`: stored records left out because they failed their checks, as JSON text. Every save writes them back. */
  | { kind: 'readable'; entries: StoredExportPreset[]; unreadable?: readonly string[] }
  | { kind: 'unavailable' }
  | { kind: 'unreadable'; reason: 'oversized' | 'invalid' | 'incomplete' };

const MAX_RAW_UNITS = 64 * 1024;
const PRESET_KEYS = ['name', 'format', 'background', 'previewBackdrop', 'quality', 'sizes', 'scope', 'delivery'];
export const exportPresetNameKey = (name: string): string => name.trim().toLocaleLowerCase();

/** Compatibility normalization is admitted only when it loses no authored fields or values. */
function projectRecord(value: unknown): StoredExportPreset | null {
  if (!isRecord(value) || Object.keys(value).some((key) => !PRESET_KEYS.includes(key))
    || typeof value.name !== 'string' || typeof value.quality !== 'number'
    || !Array.isArray(value.sizes) || value.sizes.length < 1 || value.sizes.length > MAX_EXPORT_QUEUE_ITEMS
    || typeof value.format !== 'string' || !['png', 'jpeg', 'webp', 'avif', 'tiff', 'bmp', 'pdf'].includes(value.format)
    || (value.background !== 'transparent' && value.background !== 'white' && value.background !== 'black')
    || (value.previewBackdrop !== 'transparent' && value.previewBackdrop !== 'white' && value.previewBackdrop !== 'black')
    || (value.scope !== undefined && value.scope !== 'document' && value.scope !== 'selection' && value.scope !== 'active-layer')) return null;
  const sizes: ExportWorkspacePreset['sizes'] = [];
  for (const size of value.sizes) {
    if (!isRecord(size) || Object.keys(size).some((key) => key !== 'scale' && key !== 'suffix')
      || typeof size.scale !== 'number' || typeof size.suffix !== 'string') return null;
    sizes.push({ scale: size.scale, suffix: size.suffix });
  }
  const delivery = Object.prototype.hasOwnProperty.call(value, 'delivery')
    ? parseExportDeliveryPreset(value.delivery, value.format as ExportWorkspacePreset['format'], sizes.length) : undefined;
  if (delivery === null) return null;
  const preset = createExportWorkspacePreset(value.name, {
    format: value.format as ExportWorkspacePreset['format'], background: value.background,
    previewBackdrop: value.previewBackdrop, quality: value.quality, sizes,
    ...(delivery !== undefined ? { delivery } : {}),
  });
  if (!preset || preset.name !== value.name || preset.quality !== value.quality || preset.background !== value.background
    || preset.sizes.length !== sizes.length || preset.sizes.some((size, index) =>
      size.scale !== sizes[index]!.scale || size.suffix !== sizes[index]!.suffix)) return null;
  return { preset: { ...preset, scope: value.scope ?? 'document' }, witness: JSON.stringify(value) };
}

/** JSON.parse keeps only the last duplicate member; inventory writes must not erase an earlier value. */
function hasDuplicateMembers(raw: string): boolean {
  const objects: Set<string>[] = [];
  for (const match of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
    const token = match[0];
    if (token === '{') { objects.push(new Set()); continue; }
    if (token === '}') { objects.pop(); continue; }
    let after = match.index + token.length;
    while (raw[after] === ' ' || raw[after] === '\t' || raw[after] === '\r' || raw[after] === '\n') after += 1;
    if (raw[after] !== ':') continue;
    const keys = objects[objects.length - 1];
    const key: unknown = JSON.parse(token);
    if (!keys || typeof key !== 'string' || keys.has(key)) return true;
    keys.add(key);
  }
  return false;
}

function storedNameKey(text: string): string | null {
  const record: unknown = JSON.parse(text);
  return isRecord(record) && typeof record.name === 'string' ? exportPresetNameKey(record.name) : null;
}

export function readExportPresetInventory(): ExportPresetInventory {
  let raw: string | null;
  try {
    if (typeof localStorage === 'undefined') return { kind: 'unavailable' };
    raw = localStorage.getItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY);
  } catch { return { kind: 'unavailable' }; }
  if (raw === null) return { kind: 'readable', entries: [] };
  if (raw.length > MAX_RAW_UNITS) return { kind: 'unreadable', reason: 'oversized' };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { kind: 'unreadable', reason: 'invalid' }; }
  if (!Array.isArray(value) || value.length > MAX_EXPORT_PRESETS) return { kind: 'unreadable', reason: 'incomplete' };
  const texts = topLevelElementTexts(raw);
  if (!texts || texts.length !== value.length) return { kind: 'unreadable', reason: 'incomplete' };
  const projected = value.map((record, index) => (hasDuplicateMembers(texts[index]!) ? null : projectRecord(record)));
  // Two records with one name: neither can be told to be the person's, so neither is offered.
  const names = projected.map((entry) => entry && exportPresetNameKey(entry.preset.name));
  const entries: StoredExportPreset[] = [];
  const unreadable: string[] = [];
  projected.forEach((entry, index) => {
    if (entry && names.indexOf(names[index]!) === names.lastIndexOf(names[index]!)) entries.push(entry);
    else unreadable.push(texts[index]!);
  });
  if (unreadable.length && !entries.length) return { kind: 'unreadable', reason: 'incomplete' };
  return unreadable.length ? { kind: 'readable', entries, unreadable } : { kind: 'readable', entries };
}

type InventoryEdit =
  | { type: 'save'; candidate: ScopedExportPreset; expected?: StoredExportPreset | null; reviewOnly?: boolean }
  | { type: 'delete'; expected: StoredExportPreset };
export type ExportPresetEditResult =
  | { kind: 'invalid'; inventory: ExportPresetInventory }
  | { kind: 'blocked'; inventory: ExportPresetInventory }
  | { kind: 'review' | 'changed'; inventory: Extract<ExportPresetInventory, { kind: 'readable' }>; existing: StoredExportPreset | null }
  | { kind: 'capacity' | 'write-failed' | 'saved' | 'deleted'; inventory: Extract<ExportPresetInventory, { kind: 'readable' }> };

/** Fresh read and setItem protect observed changes; they are not an atomic cross-window transaction. */
export function editExportPresetInventory(edit: InventoryEdit): ExportPresetEditResult {
  const inventory = readExportPresetInventory();
  if (edit.type === 'save' && !projectRecord(edit.candidate)) return { kind: 'invalid', inventory };
  if (inventory.kind !== 'readable') return { kind: 'blocked', inventory };
  const name = edit.type === 'save' ? edit.candidate.name : edit.expected.preset.name;
  const kept = inventory.unreadable ?? [];
  // Saving beside an unreadable record of this name would leave two, and then neither could be read.
  if (edit.type === 'save' && kept.some((text) => storedNameKey(text) === exportPresetNameKey(name))) return { kind: 'blocked', inventory };
  const existing = inventory.entries.find((entry) => exportPresetNameKey(entry.preset.name) === exportPresetNameKey(name)) ?? null;
  if (edit.expected !== undefined && (existing?.witness ?? null) !== (edit.expected?.witness ?? null)) {
    return { kind: 'changed', inventory, existing };
  }
  if (edit.type === 'save' && (edit.reviewOnly || (edit.expected === undefined && existing))) {
    return { kind: 'review', inventory, existing };
  }
  if (edit.type === 'save' && !existing && inventory.entries.length + kept.length >= MAX_EXPORT_PRESETS) return { kind: 'capacity', inventory };
  const others = inventory.entries.filter((entry) => exportPresetNameKey(entry.preset.name) !== exportPresetNameKey(name));
  const entries = edit.type === 'save'
    ? [{ preset: edit.candidate, witness: JSON.stringify(edit.candidate) }, ...others] : others;
  // Untouched records serialize their original witness, including absent legacy fields.
  const raw = '[' + [...entries.map((entry) => entry.witness), ...kept].join(',') + ']';
  if (raw.length > MAX_RAW_UNITS) return { kind: 'write-failed', inventory };
  try {
    if (typeof localStorage === 'undefined') return { kind: 'write-failed', inventory };
    localStorage.setItem(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, raw);
  } catch { return { kind: 'write-failed', inventory }; }
  return { kind: edit.type === 'save' ? 'saved' : 'deleted', inventory: { kind: 'readable', entries, ...(kept.length ? { unreadable: kept } : {}) } };
}
