/** Puts what belongs to no project into the safety copies folder, and takes what other computers put there. */
import { parseAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import { notifyBrandKitsChanged } from '@/lib/library/brandKitColors';
import { createBrandKitLogoStore } from '@/lib/library/brandKitLogoStore';
import { BRAND_KITS_STORAGE_KEY, readBrandKits, validateBrandKit } from '@/lib/library/brandKitStore';
import { mergeBrandKits } from '@/lib/library/mergeBrandKits';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import { projectIsPinned, readProjectPins, setProjectPinned } from '@/lib/library/projectsHomePrefs';
import type { CopiedProject } from '@/lib/library/safetyCopies/copyProject';
import type { LibraryProject } from '@/lib/library/types';
import { setFavoriteLook, FAVORITE_LOOKS_STORAGE_KEY } from '@/lib/effect/favoriteLooks';
import { mergeOwnList, OWN_LISTS, PROJECT_SETTINGS, someOf, type OwnRow } from '@/lib/library/safetyCopies/ownThings';
import {
  ownPartIsThere, ownThingsDevices, readOwnPart, readOwnThings, storeOwnPart, writeOwnThings,
  type BesideProject, type OwnLogo, type OwnThings, type PhotoOfProject, type UnsavedPhoto,
} from '@/lib/library/safetyCopies/ownThingsFolder';
import type { SafetyCopyFolder } from '@/lib/library/safetyCopies/safetyCopyFolder';
import { BROUGHT_TAB_PREFIX, readRecoveryInventory, type StoredSession } from '@/lib/platform/lazySessionRecovery';
import type { RecoveryProjectLink } from '@/lib/platform/sessionRecovery';
import { storeText } from '@/lib/platform/storedList';
import { nameSavedColor } from '@/lib/shell/savedColorNames';
import { countNoun } from '@/lib/shell/copyFormat';
import { getFontShelf, toggleFavoriteFont } from '@/lib/shell/fontShelf';
import { useLibraryStore } from '@/state/libraryStore';
import { fingerprint, loadPast, partKey, relationOfRow, rememberStates, rowKey, statesOf, unsavedKey } from './ownThingsPast';

const RECIPES_KEY = 'gimpshop:customAutomationRecipes';
/** What follows it is the photo's id on the other computer. */
const MOVED = BROUGHT_TAB_PREFIX;

/** A project of another computer, found again here: for each of its photos the one here, with its file in the folder. */
export interface FoundProject { readonly projectId: string; readonly photos: ReadonlyMap<string, { readonly id: string; readonly file: string | null }> }
export type FoundProjects = ReadonlyMap<string, FoundProject>;

const logoStore = createBrandKitLogoStore();

const listsHere = (): Record<string, string> => Object.fromEntries(OWN_LISTS.flatMap(({ key }) => { const raw = localStorage.getItem(key); return raw === null ? [] : [[key, raw]]; }));
/** The past lies beside the lists. Where it is still here, the person never made such a thing, and nothing was lost. */
const hasLostOwnThings = (): boolean => Object.keys(listsHere()).length === 0 && Object.keys(loadPast()).length === 0;
const projectsHere = (): LibraryProject[] => useLibraryStore.getState().projects.filter(project => project.deletedAt === undefined);

const pinKey = (projectId: string): string => rowKey('pin', projectId);
const PINNED = 'pinned';
/** When a project was last exported is no setting of its own. */
const settingsState = (raw: string): Promise<string> => {
  try { return fingerprint({ ...JSON.parse(raw) as object, at: 0 }); } catch { return fingerprint(raw); }
};

const idOfSession = (session: StoredSession, deviceId: string): string => {
  const tab = (session.tabId ?? 'current').replace(/[^\w.-]/gu, '_');
  return tab.startsWith(MOVED) ? tab.slice(MOVED.length) : `${deviceId}.${tab}`;
};

/** Every unsaved photo, also those open in another window. Null when the browser could not say. */
async function sessionsHere(): Promise<StoredSession[] | null> {
  const read = await readRecoveryInventory({ lockManager: null });
  return read.status === 'read' ? read.sessions : null;
}

/** The project photo that unsaved edits began from, with its file when that is still the state they began from. */
function photoOf({ projectLink }: StoredSession, rows: readonly CopiedProject[]): PhotoOfProject | undefined {
  const project = projectLink && projectsHere().find(({ id }) => id === projectLink.projectId);
  const ref = project?.documents.find(({ id }) => id === projectLink?.refId);
  if (!project || !ref) return undefined;
  const file = rows.find(({ projectId }) => projectId === project.id)?.photos[ref.id]?.file;
  const isSame = projectLink?.head !== undefined && matchesProjectPhotoHead(ref, projectLink.head);
  return { projectId: project.id, project: project.name, refId: ref.id, ...(file && isSame ? { file } : {}) };
}

/** Copies this computer's own things. `rows` is what is known of the projects' copies. Answers what lies in the folder now. */
export async function copyOwnThings(folder: SafetyCopyFolder, deviceId: string, rows: readonly CopiedProject[]): Promise<OwnThings> {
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

  const states = new Map(await statesOf(lists));
  const projects: Record<string, BesideProject> = {};
  const pins = readProjectPins();
  for (const project of projectsHere()) {
    const settings: Record<string, string> = {};
    for (const { start } of PROJECT_SETTINGS) {
      const raw = localStorage.getItem(start + project.id);
      if (raw === null) continue;
      settings[start] = raw;
      states.set(start + project.id, await settingsState(raw));
    }
    const isPinned = projectIsPinned(pins, project);
    if (isPinned) states.set(pinKey(project.id), PINNED);
    if (isPinned || Object.keys(settings).length > 0) projects[project.id] = { name: project.name, ...(isPinned ? { isPinned } : {}), ...(Object.keys(settings).length > 0 ? { settings } : {}) };
  }

  const unsaved: UnsavedPhoto[] = [];
  const sessions = await sessionsHere();
  if (sessions === null) { unsaved.push(...before?.unsaved ?? []); leftOut.push('Unsaved edits'); }
  for (const session of sessions ?? []) {
    signal?.throwIfAborted();
    const id = idOfSession(session, deviceId);
    const last = before?.unsaved.find(photo => photo.id === id);
    const { name, width, height, layerCount, savedAt } = session;
    const photo = photoOf(session, rows);
    const facts = { id, name, width, height, layerCount, savedAt, ...(photo ? { photo } : {}) };
    if (last && last.savedAt === savedAt && await ownPartIsThere(folder, last)) { unsaved.push({ ...facts, file: last.file, bytes: last.bytes }); continue; }
    const { unsavedPhotoFile } = await import('./unsavedPhotoFile');
    const bytes = await unsavedPhotoFile(session);
    if (!bytes) {
      leftOut.push(`Unsaved edits of ${name}`);
      if (last && await ownPartIsThere(folder, last)) unsaved.push(last);
      continue;
    }
    unsaved.push({ ...facts, ...await storeOwnPart(folder, deviceId, bytes, 'gates') });
  }
  // Remembered first: a state that is in the folder and not in the past here would count as changed on both sides.
  rememberStates([...[...states].map(([key, state]) => [key, [state]] as const), ...unsaved.map(photo => [unsavedKey(photo.id), [photo.savedAt.toString()]] as const)]);
  const known = loadPast();
  const past = Object.fromEntries([...states.keys()].flatMap(key => known[key] ? [[key, known[key]]] : []));
  return writeOwnThings(folder, { deviceId, lists, logos, unsaved, past, projects, leftOut });
}

/** The files of the other computers. This one's own counts only where the browser has lost what it had. */
export async function findOwnThings(folder: SafetyCopyFolder, deviceId: string): Promise<{ readonly things: OwnThings[]; readonly unread: number }> {
  const things: OwnThings[] = [];
  let unread = 0;
  const hasLost = hasLostOwnThings();
  for (const id of await ownThingsDevices(folder)) {
    if (id === deviceId && !hasLost) continue;
    const read = await readOwnThings(folder, id);
    if (read && typeof read !== 'string') things.push(read); else if (read) unread += 1;
  }
  return { things: things.sort((a, b) => b.copiedAt - a.copiedAt), unread };
}

export interface OwnThingsBack {
  /** What was not here. */
  readonly came: readonly string[];
  /** What is here and takes over a later state. */
  readonly updated: readonly string[];
  readonly stayed: readonly string[];
}

const WHY = {
  differs: 'is different here, and the one here stays', deleted: 'was deleted here', full: 'did not fit: the list here is full', refused: 'cannot be used here',
} as const;

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function store(key: string, next: string, rows: readonly OwnRow[]): void {
  // These three keep their list in memory, so they are changed through what they offer.
  if (key === FAVORITE_LOOKS_STORAGE_KEY) { for (const { id } of rows) setFavoriteLook(id, true); return; }
  if (key === 'gimpshop.favoriteFonts.v1') { for (const { id } of rows) if (!getFontShelf().favorites.includes(id)) toggleFavoriteFont(id); return; }
  if (key === 'gimpshop.savedColorNames.v1') { for (const { id, name } of rows) nameSavedColor(id, name); return; }
  const oldValue = localStorage.getItem(key);
  if (!storeText(key, next, true)) throw new Error('This browser did not store the list.');
  // The browser tells only the other windows of a change; the lists in this one listen to the same event.
  window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: next, storageArea: localStorage }));
}

