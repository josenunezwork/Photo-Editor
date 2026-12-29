/**
 * Where each photo stands with one destination. Pure: rows come from `deliveryStore.ts`, photos from the project.
 *
 * A photo is current when the version now in the project is the version that was written, and the recipe is the one it
 * was written with. The version is the saved picture's own id: every save writes a new one, and restoring an earlier
 * version or undoing puts the earlier id back, so going back to the delivered version is not a change.
 */
import { photoReplacementEpoch } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { isStoredId, isStoredTimestamp, recipeFingerprint, type DestinationProjectKey, type ProjectDestination } from './destination';
import { photoStanding, type PhotoDecisions } from './photoStanding';

export type DeliveryVia = 'folder' | 'zip' | 'downloads';

/** One photo's last proven hand-over to one destination. No file name, folder name or picture is kept. */
export interface DeliveryRow extends DestinationProjectKey {
  readonly v: 1;
  readonly destinationId: string;
  readonly photoId: string;
  /** {@link photoVersionKey} when the export started. */
  readonly version: string;
  /** `recipeFingerprint` when the export started. */
  readonly recipe: string;
  /** When the export started, so a linked file saved while files were being written reads as changed. */
  readonly at: number;
  readonly via: DeliveryVia;
  /** The export's receipt in Activity. */
  readonly receiptId: string;
  /** Exported although no quality brought it under the destination's file-size limit. Absent when under limit or no limit. */
  readonly overCap?: true;
}

/** A person's own answer for one photo and one destination; absent means the usual rule (culled rejects stay out). */
export interface DeliveryChoiceRow extends DestinationProjectKey {
  readonly v: 1;
  readonly destinationId: string;
  readonly photoId: string;
  readonly choice: 'leave-out' | 'include';
  readonly at: number;
}

const VERSION_KEY = /^[shf]:[A-Za-z0-9._:-]{1,200}$/;
const HASH = /^[0-9a-z]{14}$/;

function sharedFields(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return raw.v === 1 && isStoredId(raw.projectId) && isStoredTimestamp(raw.projectCreatedAt) && isStoredId(raw.destinationId)
    && isStoredId(raw.photoId) && isStoredTimestamp(raw.at) ? raw : null;
}

export function parseDeliveryRow(value: unknown): DeliveryRow | null {
  const raw = sharedFields(value);
  if (!raw || typeof raw.version !== 'string' || !VERSION_KEY.test(raw.version) || typeof raw.recipe !== 'string' || !HASH.test(raw.recipe)
    || (raw.via !== 'folder' && raw.via !== 'zip' && raw.via !== 'downloads') || !isStoredId(raw.receiptId)
    || (raw.overCap !== undefined && raw.overCap !== true)) return null;
  const { projectId, projectCreatedAt, destinationId, photoId, version, recipe, at, via, receiptId } = raw as unknown as DeliveryRow;
  return {
    v: 1, projectId, projectCreatedAt, destinationId, photoId, version, recipe, at, via, receiptId,
    ...(raw.overCap === true ? { overCap: true as const } : {}),
  };
}

export function parseDeliveryChoiceRow(value: unknown): DeliveryChoiceRow | null {
  const raw = sharedFields(value);
  if (!raw || (raw.choice !== 'leave-out' && raw.choice !== 'include')) return null;
  const { projectId, projectCreatedAt, destinationId, photoId, choice, at } = raw as unknown as DeliveryChoiceRow;
  return { v: 1, projectId, projectCreatedAt, destinationId, photoId, choice, at };
}

/**
 * The id of the version a photo shows now, or null for a photo whose file is on another device. Saved photos use the
 * saved picture's id. A linked original has no saved picture, so it is known by when it was linked, its revision and
 * its replacement; `destinationDelivery` also takes the file's own time, because another app can save over it.
 */
export function photoVersionKey(ref: Pick<LibraryDocumentRef, 'source' | 'addedAt' | 'revisionAtAdd' | 'replacedSource'>): string | null {
  const { source } = ref;
  if (source.kind === 'snapshot') return `s:${source.tileDocumentId}`;
  if (source.kind === 'placeholder') return null;
  return `${source.kind === 'handle' ? 'h' : 'f'}:${ref.addedAt.toString()}:${(ref.revisionAtAdd ?? 0).toString()}:${photoReplacementEpoch(ref).toString()}`;
}

