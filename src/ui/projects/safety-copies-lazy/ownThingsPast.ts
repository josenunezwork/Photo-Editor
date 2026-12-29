/**
 * What each own thing was before, as fingerprints. With them a computer knows which of two states is the later one, and
 * that a thing which is not here was here once: then the person deleted it, and it does not come back.
 */
import { brandKitPart, BRAND_KIT_PARTS } from '@/lib/library/mergeBrandKits';
import { BRAND_KITS_STORAGE_KEY, validateBrandKit } from '@/lib/library/brandKitStore';
import { relationOf } from '@/lib/library/safetyCopies/copyContent';
import { ownRows, OWN_LISTS, type RowRelation } from '@/lib/library/safetyCopies/ownThings';
import { sha256Hex } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { isRecord } from '@/lib/guards';
import { storeText } from '@/lib/platform/storedList';

const KNOWN_KEY = 'gimpshop.safetyCopies.known.v1';
const MOST_STATES = 12;
/** Unsaved edits get a new id with every tab, so the oldest of them are forgotten. */
const MOST_UNSAVED = 200;
const UNSAVED = 'unsaved ';

export type Past = Readonly<Record<string, readonly string[]>>;

export const rowKey = (list: string, id: string): string => `${list} ${id}`;
export const partKey = (id: string, part: string): string => `${BRAND_KITS_STORAGE_KEY} ${id} ${part}`;
export const unsavedKey = (id: string): string => UNSAVED + id;

export const fingerprint = async (value: unknown): Promise<string> =>
  (await sha256Hex(new TextEncoder().encode(JSON.stringify(value) ?? 'null'))).slice(0, 16);

/** The present state of every row, and of every part of a brand kit. */
export async function statesOf(lists: Readonly<Record<string, string>>): Promise<Map<string, string>> {
  const states = new Map<string, string>();
  for (const { key, shape } of OWN_LISTS) {
    for (const row of ownRows(lists[key] ?? null, shape) ?? []) {
      states.set(rowKey(key, row.id), await fingerprint(row.value));
      const kit = key === BRAND_KITS_STORAGE_KEY ? validateBrandKit(row.value) : null;
      if (kit) for (const part of BRAND_KIT_PARTS) states.set(partKey(row.id, part), await fingerprint(brandKitPart(kit, part)));
    }
  }
  return states;
}

/** How the row there stands to the one here. Two states without a common past count as changed on both sides. */
export function relationOfRow(key: string, there: { states: ReadonlyMap<string, string>; past: Past }, here: { states: ReadonlyMap<string, string>; past: Past }): RowRelation {
  const [theirs, mine] = [there.states.get(key), here.states.get(key)];
  if (mine === undefined) return here.past[key] ? 'deleted' : 'new';
  if (theirs === undefined) return 'older';
  const relation = relationOf({ hash: theirs, past: there.past[key] ?? [] }, { hash: mine, past: here.past[key] ?? [] });
  return relation === 'none' ? 'both' : relation;
}

export function loadPast(): Past {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? '{}');
    return isRecord(stored) ? Object.fromEntries(Object.entries(stored).flatMap(([key, states]) =>
      Array.isArray(states) ? [[key, states.filter((state): state is string => typeof state === 'string')]] : [])) : {};
  } catch { return {}; }
}

/** Adds states to the past, each at its end. */
export function rememberStates(states: Iterable<readonly [string, readonly string[]]>): void {
  const past: Record<string, readonly string[]> = { ...loadPast() };
  let isNew = false;
  for (const [key, added] of states) {
    const before = past[key];
    const next = key.startsWith(UNSAVED) ? added.slice(-1) : [...(before ?? []).filter(state => !added.includes(state)), ...added].slice(-MOST_STATES);
    if (JSON.stringify(next) === JSON.stringify(before)) continue;
    // Taken out first, so that the order of the keys says which was used last.
    delete past[key];
    past[key] = next;
    isNew = true;
  }
  if (!isNew) return;
  for (const key of Object.keys(past).filter(name => name.startsWith(UNSAVED)).slice(0, -MOST_UNSAVED)) delete past[key];
  // Refused: a deleted thing may then come back once, and a later state is named instead of taken. Nothing is lost.
  storeText(KNOWN_KEY, JSON.stringify(past), true);
}