/** A kit keeps the id of a logo that could not be read, so any later copy that holds the logo gives it back. */
async function bringLogos(folder: SafetyCopyFolder, all: readonly OwnThings[], stayed: string[]): Promise<void> {
  const kits = readBrandKits();
  let hasNew = false;
  for (const kit of kits.status === 'ok' ? kits.kits : []) {
    for (const ref of [kit.logo, kit.logoDark]) {
      const offered = ref ? all.flatMap(things => things.logos).filter(logo => logo.id === ref.id) : [];
      if (!ref || offered.length === 0 || await logoStore.read(ref)) continue;
      let isSaved = false;
      for (const logo of offered) {
        const bytes: Uint8Array | null = isSaved ? null : await readOwnPart(folder, logo);
        if (bytes) isSaved = (await logoStore.save(bytes, Date.now(), ref.id)).status === 'saved';
      }
      if (isSaved) hasNew = true;
      else stayed.push(`The logo of ${kit.name} could not be read from the copy or saved. A copy that is whole brings it later`);
    }
  }
  if (hasNew) notifyBrandKitsChanged();
}

/** `open` gets the rows in which the other kit has something this one did not take. */
const blendKits = (key: string, relate: (key: string) => ReturnType<typeof relationOfRow>, open: Set<string>) => (mine: unknown, theirs: unknown) => {
  const [ours, other] = key === BRAND_KITS_STORAGE_KEY ? [validateBrandKit(mine), validateBrandKit(theirs)] : [null, null];
  if (!ours || !other) return null;
  const { kit, changed, left, leftParts } = mergeBrandKits(ours, other, part => {
    const relation = relate(partKey(ours.id, part));
    return relation === 'new' || relation === 'deleted' ? 'both' : relation;
  });
  if (leftParts.length > 0) open.add(rowKey(key, ours.id));
  for (const part of leftParts) open.add(partKey(ours.id, part));
  return { value: kit, changed, left };
};

