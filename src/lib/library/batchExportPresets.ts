import { localStorageOrNull } from './localRecordList';
import { listJsonKeepingUnreadable, unreadableRowTexts } from '@/lib/platform/storedList';
import { normalizeBatchExportSettings, type BatchExportSettings } from './batchExportSettings';

/** Additive key: the remembered-settings key and its format are untouched. */
export const BATCH_EXPORT_PRESETS_STORAGE_KEY = 'gimpshop.batchExportPresets.v1';
/** Additive key: per project, the preset IDs its last several-preset export used (IDs only, never replace or handles). */
export const BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY = 'gimpshop.batchExportSeveralPresets.v1';
export const MAX_BATCH_EXPORT_PRESETS = 24;
export const MAX_BATCH_EXPORT_PRESET_NAME_LENGTH = 40;

export interface BatchExportPreset {
  readonly id: string;
  readonly name: string;
  /** Never carries conflictPolicy 'replace', a destination or a folder handle. */
  readonly settings: BatchExportSettings;
}

export type PresetNameProblem = 'empty' | 'too-long' | 'duplicate' | 'full';

/** A preset keeps every setting except the replace choice, which is made for each export. */
export function presetSettings(settings: unknown): BatchExportSettings {
  const normalized = normalizeBatchExportSettings(settings);
  if (normalized.conflictPolicy !== 'replace') return normalized;
  const { conflictPolicy: _replace, ...rest } = normalized;
  return Object.freeze(rest);
}

/** The draft's settings with a preset applied; the draft's own conflict choice is left alone. */
export function applyPresetToDraft(draft: BatchExportSettings, preset: BatchExportPreset): BatchExportSettings {
  const { conflictPolicy: _ignored, ...fields } = preset.settings;
  return Object.freeze({ ...fields, ...(draft.conflictPolicy ? { conflictPolicy: draft.conflictPolicy } : {}) });
}

function comparable(settings: BatchExportSettings): string {
  const { conflictPolicy: _ignored, ...rest } = presetSettings(settings);
  return JSON.stringify(Object.keys(rest).sort().map(key => [key, (rest as Record<string, unknown>)[key]]));
}

/** True when the draft's settings (ignoring the conflict choice) differ from the preset's. */
export function presetDiffersFromDraft(preset: BatchExportPreset, draft: BatchExportSettings): boolean {
  return comparable(preset.settings) !== comparable(draft);
}

export function checkPresetName(
  name: string,
  presets: readonly BatchExportPreset[],
  ignoreId?: string,
): { ok: true; name: string } | { ok: false; problem: PresetNameProblem } {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, problem: 'empty' };
  if (trimmed.length > MAX_BATCH_EXPORT_PRESET_NAME_LENGTH) return { ok: false, problem: 'too-long' };
  const lower = trimmed.toLowerCase();
  if (presets.some(preset => preset.id !== ignoreId && preset.name.toLowerCase() === lower)) {
    return { ok: false, problem: 'duplicate' };
  }
  if (ignoreId === undefined && presets.length >= MAX_BATCH_EXPORT_PRESETS) return { ok: false, problem: 'full' };
  return { ok: true, name: trimmed };
}

function parsePresets(value: unknown): BatchExportPreset[] {
  if (!Array.isArray(value)) return [];
  const out: BatchExportPreset[] = [];
  const seenIds = new Set<string>();
  for (const item of value) {
    if (out.length >= MAX_BATCH_EXPORT_PRESETS) break;
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !raw.id || seenIds.has(raw.id) || typeof raw.name !== 'string') continue;
    const checked = checkPresetName(raw.name, out);
    if (!checked.ok) continue;
    seenIds.add(raw.id);
    out.push(Object.freeze({ id: raw.id, name: checked.name, settings: presetSettings(raw.settings) }));
  }
  return out;
}

const isReadablePreset = (row: unknown): boolean => parsePresets([row]).length === 1;

/** Stored presets that could not be read: left out of the list, and kept by every save. */
export function unreadableBatchExportPresets(storage: Pick<Storage, 'getItem'> | null = localStorageOrNull()): number {
  try { return unreadableRowTexts(storage?.getItem(BATCH_EXPORT_PRESETS_STORAGE_KEY) ?? null, isReadablePreset).length; } catch { return 0; }
}

/** A damaged, foreign or missing value reads as an empty list; this never throws. */
export function readBatchExportPresets(
  storage: Pick<Storage, 'getItem'> | null = localStorageOrNull(),
): BatchExportPreset[] {
  if (!storage) return [];
  try {
    const stored = storage.getItem(BATCH_EXPORT_PRESETS_STORAGE_KEY);
    if (!stored) return [];
    return parsePresets(JSON.parse(stored) as unknown);
  } catch {
    return [];
  }
}

