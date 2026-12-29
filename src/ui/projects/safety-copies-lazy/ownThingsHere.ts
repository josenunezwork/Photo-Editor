/** Puts what belongs to no project into the safety copies folder, and takes what other computers put there. */
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import { notifyBrandKitsChanged } from '@/lib/library/brandKitColors';
import { createBrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { BRAND_KITS_STORAGE_KEY, readBrandKits, validateBrandKit, type BrandKitLogoRef } from '@/lib/library/brandKitStore';
import { setFavoriteLook, FAVORITE_LOOKS_STORAGE_KEY } from '@/lib/effect/favoriteLooks';
import { mergeOwnList, ownRows, OWN_LISTS, type OwnRow } from '@/lib/library/safetyCopies/ownThings';
import {
  ownPartIsThere, ownThingsDevices, readOwnPart, readOwnThings, storeOwnPart, writeOwnThings, type OwnLogo, type OwnThings, type UnsavedPhoto,
} from '@/lib/library/safetyCopies/ownThingsFolder';
import type { SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { readRecoveryInventory, type StoredSession } from '@/lib/platform/lazySessionRecovery';
import { nameSavedColor } from '@/lib/shell/savedColorNames';
import { getFontShelf, toggleFavoriteFont } from '@/lib/shell/fontShelf';
import { countNoun } from '@/lib/shell/copyFormat';

/** Ids of things that were here once, so that one the person deleted does not come back from another computer's file. */
const KNOWN_KEY = 'gimpshop.safetyCopies.known.v1';
const RECIPES_KEY = 'gimpshop:customAutomationRecipes';
/** A tab that holds a photo brought from another computer; what follows is its id there. */
const MOVED = 'moved-';

const logoStore = createBrandKitLogoStore();

function knownIds(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []);
  } catch { return new Set(); }
}
function rememberIds(ids: Iterable<string>): void {
  const known = knownIds();
  const before = known.size;
  for (const id of ids) known.add(id);
  if (known.size === before) return;
  try { localStorage.setItem(KNOWN_KEY, JSON.stringify([...known])); } catch { /* A deleted thing may then come back once. Nothing is lost. */ }
}
const idIn = (key: string, id: string): string => `${key} ${id}`;
const unsavedKey = ({ id, savedAt }: Pick<UnsavedPhoto, 'id' | 'savedAt'>): string => idIn('unsaved', `${id} ${savedAt.toString()}`);
const listsHere = (): Record<string, string> => Object.fromEntries(OWN_LISTS.flatMap(({ key }) => { const raw = localStorage.getItem(key); return raw === null ? [] : [[key, raw]]; }));

const idOfSession = (session: StoredSession, deviceId: string): string => {
  const tab = (session.tabId ?? 'current').replace(/[^\w.-]/gu, '_');
  return tab.startsWith(MOVED) ? tab.slice(MOVED.length) : `${deviceId}.${tab}`;
};

/** Every unsaved photo, also those open in another window. Null when the browser could not say. */
async function sessionsHere(): Promise<StoredSession[] | null> {
  const read = await readRecoveryInventory({ lockManager: null });
  return read.status === 'read' ? read.sessions : null;
}