/**
 * Adds what is not here, and what the other computer changed in things that are the same here otherwise. `isTrial` only
 * says what would change, so that the person reads it before pressing.
 */
export async function bringBackOwnThings(
  folder: SafetyCopyFolder, all: readonly OwnThings[], deviceId: string, found: FoundProjects, isTrial = false,
): Promise<OwnThingsBack> {
  const came = new Map<string, string[]>();
  const updated = new Map<string, string[]>();
  const note = (list: Map<string, string[]>, label: string, names: readonly string[]) => { if (names.length > 0) list.set(label, [...new Set([...list.get(label) ?? [], ...names])]); };
  const stayed: string[] = [];
  const lost = hasLostOwnThings();
  const now = listsHere();
  const remember: typeof rememberStates = states => { if (!isTrial) rememberStates(states); };
  // What is here counts with its present state, also when it was never copied anywhere.
  if (!lost) remember([...await statesOf(now)].map(([key, state]) => [key, [state]] as const));

  for (const things of all) {
    const past = things.past ?? {};
    for (const { key, label, shape } of OWN_LISTS) {
      const raw = things.lists[key];
      if (raw === undefined) continue;
      try {
        const [there, here] = [{ states: await statesOf({ [key]: raw }), past }, { states: await statesOf({ [key]: now[key] ?? '' }), past: loadPast() }];
        const relate = (row: string) => { const relation = relationOfRow(row, there, here); return lost && relation === 'deleted' ? 'new' : relation; };
        const open = new Set<string>();
        const merged = mergeOwnList(now[key] ?? null, raw, shape, {
          relationOf: id => relate(rowKey(key, id)), blend: blendKits(key, relate, open),
          admit: row => key !== RECIPES_KEY || parseAutomationRecipeJson(JSON.stringify(row.value)).recipe !== null,
        });
        for (const { name, why, what } of merged.stayed) stayed.push(what ? `${name} (${label}): ${what} there, and the one here stays` : `${name} (${label}) ${WHY[why]}`);
        const taken = [...merged.came, ...merged.updated.map(({ row }) => row)];
        if (merged.next !== null) {
          if (!isTrial) store(key, merged.next, taken);
          now[key] = merged.next;
          if (key === BRAND_KITS_STORAGE_KEY && !isTrial) notifyBrandKitsChanged();
        }
        // A favorite is stored as an id, which says nothing to a person.
        note(came, label, shape.rows === 'words' && merged.came.length > 0 ? [countNoun(merged.came.length, 'entry', 'entries')] : merged.came.map(row => row.name));
        note(updated, label, merged.updated.map(({ row, what }) => what ? `${row.name} (${what})` : row.name));
        const isTaken = new Set(taken.map(row => rowKey(key, row.id)));
        const after = await statesOf({ [key]: now[key] ?? '' });
        // Their state is part of the past here once it was looked through; one that was only named is named again.
        remember([...there.states].flatMap(([row, state]) => {
          const mine = after.get(row);
          const isKnown = mine !== undefined && !open.has(row) && (relate(row) !== 'both' || isTaken.has(row) || [...isTaken].some(kit => row.startsWith(`${kit} `)));
          return isKnown ? [[row, [...past[row] ?? [], state, mine]] as const] : [];
        }));
      } catch { stayed.push(`${capital(label)} could not be saved in this browser`); }
    }
    for (const name of things.leftOut) stayed.push(`${name} could not be copied on the other computer`);
    await bringBesideProjects(things, found, { came: (label, name) => note(came, label, [name]), updated: (label, name) => note(updated, label, [name]), stayed: text => stayed.push(text) }, isTrial);
  }
  const lines = (list: ReadonlyMap<string, readonly string[]>) => [...list].map(([label, names]) => `${capital(label)}: ${names.join(', ')}`);
  if (isTrial) return { came: lines(came), updated: lines(updated), stayed };
  await bringLogos(folder, all, stayed);
  const photos = await bringUnsaved(folder, all, deviceId, found, lost, stayed);
  return { came: [...lines(came), ...photos], updated: lines(updated), stayed };
}