/** Returns whether the list was stored; a refusal never throws. */
export function writeBatchExportPresets(
  presets: readonly BatchExportPreset[],
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorageOrNull(),
): boolean {
  if (!storage) return false;
  try {
    const clean = parsePresets(presets.map(preset => ({ ...preset, settings: presetSettings(preset.settings) })));
    storage.setItem(BATCH_EXPORT_PRESETS_STORAGE_KEY,
      listJsonKeepingUnreadable(clean, storage.getItem(BATCH_EXPORT_PRESETS_STORAGE_KEY), row => parsePresets([row])[0] ?? null));
    return true;
  } catch {
    return false;
  }
}

/**
 * Key the writability probe writes then removes. It is fixed and lives outside the presets
 * namespace, so nothing else stores a record there: if a tab closes between the write and the
 * removal, the next probe overwrites the leftover and removes it, and no key accumulates.
 */
export const BATCH_EXPORT_PRESETS_PROBE_KEY = 'gimpshop.storageProbe.batchExportPresets';

/**
 * Whether presets can be saved on this device (storage present and writable).
 * Never writes the presets key: a read-then-write-back there could overwrite a list another tab
 * saved in between. Two tabs probing at once only race on the probe key, which holds no record.
 */
export function batchExportPresetsCanSave(): boolean {
  const storage = localStorageOrNull();
  if (!storage) return false;
  try {
    storage.setItem(BATCH_EXPORT_PRESETS_PROBE_KEY, '1');
  } catch {
    return false;
  }
  try {
    storage.removeItem(BATCH_EXPORT_PRESETS_PROBE_KEY);
  } catch {
    // The next probe overwrites and removes the same fixed key.
  }
  return true;
}

function newPresetId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function addBatchExportPreset(
  presets: readonly BatchExportPreset[],
  name: string,
  settings: BatchExportSettings,
): { ok: true; presets: BatchExportPreset[]; preset: BatchExportPreset } | { ok: false; problem: PresetNameProblem } {
  const checked = checkPresetName(name, presets);
  if (!checked.ok) return checked;
  const preset: BatchExportPreset = Object.freeze({ id: newPresetId(), name: checked.name, settings: presetSettings(settings) });
  return { ok: true, presets: [...presets, preset], preset };
}

export function updateBatchExportPreset(
  presets: readonly BatchExportPreset[],
  id: string,
  settings: BatchExportSettings,
): BatchExportPreset[] {
  return presets.map(preset => preset.id === id ? Object.freeze({ ...preset, settings: presetSettings(settings) }) : preset);
}

export function removeBatchExportPreset(presets: readonly BatchExportPreset[], id: string): BatchExportPreset[] {
  return presets.filter(preset => preset.id !== id);
}

function parseSeveralPresetIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (out.length >= MAX_BATCH_EXPORT_PRESETS) break;
    if (typeof item !== 'string' || !item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/** Projects whose several-preset choice is kept; the least recently exported is forgotten first. */
export const MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS = 50;

/** Stored as `[projectId, presetIds][]`, oldest first; anything damaged reads as an empty list. */
function readSeveralPresetEntries(storage: Pick<Storage, 'getItem'>): [string, string[]][] {
  const stored = storage.getItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY);
  if (!stored) return [];
  const value = JSON.parse(stored) as unknown;
  if (!Array.isArray(value)) return [];
  const entries: [string, string[]][] = [];
  for (const entry of value) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !entry[0]) continue;
    const ids = parseSeveralPresetIds(entry[1]);
    if (ids.length > 0) entries.push([entry[0], ids]);
  }
  return entries.slice(-MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS);
}

/** Preset IDs this project's last several-preset export used; damaged or missing storage reads as empty. */
export function readRememberedSeveralPresetIds(
  projectId: string,
  storage: Pick<Storage, 'getItem'> | null = localStorageOrNull(),
): string[] {
  if (!storage) return [];
  try {
    return readSeveralPresetEntries(storage).find(([id]) => id === projectId)?.[1] ?? [];
  } catch {
    return [];
  }
}

/**
 * Stores only this project's preset IDs (never settings, conflict policies or folder handles); [] forgets them.
 * At most {@link MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS} projects are kept.
 */
export function writeRememberedSeveralPresetIds(
  projectId: string,
  ids: readonly string[],
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorageOrNull(),
): boolean {
  if (!storage || !projectId) return false;
  try {
    let entries: [string, string[]][];
    try { entries = readSeveralPresetEntries(storage); } catch { entries = []; }
    entries = entries.filter(([id]) => id !== projectId);
    const kept = parseSeveralPresetIds(ids);
    if (kept.length > 0) entries.push([projectId, kept]);
    storage.setItem(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY, JSON.stringify(entries.slice(-MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS)));
    return true;
  } catch {
    return false;
  }
}

/** Saved presets matching the remembered multi-preset IDs in list order, or empty when fewer than two match. */
export function resolveRememberedSeveralPresets(
  presets: readonly BatchExportPreset[],
  rememberedIds: readonly string[],
): BatchExportPreset[] {
  if (rememberedIds.length < 2) return [];
  const wanted = new Set(rememberedIds);
  const matched = presets.filter(preset => wanted.has(preset.id));
  return matched.length >= 2 ? matched : [];
}
