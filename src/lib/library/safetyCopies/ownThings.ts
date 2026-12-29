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

/** Settings kept for each project, by the start of their storage key. */
export const PROJECT_SETTINGS: readonly { readonly start: string; readonly label: string }[] = (LOCAL_STORES as readonly LocalStore[])
  .flatMap(({ name, label, ofProject }) => ofProject ? [{ start: name, label }] : []);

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

/** `new`: nothing here has this id. `deleted`: it was here once, and the person took it away. */
export type RowRelation = 'same' | 'newer' | 'older' | 'both' | 'new' | 'deleted';

export interface MergedList {
  /** The value to store; null when nothing changes. */
  readonly next: string | null;
  /** Rows that were not here. */
  readonly came: readonly OwnRow[];
  /** Rows here that take over what the other computer changed; `what` says which parts when it is not the whole. */
  readonly updated: readonly { readonly row: OwnRow; readonly what: string | null }[];
  readonly stayed: readonly { readonly name: string; readonly why: 'differs' | 'deleted' | 'full' | 'refused'; readonly what?: string }[];
}

export interface MergeRules {
  readonly relationOf: (id: string) => RowRelation;
  readonly admit?: (row: OwnRow) => boolean;
  /** Lays two states together that both changed; null when it cannot. */
  readonly blend?: (mine: unknown, theirs: unknown) => { readonly value: unknown; readonly changed: readonly string[]; readonly left: readonly string[] } | null;
}

/** Adds what is not here. A row that is here is written over only by a later state of itself. */
export function mergeOwnList(hereRaw: string | null, thereRaw: string, shape: OwnListShape, { relationOf, admit = () => true, blend }: MergeRules): MergedList {
  const here = ownRows(hereRaw, shape);
  const there = ownRows(thereRaw, shape) ?? [];
  if (!here) return { next: null, came: [], updated: [], stayed: there.map(({ name }) => ({ name, why: 'refused' })) };
  const came: OwnRow[] = [];
  const updated: { row: OwnRow; what: string | null }[] = [];
  const stayed: { name: string; why: 'differs' | 'deleted' | 'full' | 'refused'; what?: string }[] = [];
  const mine = new Map(here.map(row => [row.id, row]));
  const seen = new Set<string>();
  for (const row of there) {
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    const relation = relationOf(row.id);
    if (relation === 'same' || relation === 'older') continue;
    if (relation === 'deleted') { stayed.push({ name: row.name, why: 'deleted' }); continue; }
    if (!admit(row)) { stayed.push({ name: row.name, why: 'refused' }); continue; }
    const ours = mine.get(row.id);
    if (!ours) {
      if (shape.most !== undefined && here.length + came.length >= shape.most) stayed.push({ name: row.name, why: 'full' });
      else came.push(row);
    } else if (relation === 'newer') updated.push({ row, what: null });
    else {
      const both = blend?.(ours.value, row.value);
      if (!both) { stayed.push({ name: row.name, why: 'differs' }); continue; }
      const name = isRecord(both.value) && typeof both.value.name === 'string' ? both.value.name : ours.name;
      if (both.changed.length > 0) updated.push({ row: { id: row.id, name, value: both.value }, what: both.changed.join(', ') });
      for (const what of both.left) stayed.push({ name, why: 'differs', what });
    }
  }
  if (came.length + updated.length === 0) return { next: null, came, updated, stayed };
  const replaced = new Map(updated.map(({ row }) => [row.id, row.value]));
  // Rows this version cannot read are kept where they are.
  const stored: unknown = hereRaw === null ? null : JSON.parse(hereRaw);
  if (shape.rows === 'names') return { next: JSON.stringify({ ...(stored as object | null), ...Object.fromEntries([...replaced, ...came.map(row => [row.id, row.value] as const)]) }), came, updated, stayed };
  const field = shape.field;
  const envelope = field === undefined ? null : (stored ?? JSON.parse(thereRaw)) as Record<string, unknown>;
  const list = stored === null ? [] : (field === undefined ? stored : envelope![field]) as unknown[];
  const next = [...list.map(value => {
    const id = isRecord(value) ? shape.rows === 'by-name' ? value.name : value.id : value;
    return typeof id === 'string' && replaced.has(id) ? replaced.get(id) : value;
  }), ...came.map(row => row.value)];
  return { next: JSON.stringify(field === undefined ? next : { ...envelope, [field]: next }), came, updated, stayed };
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

/** The first names, and how many more there are. */
export const someOf = (names: readonly string[]): string => names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${(names.length - 3).toString()} more` : names.join(', ');

/** What the file holds, in words: "looks from Adjust: 4", then what lies beside projects, and the unsaved photos. */
export function ownThingsLines({ lists, projects = {}, unsaved }: Pick<OwnThings, 'lists' | 'projects' | 'unsaved'>): string[] {
  const beside = Object.values(projects);
  const [pinned, set] = [beside.filter(project => project.isPinned), beside.filter(project => project.settings)].map(found => found.map(project => project.name)) as [string[], string[]];
  return [
    ...OWN_LISTS.flatMap(({ key, label, shape }) => { const count = ownRows(lists[key] ?? null, shape)?.length ?? 0; return count > 0 ? [`${label}: ${count.toString()}`] : []; }),
    ...(pinned.length > 0 ? [`pinned projects: ${someOf(pinned)}`] : []), ...(set.length > 0 ? [`export settings: ${someOf(set)}`] : []),
    ...(unsaved.length > 0 ? [`${countNoun(unsaved.length, 'photo')} with unsaved edits: ${someOf(unsaved.map(photo => photo.name))}`] : []),
  ].map(line => line.charAt(0).toUpperCase() + line.slice(1));
}