/** Pins and export settings, laid to the same project here. */
async function bringBesideProjects(
  things: OwnThings, found: FoundProjects, tell: { came: (label: string, name: string) => void; updated: (label: string, name: string) => void; stayed: (text: string) => void }, isTrial: boolean,
): Promise<void> {
  for (const [id, { isPinned, settings }] of Object.entries(things.projects ?? {})) {
    const project = projectsHere().find(entry => entry.id === found.get(id)?.projectId);
    if (!project) continue;
    const known = loadPast();
    if (isPinned && !projectIsPinned(readProjectPins(), project) && !known[pinKey(project.id)]) {
      if (isTrial || setProjectPinned(project, true)) tell.came('pinned projects', project.name); else tell.stayed(`${project.name} could not be pinned here`);
      if (!isTrial) rememberStates([[pinKey(project.id), [PINNED]]]);
    }
    for (const { start, label } of PROJECT_SETTINGS) {
      const raw = settings?.[start];
      if (raw === undefined) continue;
      const key = start + project.id;
      const mine = localStorage.getItem(key);
      const state = await settingsState(raw);
      const theirPast = things.past?.[start + id] ?? [];
      const relation = mine === null ? 'new' : relationOfRow(key, { states: new Map([[key, state]]), past: { [key]: theirPast } }, { states: new Map([[key, await settingsState(mine)]]), past: known });
      if (relation === 'both') { tell.stayed(`${capital(label)}: those of ${project.name} are different here, and the ones here stay`); continue; }
      if (relation === 'new' || relation === 'newer') {
        if (!isTrial && !storeText(key, raw, true)) { tell.stayed(`${capital(label)}: those of ${project.name} could not be saved in this browser`); continue; }
        (relation === 'new' ? tell.came : tell.updated)(label, project.name);
        if (!isTrial) rememberStates([[key, [...theirPast, state]]]);
      }
    }
  }
}