/** Copies this computer's own things. Answers what lies in the folder now. */
export async function copyOwnThings(folder: SafetyCopyFolder, deviceId: string): Promise<OwnThings> {
  const { signal } = folder;
  const read = await readOwnThings(folder, deviceId);
  const before = read && typeof read !== 'string' ? read : null;
  const lists = listsHere();
  // A browser that lost its lists must not empty the copy that could give them back.
  if (before && Object.keys(before.lists).length > 0 && Object.keys(lists).length === 0) return before;

  const leftOut: string[] = [];
  const logos: OwnLogo[] = [];
  const kits = readBrandKits();
  for (const kit of kits.status === 'ok' ? kits.kits : []) {
    for (const ref of [kit.logo, kit.logoDark]) {
      if (!ref || logos.some(logo => logo.id === ref.id)) continue;
      const last = before?.logos.find(logo => logo.id === ref.id);
      if (last && await ownPartIsThere(folder, last)) { logos.push(last); continue; }
      const bytes = await logoStore.read(ref);
      if (!bytes) { leftOut.push(`The logo of ${kit.name}`); continue; }
      logos.push({ id: ref.id, width: ref.width, height: ref.height, ...await storeOwnPart(folder, deviceId, bytes, 'png') });
    }
  }

  const unsaved: UnsavedPhoto[] = [];
  const sessions = await sessionsHere();
  if (sessions === null) { unsaved.push(...before?.unsaved ?? []); leftOut.push('Unsaved edits'); }
  for (const session of sessions ?? []) {
    signal?.throwIfAborted();
    const id = idOfSession(session, deviceId);
    const last = before?.unsaved.find(photo => photo.id === id);
    if (last && last.savedAt === session.savedAt && await ownPartIsThere(folder, last)) { unsaved.push(last); continue; }
    const { unsavedPhotoFile } = await import('./unsavedPhotoFile');
    const bytes = await unsavedPhotoFile(session);
    if (!bytes) {
      leftOut.push(`Unsaved edits of ${session.name}`);
      if (last && await ownPartIsThere(folder, last)) unsaved.push(last);
      continue;
    }
    const { name, width, height, layerCount, savedAt } = session;
    unsaved.push({ id, name, width, height, layerCount, savedAt, ...await storeOwnPart(folder, deviceId, bytes, 'gates') });
  }
  const written = await writeOwnThings(folder, { deviceId, lists, logos, unsaved, leftOut });
  rememberIds([...OWN_LISTS.flatMap(({ key, shape }) => (ownRows(lists[key] ?? null, shape) ?? []).map(row => idIn(key, row.id))), ...unsaved.map(unsavedKey)]);
  return written;
}

/** What the file holds, in words: "looks from Adjust: 4", then the unsaved photos. */
export function ownThingsLines({ lists, unsaved }: Pick<OwnThings, 'lists' | 'unsaved'>): string[] {
  return [
    ...OWN_LISTS.flatMap(({ key, label, shape }) => { const count = ownRows(lists[key] ?? null, shape)?.length ?? 0; return count > 0 ? [`${label}: ${count.toString()}`] : []; }),
    ...(unsaved.length > 0 ? [`${countNoun(unsaved.length, 'photo')} with unsaved edits: ${unsaved.map(photo => photo.name).join(', ')}`] : []),
  ].map(line => line.charAt(0).toUpperCase() + line.slice(1));
}

/** The files of the other computers. This one's own counts only where the browser has lost its lists. */
export async function findOwnThings(folder: SafetyCopyFolder, deviceId: string): Promise<{ readonly things: OwnThings[]; readonly unread: number }> {
  const things: OwnThings[] = [];
  let unread = 0;
  const isEmpty = Object.keys(listsHere()).length === 0;
  for (const id of await ownThingsDevices(folder)) {
    if (id === deviceId && !isEmpty) continue;
    const read = await readOwnThings(folder, id);
    if (read && typeof read !== 'string') things.push(read); else if (read) unread += 1;
  }
  return { things: things.sort((a, b) => b.copiedAt - a.copiedAt), unread };
}

export interface OwnThingsBack { readonly came: readonly string[]; readonly stayed: readonly string[] }

const WHY = {
  differs: 'is different here, and the one here stays', deleted: 'was deleted here', full: 'did not fit: the list here is full', refused: 'cannot be used here',
} as const;

function store(key: string, next: string, came: readonly OwnRow[]): void {
  // These three keep their list in memory, so they are changed through what they offer.
  if (key === FAVORITE_LOOKS_STORAGE_KEY) { for (const { id } of came) setFavoriteLook(id, true); return; }
  if (key === 'gimpshop.favoriteFonts.v1') { for (const { id } of came) if (!getFontShelf().favorites.includes(id)) toggleFavoriteFont(id); return; }
  if (key === 'gimpshop.savedColorNames.v1') { for (const { id, name } of came) nameSavedColor(id, name); return; }
  const oldValue = localStorage.getItem(key);
  localStorage.setItem(key, next);
  // The browser tells only the other windows of a change; the lists in this one listen to the same event.
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: next, storageArea: localStorage }));
}

