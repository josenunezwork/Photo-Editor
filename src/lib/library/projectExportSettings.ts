import { isRecord } from '@/lib/guards';
import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  batchExportUsesPrefix,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  lookBatchExportSettings,
  normalizeBatchExportSettings,
  readRememberedBatchExportSettings,
  withoutRememberedReplace,
  type BatchExportSettings,
} from './batchExportSettings';
import { localStorageOrNull } from './localRecordList';
import { readProjectExportActivity } from './projectExportActivity';

/**
 * What each project's own last export ran with: names, size, format, author, copyright. One key per project, so two
 * windows on two projects never write over each other. A project without one starts from the app's plain settings;
 * another project's are never offered, because its names and copyright would go into this project's files.
 */
export const PROJECT_EXPORT_SETTINGS_KEY_PREFIX = 'gimpshop.projectExportSettings.v1:';
/** The device-wide settings as they were when their project was looked for, so that this happens once. */
const OLD_SETTLED_KEY = 'gimpshop.projectExportSettingsMoved.v1';
/** An unanswered database never keeps the export window shut. */
const SETTLE_WAIT_MS = 1_500;

type Row = { readonly settings: BatchExportSettings } | 'newer' | null;

function readRow(projectId: string, storage: Pick<Storage, 'getItem'>): Row {
  try {
    const row: unknown = JSON.parse(storage.getItem(PROJECT_EXPORT_SETTINGS_KEY_PREFIX + projectId) ?? 'null');
    if (!isRecord(row)) return null;
    return row.v === 1 ? { settings: withoutRememberedReplace(normalizeBatchExportSettings(row.settings)) } : 'newer';
  } catch { return null; }
}

/** This project's own last settings, or null: then one press opens the window instead of exporting. */
export function readProjectExportSettings(projectId: string, storage: Pick<Storage, 'getItem'> | null = localStorageOrNull()): BatchExportSettings | null {
  const row = storage && readRow(projectId, storage);
  return row && row !== 'newer' ? row.settings : null;
}

/** Remembers them for this project, except 'replace'. What a newer version of the app stored stays as it is. */
export function writeProjectExportSettings(
  projectId: string, settings: BatchExportSettings, storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorageOrNull(),
): void {
  if (!storage || readRow(projectId, storage) === 'newer') return;
  const row = { v: 1, settings: withoutRememberedReplace(normalizeBatchExportSettings(settings)) };
  try { storage.setItem(PROJECT_EXPORT_SETTINGS_KEY_PREFIX + projectId, JSON.stringify(row)); } catch { /* No room must not stop the export. */ }
}

/** Where the export window starts. Only an export outside every project uses what the device remembers. */
export function startingExportSettings(projectId: string | undefined): BatchExportSettings {
  if (!projectId) return readRememberedBatchExportSettings();
  return readProjectExportSettings(projectId) ?? DEFAULT_BATCH_EXPORT_SETTINGS;
}

/** Where the export of a look's kept photos starts, once the settings from before this version have found their project. */
export async function loadLookExportSettings(projectId: string, hasTransparency: boolean): Promise<BatchExportSettings> {
  await settleOldExportSettings();
  return lookBatchExportSettings(hasTransparency, startingExportSettings(projectId));
}

export interface ProjectKey { readonly projectId: string; readonly projectCreatedAt: number }
export interface OldExportEvidence {
  /** The exports that went to the project's destinations, which have settings of their own. */
  readonly destinationReceipts: (project: ProjectKey) => Promise<ReadonlySet<string>>;
  /** The names of the files one export wrote; empty when they are not known. */
  readonly fileNames: (project: ProjectKey, receiptId: string) => Promise<readonly string[]>;
}

const storedEvidence: OldExportEvidence = {
  destinationReceipts: async project => {
    const { projectDeliveryStore } = await import('./deliverables/deliveryStore');
    const { deliveries } = await projectDeliveryStore().read(project);
    return new Set([...deliveries.values()].flatMap(rows => [...rows.values()].map(row => row.receiptId)));
  },
  fileNames: async (project, receiptId) => {
    const { projectRecord } = await import('@/lib/automation/project/record/projectRecordHandle');
    const { rows, truncated } = await projectRecord().readEventsOfType(project, 'exported');
    if (truncated) return [];
    return rows.flatMap(row => row.type === 'exported' && row.receiptId === receiptId ? [row.fileName] : []);
  },
};

/** Whether an export with these settings can have written this file. */
function canHaveWritten(settings: BatchExportSettings, path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  const dot = name.lastIndexOf('.');
  return name.slice(dot + 1) === (settings.format === 'jpeg' ? 'jpg' : settings.format)
    && path.includes('/') === (settings.folderTemplate !== undefined)
    && (!batchExportUsesPrefix(settings.namingPattern) || name.startsWith(settings.customPrefix.trim().toLowerCase()))
    && name.slice(0, dot).includes((settings.customSuffix ?? '').trim().toLowerCase());
}

/** The project whose export wrote the device-wide settings, or null when that is not certain. */
async function projectOfOldSettings(settings: BatchExportSettings, evidence: OldExportEvidence): Promise<string | null> {
  for (const { id, requested, projectId, projectCreatedAt } of readProjectExportActivity()) {
    if (requested === 0) return null;
    const project = { projectId, projectCreatedAt };
    if ((await evidence.destinationReceipts(project)).has(id)) continue;
    const names = await evidence.fileNames(project, id);
    return names.length > 0 && names.every(name => canHaveWritten(settings, name)) ? projectId : null;
  }
  return null;
}

/**
 * Before this version one set of export settings served the whole device. The project that used it last keeps it, and
 * no other gets it: a wrong guess would put one customer's names on another's photos, while none only opens the window.
 * The old value stays for an older window beside this one; when that writes it again, its project is looked for again.
 */
export async function settleOldExportSettings(evidence: OldExportEvidence = storedEvidence): Promise<void> {
  const storage = localStorageOrNull();
  const settle = async () => {
    const old = storage?.getItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
    if (!storage || !old || storage.getItem(OLD_SETTLED_KEY) === old) return;
    const settings = normalizeBatchExportSettings(JSON.parse(old));
    const projectId = await projectOfOldSettings(settings, evidence);
    if (projectId && readRow(projectId, storage) === null) writeProjectExportSettings(projectId, settings, storage);
    storage.setItem(OLD_SETTLED_KEY, old);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    settle().catch(() => undefined),
    new Promise<void>(done => { timer = setTimeout(done, SETTLE_WAIT_MS); }),
  ]);
  clearTimeout(timer);
}
