import { isRecord } from '@/lib/guards';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY, BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY, presetDiffersFromDraft, readBatchExportPresets,
  readRememberedSeveralPresetIds, type BatchExportPreset,
} from './batchExportPresets';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  lookBatchExportSettings,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  withoutRememberedReplace,
  type BatchExportSettings,
} from './batchExportSettings';
import { localStorageOrNull } from './localRecordList';

/**
 * What each project's own last export ran with: names, size, format, author, copyright. One key per project, so two
 * windows on two projects never write over each other. A project without one starts from the app's plain settings;
 * another project's are taken over only by the person's own press (`lastUsedExport`), because its names and copyright
 * would go into this project's files.
 */
export const PROJECT_EXPORT_SETTINGS_KEY_PREFIX = 'gimpshop.projectExportSettings.v1:';

interface Row {
  /** When it was written; the newest is what "Last used in …" offers. */
  readonly at: number;
  readonly settings: BatchExportSettings | null;
  /** The several presets the last export ran with, as they were then: a saved preset can change or go afterwards. */
  readonly presets: readonly BatchExportPreset[];
}

const stored = (value: unknown): BatchExportSettings => withoutRememberedReplace(normalizeBatchExportSettings(value));

function readRow(projectId: string, storage: Pick<Storage, 'getItem'>): Row | 'newer' | null {
  try {
    const row: unknown = JSON.parse(storage.getItem(PROJECT_EXPORT_SETTINGS_KEY_PREFIX + projectId) ?? 'null');
    if (!isRecord(row)) return null;
    if (row.v !== 1) return 'newer';
    return {
      at: typeof row.at === 'number' ? row.at : 0,
      settings: isRecord(row.settings) ? stored(row.settings) : null,
      presets: (Array.isArray(row.presets) ? row.presets as unknown[] : []).flatMap(preset => isRecord(preset)
        && typeof preset.id === 'string' && typeof preset.name === 'string' && isRecord(preset.settings)
        ? [{ id: preset.id, name: preset.name, settings: stored(preset.settings) }] : []),
    };
  } catch { return null; }
}

/** This project's own last settings, or null: then one press opens the window instead of exporting. */
export function readProjectExportSettings(projectId: string, storage: Pick<Storage, 'getItem'> | null = localStorageOrNull()): BatchExportSettings | null {
  const row = storage && readRow(projectId, storage);
  return row && row !== 'newer' ? row.settings : null;
}

/**
 * Remembers what this project went out with, except 'replace': its settings, its several presets, or both. What is not
 * named stays as it was, and so does a row a newer version of the app stored.
 */
export function writeProjectExportSettings(
  projectId: string, next: { readonly settings?: BatchExportSettings; readonly presets?: readonly BatchExportPreset[] },
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorageOrNull(),
): void {
  const row = storage && readRow(projectId, storage);
  if (!storage || row === 'newer') return;
  const settings = next.settings ?? row?.settings;
  const presets = (next.presets ?? row?.presets ?? []).map(({ id, name, settings: own }) => ({ id, name, settings: stored(own) }));
  try {
    storage.setItem(PROJECT_EXPORT_SETTINGS_KEY_PREFIX + projectId, JSON.stringify({
      v: 1, at: Date.now(), ...(settings ? { settings: stored(settings) } : {}), ...(presets.length ? { presets } : {}),
    }));
  } catch { /* No room must not stop the export. */ }
  listeners.forEach(listener => { listener(); });
}

const listeners = new Set<() => void>();

/**
 * Calls back when what any project goes out with may have changed, in this window or another one, so that the words
 * beside a press are never older than what the press sends.
 */
export function watchProjectExportSettings(listener: () => void): () => void {
  const fromOtherWindow = ({ key }: StorageEvent) => {
    if (key === null || key.startsWith(PROJECT_EXPORT_SETTINGS_KEY_PREFIX) || key === BATCH_EXPORT_PRESETS_STORAGE_KEY
      || key === BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', fromOtherWindow);
  return () => { listeners.delete(listener); window.removeEventListener('storage', fromOtherWindow); };
}

/** Where the export window starts. Only an export outside every project uses what the device remembers. */
export function startingExportSettings(projectId: string | undefined): BatchExportSettings {
  if (!projectId) return readRememberedBatchExportSettings();
  return readProjectExportSettings(projectId) ?? DEFAULT_BATCH_EXPORT_SETTINGS;
}

/** Where the export of a look's kept photos starts. */
export const lookExportSettings = (projectId: string, hasTransparency: boolean): BatchExportSettings =>
  lookBatchExportSettings(hasTransparency, startingExportSettings(projectId));

/** One preset that is not what this project last went out with. `before` is missing when nobody knows how it was. */
export interface ChangedPreset { readonly before?: BatchExportPreset; readonly now?: BatchExportPreset }

/**
 * The saved presets this project last went out with, and each that has changed, gone or was never seen here since. A
 * preset is shared by every project: with any change the export waits for the person to look (`changed` is not empty).
 */
export function projectExportPresets(
  projectId: string, saved: readonly BatchExportPreset[] = readBatchExportPresets(), storage: Pick<Storage, 'getItem'> | null = localStorageOrNull(),
): { readonly presets: readonly BatchExportPreset[]; readonly changed: readonly ChangedPreset[] } {
  const ids = new Set(readRememberedSeveralPresetIds(projectId, storage));
  if (ids.size < 2) return { presets: [], changed: [] };
  const row = storage && readRow(projectId, storage);
  const seen = new Map((row && row !== 'newer' ? row.presets : []).map(preset => [preset.id, preset]));
  const presets = saved.filter(preset => ids.has(preset.id));
  const here = new Map(presets.map(preset => [preset.id, preset]));
  const changed = [...ids].flatMap((id): ChangedPreset[] => {
    const before = seen.get(id), now = here.get(id);
    return before && now && before.name === now.name && !presetDiffersFromDraft(before, now.settings)
      ? [] : [{ ...(before ? { before } : {}), ...(now ? { now } : {}) }];
  });
  return { presets, changed };
}

export interface LastUsedExport {
  /** Null for the one set of settings the app kept for all projects before each had its own: whose it was, nobody knows. */
  readonly projectId: string | null;
  readonly settings: BatchExportSettings;
}

/**
 * What another project went out with last, for the person to take over by hand; it is never used by itself, because its
 * names and copyright would go into this project's files. Plain ones are passed over.
 * Null once this project has its own, or with nothing to offer.
 */
export function lastUsedExport(projectId: string, projectIds: readonly string[], storage: Pick<Storage, 'getItem'> | null = localStorageOrNull()): LastUsedExport | null {
  if (!storage || readRow(projectId, storage) !== null) return null;
  const isPlain = (settings: BatchExportSettings) => JSON.stringify(settings) === JSON.stringify(stored(DEFAULT_BATCH_EXPORT_SETTINGS));
  let last: (LastUsedExport & { readonly at: number }) | null = null;
  for (const id of projectIds) {
    const row = readRow(id, storage);
    if (row && row !== 'newer' && row.settings && !isPlain(row.settings) && (!last || row.at > last.at)) last = { projectId: id, settings: row.settings, at: row.at };
  }
  if (last) return { projectId: last.projectId, settings: last.settings };
  const shared = readRememberedBatchExportSettings(storage);
  return isPlain(shared) ? null : { projectId: null, settings: shared };
}