/** The link to the project photo here, so that Save goes into it. */
function linkHere(photo: PhotoOfProject | undefined, found: FoundProjects): RecoveryProjectLink | null {
  const place = photo && found.get(photo.projectId);
  const same = photo && place?.photos.get(photo.refId);
  const project = projectsHere().find(({ id }) => id === place?.projectId);
  const ref = project?.documents.find(({ id }) => id === same?.id);
  const head = ref && projectPhotoHead(ref);
  if (!photo || !project || !ref || !head) return null;
  // Another state of the photo is here now: with a head that fits none, Save asks as it does after any change from outside.
  const isBase = photo.file !== undefined && photo.file === same?.file;
  return { projectId: project.id, projectName: project.name, projectCreatedAt: project.createdAt, refId: ref.id, head: isBase ? head : { tileDocumentId: 'elsewhere', revisionAtAdd: null } };
}

async function bringUnsaved(folder: SafetyCopyFolder, all: readonly OwnThings[], deviceId: string, found: FoundProjects, lost: boolean, stayed: string[]): Promise<string[]> {
  const known = loadPast();
  const here = new Map((await sessionsHere() ?? []).map(session => [idOfSession(session, deviceId), session.savedAt]));
  /** By the name of the project here; the empty name holds those that belong to none. */
  const linked = new Map<string, string[]>();
  for (const photo of all.flatMap(things => things.unsaved)) {
    if ((here.get(photo.id) ?? -1) >= photo.savedAt) continue;
    if (!lost && Number(known[unsavedKey(photo.id)]?.[0] ?? -1) >= photo.savedAt) { stayed.push(`Unsaved edits of ${photo.name} were here before, and were saved or closed`); continue; }
    if (here.has(photo.id)) { stayed.push(`Unsaved edits of ${photo.name} are different here, and the ones here stay`); continue; }
    const bytes = await readOwnPart(folder, photo);
    const { loadRecoverySession, saveRecoverySession } = await import('@/lib/platform/sessionRecovery');
    const tab = MOVED + photo.id;
    const { name, width, height, layerCount, savedAt } = photo;
    const projectLink = linkHere(photo.photo, found);
    if (bytes) await saveRecoverySession(bytes, { name, width, height, layerCount, savedAt, ...(projectLink ? { projectLink } : {}) }, tab);
    // Saving is silent about a full browser, so it is read again.
    if (!bytes || (await loadRecoverySession(tab))?.savedAt !== savedAt) { stayed.push(`Unsaved edits of ${name} could not be ${bytes ? 'saved in this browser' : 'read from the copy'}`); continue; }
    here.set(photo.id, savedAt);
    rememberStates([[unsavedKey(photo.id), [savedAt.toString()]]]);
    const project = projectLink?.projectName ?? '';
    linked.set(project, [...linked.get(project) ?? [], name]);
    if (!projectLink && photo.photo) stayed.push(`${photo.photo.project} is not here, so the unsaved edits of ${name} open on their own`);
  }
  return [...linked].map(([project, names]) => `Unsaved edits${project ? ` in ${project}` : ''}: ${someOf(names)}. Projects offers them as unsaved work`);
}
