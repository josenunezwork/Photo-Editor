/** What a project keeps for the next photos of the same shop: its groups with their lines, what comes out alike, and what a person corrected. Plain data; whoever holds the project saves it. */
import type { Seen } from './eye';
import type { PhotoGist } from './facts';
import { nearestOf } from './groups';

export interface Correction { readonly photo: string; readonly group: string; /** In the person's words, or what was changed by hand. */ readonly said: string }
export interface KeptGroup { readonly name: string; readonly work: string; readonly line: string; /** A few photos of it, as code saw them: new ones are held against these. */ readonly like: readonly Omit<PhotoGist, 'copy'>[] }
export interface ProjectNote { readonly version: 1; readonly wish: string; readonly project: string; readonly same: string; readonly stay: string; readonly groups: readonly KeptGroup[]; readonly corrections: readonly Correction[] }

/** Photos of each group that are kept, spread over it: more tell no more. */
const LIKE = 6;
export function noteOf(wish: string, seen: Seen, lines: ReadonlyMap<string, string>, gists: ReadonlyMap<string, PhotoGist>, before: ProjectNote | null = null): ProjectNote {
  const groups = seen.groups.flatMap(({ name, photos, work }) => {
    const line = lines.get(name), own = photos.flatMap((photo) => gists.get(photo) ?? []), step = Math.max(1, own.length / LIKE);
    return line && own.length ? [{ name, work, line, like: Array.from({ length: Math.min(LIKE, own.length) }, (_, n) => own[Math.floor(n * step)]!).map(({ copy: _, ...one }) => one) }] : [];
  });
  return { version: 1, wish, project: seen.project, same: seen.same, stay: seen.stay, groups, corrections: before?.corrections ?? [] };
}

/** New photos of the same project by ground, light and size alone: which work each looks like, and which are like nothing that was there. Code does not know a ring from a mug, and a line names its thing: which line a photo takes is said by one look that knows these groups (`askEye` with `kept`). */
export function takeUp(note: ProjectNote, photos: readonly PhotoGist[]): { readonly known: ReadonlyMap<string, KeptGroup>; readonly fresh: readonly string[] } {
  const known = new Map<string, KeptGroup>(), fresh: string[] = [];
  for (const one of photos) {
    const n = nearestOf(one, note.groups.map(({ like }) => like));
    if (n === null) fresh.push(one.name); else known.set(one.name, note.groups[n]!);
  }
  return { known, fresh };
}

/** A person corrected one photo: the others of its group for which the same is offered, never done unasked. */
export function offeredFor(note: ProjectNote, correction: Correction, inGroup: readonly string[]): { readonly note: ProjectNote; readonly others: readonly string[] } {
  return { note: { ...note, corrections: [...note.corrections.filter(({ photo }) => photo !== correction.photo), correction] }, others: inGroup.filter((name) => name !== correction.photo) };
}
