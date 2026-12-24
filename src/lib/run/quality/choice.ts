/**
 * "Best quality" or "On this Mac only": the person's one answer for a project or folder, and the rule that reads it. The
 * image engine's computer keeps the answer (scripts/quality/choiceStore.ts); no page, project, backup or Look holds a copy.
 */

/**
 * The one switch. Off, no command asks, no page shows the choice, and every paid flag works as it did. Turning it on
 * changes what a batch may send, so it needs its reviews and the owner's word first.
 */
export const QUALITY_CHOICE_ON = false as boolean;

export const QUALITY_LIMIT_DEFAULT_MICROS = 2_000_000;
/** A limit above this is asked for twice, so a slip of the keyboard is not a yes to it. */
export const QUALITY_LIMIT_ASK_TWICE_MICROS = 20_000_000;

/** Who gets a photo, and what of it. Another service or another kind of thing sent is another use, and asks again. */
export interface QualityUse { readonly service: 'google-gemini'; readonly sends: 'whole-photo-1mp' | 'crop-and-mask' }
/** The paid cut-out of `catalogue:release`: one copy of the whole photo, about a megapixel, and a fixed instruction. */
export const PAID_CUTOUT: QualityUse = { service: 'google-gemini', sends: 'whole-photo-1mp' };
/** The clean plates of `catalogue:fix`: a crop around the lettering that comes off, a mask of the same size, and a fixed instruction. */
export const CLEAN_PLATE: QualityUse = { service: 'google-gemini', sends: 'crop-and-mask' };

/** A folder is known by its real path, inode and creation time, so a copy, a renamed or a restored one has no answer. */
export type QualityPlace =
  | { readonly kind: 'folder'; readonly path: string; readonly inode: string; readonly created: string }
  | { readonly kind: 'project'; readonly id: string; readonly created: string };

/** What a yes covers: exactly the kinds of thing sent that the words for that place name (`qualityWords`). No project run sends a crop. */
export const YES_COVERS: Readonly<Record<QualityPlace['kind'], readonly QualityUse['sends'][]>> = {
  folder: [PAID_CUTOUT.sends, CLEAN_PLATE.sends], project: [PAID_CUTOUT.sends],
};

export interface QualityChoice {
  readonly v: 1;
  readonly at: string;
  readonly place: QualityPlace;
  readonly quality: 'best' | 'this-mac';
  readonly service: QualityUse['service'];
  readonly sends: readonly QualityUse['sends'][];
  readonly limitMicros: number;
  /** Digest of the words the person saw (`qualityWordsDigest`). */
  readonly words: string;
}

export type QualityStanding =
  | { readonly standing: 'best'; readonly limitMicros: number; readonly at: string }
  | { readonly standing: 'this-mac'; readonly at: string }
  | { readonly standing: 'none' }
  /** Something is saved and cannot be read. It may have been a no, so nothing may overrule it but a new answer. */
  | { readonly standing: 'unreadable' };

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function parsePlace(value: unknown): QualityPlace | null {
  if (typeof value !== 'object' || value === null) return null;
  const place = value as Record<string, unknown>;
  if (place.kind === 'folder' && text(place.path) && text(place.inode) && text(place.created)) return { kind: 'folder', path: place.path, inode: place.inode, created: place.created };
  return place.kind === 'project' && text(place.id) && text(place.created) ? { kind: 'project', id: place.id, created: place.created } : null;
}

export function parseQualityChoice(value: unknown): QualityChoice | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>, place = parsePlace(row.place);
  return row.v === 1 && place && text(row.at) && Number.isFinite(Date.parse(row.at)) && (row.quality === 'best' || row.quality === 'this-mac')
    && text(row.service) && Array.isArray(row.sends) && row.sends.every(text) && Number.isSafeInteger(row.limitMicros) && (row.limitMicros as number) > 0 && text(row.words)
    ? { ...(row as unknown as QualityChoice), place } : null;
}

export function samePlace(a: QualityPlace, b: QualityPlace): boolean {
  if (a.kind === 'folder' && b.kind === 'folder') return a.path === b.path && a.inode === b.inode && a.created === b.created;
  return a.kind === 'project' && b.kind === 'project' && a.id === b.id && a.created === b.created;
}

/**
 * What a saved answer means now. `null` is no saved answer. A yes holds only for the same place, words, service and kind of
 * thing sent; a no holds whatever the words have become.
 */
export function qualityStanding(saved: unknown, now: { readonly place: QualityPlace; readonly use: QualityUse; readonly words: string }): QualityStanding {
  if (saved === null) return { standing: 'none' };
  const choice = parseQualityChoice(saved);
  if (!choice) return { standing: 'unreadable' };
  if (!samePlace(choice.place, now.place)) return { standing: 'none' };
  if (choice.quality === 'this-mac') return { standing: 'this-mac', at: choice.at };
  return choice.words === now.words && choice.service === now.use.service && choice.sends.includes(now.use.sends)
    ? { standing: 'best', limitMicros: choice.limitMicros, at: choice.at } : { standing: 'none' };
}
