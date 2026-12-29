/**
 * Which brand kit a project uses: the kit whose logo was placed in it last, or the kit its template started it with.
 * One key per project in localStorage, so two windows on two projects never write over each other. Never leaves the
 * device.
 */
import { isRecord } from '@/lib/guards';
import { storeText } from '@/lib/platform/storedList';
import { localStorageOrNull } from './localRecordList';
import { projectStartKey } from './projectsHomePrefs';

export const PROJECT_BRAND_KIT_KEY_PREFIX = 'gimpshop.projectBrandKit.v1:';
const MAX_KIT_ID_CHARS = 256;

type Row = { readonly kitId: string } | 'newer' | null;

function readRow(projectId: string, storage: Pick<Storage, 'getItem'>): Row {
  try {
    const row: unknown = JSON.parse(storage.getItem(PROJECT_BRAND_KIT_KEY_PREFIX + projectId) ?? 'null');
    if (!isRecord(row)) return null;
    if (row.v !== 1) return 'newer';
    return typeof row.kitId === 'string' && row.kitId.length > 0 && row.kitId.length <= MAX_KIT_ID_CHARS
      ? { kitId: row.kitId }
      : null;
  } catch {
    return null;
  }
}

/** The brand kit id last used in this project, or null. */
export function readProjectBrandKit(projectId: string, storage: Pick<Storage, 'getItem'> | null = localStorageOrNull()): string | null {
  const row = storage && readRow(projectId, storage);
  return row && row !== 'newer' ? row.kitId : null;
}

/** Remembers this brand kit for the project. What a newer version of the app stored stays as it is. */
export function writeProjectBrandKit(
  projectId: string,
  kitId: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = localStorageOrNull(),
): void {
  if (!storage || !projectId || !kitId || kitId.length > MAX_KIT_ID_CHARS || readRow(projectId, storage) === 'newer') return;
  // No room must not stop placing the logo.
  storeText(PROJECT_BRAND_KIT_KEY_PREFIX + projectId, JSON.stringify({ v: 1, kitId }), false, storage);
}

/**
 * The kit remembered for this project, falling back to the kit stored when the project was started from a template
 * (before any logo was placed).
 */
export function readProjectBrandKitOrStart(
  project: { readonly id: string; readonly createdAt?: number },
  storage: Pick<Storage, 'getItem'> | null = localStorageOrNull(),
): string | null {
  const direct = readProjectBrandKit(project.id, storage);
  if (direct) return direct;
  if (!storage || project.createdAt === undefined) return null;
  try {
    const raw: unknown = JSON.parse(storage.getItem(projectStartKey({ id: project.id, createdAt: project.createdAt })) ?? 'null');
    if (isRecord(raw) && raw.v === 1 && isRecord(raw.brandKit) && typeof raw.brandKit.id === 'string' && raw.brandKit.id.length > 0 && raw.brandKit.id.length <= MAX_KIT_ID_CHARS) {
      return raw.brandKit.id;
    }
  } catch { /* Ignore unreadable start record. */ }
  return null;
}