/** Logos first, then the kits that name them: a stop between the two leaves a logo that is swept away later. */
async function withLogos(folder: SafetyCopyFolder, things: OwnThings, raw: string, came: readonly OwnRow[], stayed: string[]): Promise<string> {
  const stored = JSON.parse(raw) as { kits: unknown[] };
  const ids = new Set(came.map(row => row.id));
  for (const [index, value] of stored.kits.entries()) {
    const kit = validateBrandKit(value);
    if (!kit || !ids.has(kit.id)) continue;
    const next: Record<string, unknown> = { ...kit };
    for (const part of ['logo', 'logoDark'] as const) {
      const ref: BrandKitLogoRef | undefined = kit[part];
      if (!ref || await logoStore.read(ref)) continue;
      const logo = things.logos.find(entry => entry.id === ref.id);
      const bytes = logo ? await readOwnPart(folder, logo) : null;
      const saved = bytes ? await logoStore.save(bytes) : null;
      if (saved?.status === 'saved') next[part] = saved.ref;
      else { delete next[part]; stayed.push(`The logo of ${kit.name} could not be read or saved`); }
    }
    stored.kits[index] = next;
  }
  return JSON.stringify(stored);
}

/** Adds what is not here. Nothing here is written over unless the other one says it is newer. */
export async function bringBackOwnThings(folder: SafetyCopyFolder, all: readonly OwnThings[], deviceId: string): Promise<OwnThingsBack> {
  const came = new Map<string, string[]>();
  const stayed: string[] = [];
  const known = knownIds();
  const lost = Object.keys(listsHere()).length === 0;
  const learned: string[] = [];
  for (const things of all) {
    for (const { key, label, shape } of OWN_LISTS) {
      const raw = things.lists[key];
      if (raw === undefined) continue;
      try {
        const merged = mergeOwnList(localStorage.getItem(key), raw, shape, id => !lost && known.has(idIn(key, id)),
          row => key !== RECIPES_KEY || parseAutomationRecipeJson(JSON.stringify(row.value)).recipe !== null);
        for (const { name, why } of merged.stayed) stayed.push(`${name} (${label}) ${WHY[why]}`);
        if (merged.next === null) continue;
        store(key, key === BRAND_KITS_STORAGE_KEY ? await withLogos(folder, things, merged.next, merged.came, stayed) : merged.next, merged.came);
        if (key === BRAND_KITS_STORAGE_KEY) notifyBrandKitsChanged();
        came.set(label, [...came.get(label) ?? [], ...merged.came.map(row => row.name)]);
        learned.push(...merged.came.map(row => idIn(key, row.id)));
      } catch { stayed.push(`${label.charAt(0).toUpperCase()}${label.slice(1)} could not be saved in this browser`); }
    }
    for (const name of things.leftOut) stayed.push(`${name} could not be copied on the other computer`);
  }

  const here = new Map((await sessionsHere() ?? []).map(session => [idOfSession(session, deviceId), session.savedAt]));
  const photos: string[] = [];
  for (const photo of all.flatMap(things => things.unsaved)) {
    if ((here.get(photo.id) ?? -1) >= photo.savedAt) continue;
    if (!lost && known.has(unsavedKey(photo))) { stayed.push(`Unsaved edits of ${photo.name} were here before, and were saved or closed`); continue; }
    if (here.has(photo.id)) { stayed.push(`Unsaved edits of ${photo.name} are different here, and the ones here stay`); continue; }
    const bytes = await readOwnPart(folder, photo);
    const { loadRecoverySession, saveRecoverySession } = await import('@/lib/platform/sessionRecovery');
    const tab = MOVED + photo.id;
    const { name, width, height, layerCount, savedAt } = photo;
    if (bytes) await saveRecoverySession(bytes, { name, width, height, layerCount, savedAt }, tab);
    // Saving is silent about a full browser, so it is read again.
    if (!bytes || (await loadRecoverySession(tab))?.savedAt !== savedAt) { stayed.push(`Unsaved edits of ${name} could not be ${bytes ? 'saved in this browser' : 'read from the copy'}`); continue; }
    here.set(photo.id, savedAt);
    learned.push(unsavedKey(photo));
    photos.push(name);
  }
  rememberIds(learned);
  const lines = [...came].map(([label, names]) => `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${names.join(', ')}`);
  return { came: photos.length > 0 ? [...lines, `Unsaved edits of ${photos.join(', ')}. Projects offers them as unsaved work`] : lines, stayed };
}
