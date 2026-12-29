/**
 * What a copy of a project says, without what is new on every computer (ids, dates, where a photo lies). Two copies with
 * the same content are the same project. Each copy carries the hashes of its earlier contents, so that a computer can tell
 * whether a copy went on from what it has itself, or the other way round, or whether both changed.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import { sha256Hex, type SafetyCopy } from './safetyCopyFolder';

type Content = Pick<SafetyCopy, 'manifest' | 'photos'>;
type Entry = SafetyCopy['manifest']['documents'][number];

const MOST_PAST = 60;

/** The same facts give the same text, in whatever order they were stored. */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([, part]) => part !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([key, part]) => [key, ordered(part)]));
}
const textOf = (value: unknown): string => JSON.stringify(ordered(value)) ?? '';

function projectFacts({ manifest }: Content) {
  const { createdAt: _createdAt, updatedAt: _updatedAt, looks, view: _view, ...facts } = manifest.project;
  // Bringing back numbers a name that is taken. That is no change of the person's.
  return { ...facts, name: facts.name.replace(/ \(\d+\)$/u, ''), looks: [...looks ?? []].sort((a, b) => a.name < b.name ? -1 : 1) };
}
function photoFacts(entry: Entry, { photos }: Content) {
  const { id, entry: _entry, thumbnail: _thumbnail, addedAt: _addedAt, layerCount: _layerCount, sourceKind: _sourceKind, edited: _edited, ...facts } = entry;
  return { ...facts, file: photos[id]?.file ?? null };
}

export function contentHash(copy: Content): Promise<string> {
  let text = textOf([projectFacts(copy), copy.manifest.documents.map(entry => photoFacts(entry, copy))]);
  // Other facts may name a photo by its id, which is new wherever the project goes.
  copy.manifest.documents.forEach((entry, index) => { text = text.replaceAll(JSON.stringify(entry.id), `"#${index.toString()}"`); });
  return sha256Hex(new TextEncoder().encode(text));
}

export const pastWith = (past: readonly string[], hash: string): string[] => [...past.filter(entry => entry !== hash), hash].slice(-MOST_PAST);

export type CopyRelation = 'same' | 'newer' | 'older' | 'both' | 'none';

/**
 * How `copy` stands to what is here. `newer`: it went on from exactly this. `both`: they have a common past, and each went on.
 * A state that was there, went and came again is in both pasts. Nobody can say then which is later, so neither replaces the other.
 */
export function relationOf(copy: { hash: string; past: readonly string[] }, here: { hash: string; past: readonly string[] }): CopyRelation {
  if (copy.hash === here.hash) return 'same';
  const [wentOn, isBehind] = [copy.past.includes(here.hash), here.past.includes(copy.hash)];
  if (wentOn !== isBehind) return wentOn ? 'newer' : 'older';
  if (wentOn) return 'both';
  return copy.past.some(hash => here.past.includes(hash)) ? 'both' : 'none';
}

/** What differs between a copy and what is here, in a few words. */
export function differenceText(copy: Content, here: Content): string {
  const byTitle = (content: Content) => {
    const found = new Map<string, Entry>();
    const seen = new Map<string, number>();
    for (const entry of content.manifest.documents) {
      const count = seen.get(entry.title) ?? 0;
      seen.set(entry.title, count + 1);
      found.set(`${entry.title}\n${count.toString()}`, entry);
    }
    return found;
  };
  const theirs = byTitle(copy);
  const ours = byTitle(here);
  let edited = 0, rated = 0, details = 0, added = 0, gone = 0;
  for (const [key, entry] of theirs) {
    const other = ours.get(key);
    if (!other) { added += 1; continue; }
    const { file: fileA, rating: ratingA, flag: flagA, width: _wa, height: _ha, ...restA } = photoFacts(entry, copy);
    const { file: fileB, rating: ratingB, flag: flagB, width: _wb, height: _hb, ...restB } = photoFacts(other, here);
    if (fileA !== fileB) edited += 1;
    if (ratingA !== ratingB || flagA !== flagB) rated += 1;
    // The mark of an edited photo is no detail of its own: the photo counts as edited already.
    const facts = ({ record, ...rest }: typeof restA) => textOf([rest, { ...record, editedBefore: undefined }]);
    if (facts(restA) !== facts(restB)) details += 1;
  }
  for (const key of ours.keys()) if (!theirs.has(key)) gone += 1;
  const { name: nameA, notes: notesA, ...factsA } = projectFacts(copy);
  const { name: nameB, notes: notesB, ...factsB } = projectFacts(here);
  const parts = [
    edited && `${countNoun(edited, 'photo')} edited`, rated && `ratings or flags on ${countNoun(rated, 'photo')}`, details && `details on ${countNoun(details, 'photo')}`,
    added && `${countNoun(added, 'photo')} only in the copy`, gone && `${countNoun(gone, 'photo')} only here`,
    nameA !== nameB && 'the name', (notesA ?? '') !== (notesB ?? '') && 'the notes', textOf(factsA) !== textOf(factsB) && 'project details',
  ].filter((part): part is string => typeof part === 'string');
  return parts.length > 0 ? parts.join(', ') : 'the order of photos';
}
