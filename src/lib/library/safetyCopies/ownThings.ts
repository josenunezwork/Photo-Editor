/**
 * What a person made that belongs to no project: looks, styles, presets, kits, colors, brush tips. Which keys these are
 * is read from `localStores.ts` (a row with a `list`), so a new one goes along as soon as it has its row there.
 */
import { isRecord } from '@/lib/guards';
import { countNoun } from '@/lib/shell/copyFormat';
import { LOCAL_STORES, type LocalStore, type OwnListShape } from '@/lib/platform/localStores';
import type { OwnThings } from './ownThingsFolder';

export interface OwnList { readonly key: string; readonly label: string; readonly shape: OwnListShape }

export const OWN_LISTS: readonly OwnList[] = (LOCAL_STORES as readonly LocalStore[])
  .flatMap(({ name, label, list }) => list ? [{ key: name, label, shape: list }] : []);

export interface OwnRow { readonly id: string; readonly name: string; readonly value: unknown }

/** The rows of a stored list, or null when it is not one this version can read. */
export function ownRows(raw: string | null, { rows: kind, field }: OwnListShape): OwnRow[] | null {
  if (raw === null) return [];
  let stored: unknown;
  try { stored = JSON.parse(raw); } catch { return null; }
  if (kind === 'names') return isRecord(stored) ? Object.entries(stored).map(([id, value]) => ({ id, name: String(value), value })) : null;
  const list = field === undefined ? stored : isRecord(stored) ? stored[field] : null;
  if (!Array.isArray(list)) return null;
  return list.flatMap((value: unknown): OwnRow[] => {
    if (kind === 'words') return typeof value === 'string' ? [{ id: value, name: value, value }] : [];
    const id = isRecord(value) ? kind === 'by-id' ? value.id : value.name : undefined;
    if (!isRecord(value) || typeof id !== 'string') return [];
    const name = [value.name, value.label].find(part => typeof part === 'string');
    return [{ id, name: typeof name === 'string' ? name : id, value }];
  });
}

export interface MergedList {
  /** The value to store; null when nothing changes. */
  readonly next: string | null;
  readonly came: readonly OwnRow[];
  readonly stayed: readonly { readonly name: string; readonly why: 'differs' | 'deleted' | 'full' | 'refused' }[];
}

const timeOf = (value: unknown): number | null => isRecord(value) && typeof value.updatedAt === 'number' ? value.updatedAt : null;

/**
 * Adds what is not here. A row that is here stays, unless both say when they were changed and the other is newer.
 * `wasHere` says that a missing row was here once: then the person deleted it, and it stays deleted.
 */
export function mergeOwnList(
  hereRaw: string | null, thereRaw: string, shape: OwnListShape, wasHere: (id: string) => boolean = () => false, admit: (row: OwnRow) => boolean = () => true,
): MergedList {
  const here = ownRows(hereRaw, shape);
  const there = ownRows(thereRaw, shape);
  if (!here) return { next: null, came: [], stayed: (there ?? []).map(({ name }) => ({ name, why: 'refused' })) };
  const came: OwnRow[] = [];
  const stayed: { name: string; why: 'differs' | 'deleted' | 'full' | 'refused' }[] = [];
  const at = new Map(here.map((row, index) => [row.id, index]));
  const replaced = new Map<string, unknown>();
  let count = here.length;
  for (const row of there ?? []) {
    const index = at.get(row.id);
    if (index === -1) continue;
    const mine = index === undefined ? undefined : here[index]?.value;
    if (mine !== undefined) {
      if (JSON.stringify(mine) === JSON.stringify(row.value)) continue;
      const [ours, theirs] = [timeOf(mine), timeOf(row.value)];
      if (ours !== null && theirs !== null) {
        if (theirs <= ours) continue;
        if (!admit(row)) { stayed.push({ name: row.name, why: 'refused' }); continue; }
        replaced.set(row.id, row.value);
        came.push(row);
      } else stayed.push({ name: row.name, why: 'differs' });
      continue;
    }
    if (wasHere(row.id)) { stayed.push({ name: row.name, why: 'deleted' }); continue; }
    if (shape.most !== undefined && count >= shape.most) { stayed.push({ name: row.name, why: 'full' }); continue; }
    if (!admit(row)) { stayed.push({ name: row.name, why: 'refused' }); continue; }
    at.set(row.id, -1);
    came.push(row);
    count += 1;
  }
  if (came.length === 0) return { next: null, came, stayed };
  // Rows this version cannot read are kept where they are.
  const stored: unknown = hereRaw === null ? null : JSON.parse(hereRaw);
  const fresh = came.filter(row => !replaced.has(row.id));
  if (shape.rows === 'names') return { next: JSON.stringify({ ...(stored as object | null), ...Object.fromEntries(fresh.map(row => [row.id, row.value])) }), came, stayed };
  const field = shape.field;
  const envelope = field === undefined ? null : (stored ?? JSON.parse(thereRaw)) as Record<string, unknown>;
  const list = stored === null ? [] : (field === undefined ? stored : envelope![field]) as unknown[];
  const next = [...list.map(value => {
    const id = isRecord(value) ? shape.rows === 'by-name' ? value.name : value.id : value;
    return typeof id === 'string' && replaced.has(id) ? replaced.get(id) : value;
  }), ...fresh.map(row => row.value)];
  return { next: JSON.stringify(field === undefined ? next : { ...envelope, [field]: next }), came, stayed };
}

/** The reasons for what stays, each with what it is about, for the person to read on both computers. */
export function whatStays(): { readonly why: string; readonly what: string }[] {
  const byWhy = new Map<string, Set<string>>();
  for (const { label, move } of LOCAL_STORES as readonly LocalStore[]) {
    if (move.way !== 'stays') continue;
    byWhy.set(move.why, (byWhy.get(move.why) ?? new Set()).add(move.what ?? label));
  }
  for (const { label, move } of LOCAL_STORES as readonly LocalStore[]) {
    if (move.way === 'along' && move.but) byWhy.set(`Of ${label}, the looks go along.`, new Set([move.but]));
  }
  return [...byWhy].map(([why, what]) => ({ why, what: [...what].join(', ') }));
}

/** What the file holds, in words: "looks from Adjust: 4", then the unsaved photos. */
export function ownThingsLines({ lists, unsaved }: Pick<OwnThings, 'lists' | 'unsaved'>): string[] {
  return [
    ...OWN_LISTS.flatMap(({ key, label, shape }) => { const count = ownRows(lists[key] ?? null, shape)?.length ?? 0; return count > 0 ? [`${label}: ${count.toString()}`] : []; }),
    ...(unsaved.length > 0 ? [`${countNoun(unsaved.length, 'photo')} with unsaved edits: ${unsaved.map(photo => photo.name).join(', ')}`] : []),
  ].map(line => line.charAt(0).toUpperCase() + line.slice(1));
}
