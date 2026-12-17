/**
 * The per-project switch for "Suggest From My Past Choices". One localStorage key per project, value
 * `{ v: 1, on, at }`. Default off: a missing, malformed, other-version or unreadable value reads off. Writing
 * replaces only this key; nothing here deletes stored data.
 */

const KEY_PREFIX = 'gimpshop.projectContextPreselect.v1:';

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStorage = (): StorageLike => globalThis.localStorage;

export interface ContextPreselectSettingV1 {
  readonly v: 1;
  readonly on: boolean;
  readonly at: number;
}

export const contextPreselectKey = (projectId: string) => `${KEY_PREFIX}${JSON.stringify([projectId])}`;

/** True only for a stored `{ v: 1, on: true, at }`; every other value, and any storage failure, reads off. */
export function readContextPreselect(projectId: string, storage: () => StorageLike = defaultStorage): boolean {
  try {
    const raw = storage().getItem(contextPreselectKey(projectId));
    if (raw === null) return false;
    const value = JSON.parse(raw) as Partial<ContextPreselectSettingV1> | null;
    return !!value && typeof value === 'object' && value.v === 1 && typeof value.on === 'boolean'
      && typeof value.at === 'number' && Number.isFinite(value.at) && value.on === true;
  } catch {
    return false;
  }
}

/** Stores the switch. Returns false, changing nothing, when storage refuses. */
export function writeContextPreselect(projectId: string, on: boolean, now: number,
  storage: () => StorageLike = defaultStorage): boolean {
  if (typeof projectId !== 'string' || projectId.length === 0) return false;
  try {
    const value: ContextPreselectSettingV1 = { v: 1, on, at: Number.isFinite(now) ? now : 0 };
    storage().setItem(contextPreselectKey(projectId), JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