/** `held`: the destination would need the photo, but it has a result nobody has kept or put back, so it stays out. */
export type DeliveryState = 'current' | 'changed' | 'never' | 'held' | 'left-out';

export interface PhotoDelivery {
  readonly ref: LibraryDocumentRef;
  readonly state: DeliveryState;
  readonly last?: DeliveryRow;
  /** Only on 'changed': the photo itself, the destination's settings, or both. */
  readonly changed?: 'photo' | 'settings' | 'both';
  /** Only on 'left-out': left out of the whole project (Leave Out), left out of this destination, or a culled reject. */
  readonly why?: 'project' | 'choice' | 'reject';
  /** The person chose Use the Original, so what goes out is the photo as it is, not a result. */
  readonly original?: true;
}

export interface DestinationDelivery {
  readonly destination: ProjectDestination;
  /** One entry per photo on this device, in the order given. */
  readonly photos: readonly PhotoDelivery[];
  readonly counts: Readonly<Record<DeliveryState, number>>;
  /** Photos that are 'changed' only because the settings were edited. */
  readonly settingsOnly: number;
  /** Current photos that were exported over the destination's file-size limit. */
  readonly overCap: number;
  readonly lastAt: number | null;
}

/**
 * Rows of other photos (removed from the project) are ignored, and answer again if the photo comes back. `fileTimes` is
 * when each linked file was last written, for those the browser lets this page read.
 */
export function destinationDelivery(
  destination: ProjectDestination,
  documents: readonly LibraryDocumentRef[],
  deliveries: ReadonlyMap<string, DeliveryRow>,
  choices: ReadonlyMap<string, DeliveryChoiceRow>,
  decisions: PhotoDecisions,
  fileTimes?: ReadonlyMap<string, number>,
): DestinationDelivery {
  const here = documents.filter(ref => ref.source.kind !== 'placeholder');
  // As one-click Export does: a project of nothing but rejects has not been culled, so none of them is left out.
  const culled = here.some(ref => ref.flag !== 'reject');
  const recipe = recipeFingerprint(destination.recipe);
  const counts: Record<DeliveryState, number> = { current: 0, changed: 0, never: 0, held: 0, 'left-out': 0 };
  let settingsOnly = 0;
  let overCap = 0;
  let lastAt: number | null = null;
  const photos = here.map((ref): PhotoDelivery => {
    const last = deliveries.get(ref.id);
    if (last && (lastAt === null || last.at > lastAt)) lastAt = last.at;
    const choice = choices.get(ref.id)?.choice;
    const standing = photoStanding(ref.id, decisions);
    const base = { ref, ...(last ? { last } : {}), ...(standing === 'original' ? { original: true as const } : {}) };
    // Leave Out is about the photo, so no destination's Include brings it back.
    if (standing === 'left-out') { counts['left-out'] += 1; return { ...base, state: 'left-out', why: 'project' }; }
    if (choice === 'leave-out' || (choice === undefined && culled && ref.flag === 'reject')) {
      counts['left-out'] += 1;
      return { ...base, state: 'left-out', why: choice ? 'choice' : 'reject' };
    }
    const photo = last !== undefined && (last.version !== photoVersionKey(ref) || (fileTimes?.get(ref.id) ?? 0) > last.at);
    const settings = last !== undefined && last.recipe !== recipe;
    if (last && !photo && !settings) {
      counts.current += 1;
      if (last.overCap) overCap += 1;
      return { ...base, state: 'current' };
    }
    if (standing === 'undecided') { counts.held += 1; return { ...base, state: 'held' }; }
    if (!last) { counts.never += 1; return { ...base, state: 'never' }; }
    counts.changed += 1;
    if (!photo) settingsOnly += 1;
    return { ...base, state: 'changed', changed: photo ? settings ? 'both' : 'photo' : 'settings' };
  });
  return { destination, photos, counts, settingsOnly, overCap, lastAt };
}

/** The photos a destination still needs: changed since they were exported, or never exported. */
export function photosToDeliver(delivery: DestinationDelivery): readonly LibraryDocumentRef[] {
  return delivery.photos.filter(photo => photo.state === 'changed' || photo.state === 'never').map(photo => photo.ref);
}
