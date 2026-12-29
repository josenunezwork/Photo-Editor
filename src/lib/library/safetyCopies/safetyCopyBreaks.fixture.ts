/**
 * Tries breaks on the safety copies, alone or several together, against one promise: every "Copied" is true; after two quiet
 * rounds the folder holds the last state; an original that is gone keeps its last good copy; no file of the person's or of
 * another device changes; it finishes, and leaves nothing behind.
 *
 * A new way to break something is one row in `BREAKS`; it is then tried with all the others.
 */
import { createHash } from 'node:crypto';
import { vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { copyProject, photoKey, type CopiedProject } from './copyProject';
import { Disk } from './safetyCopyDisk.fixture';
import { copyIsWhole, findSafetyCopyFolder, isWholeCopy, openSafetyCopyFolder, readSafetyCopy, readStoredPhoto, safetyCopyIds, type SafetyCopy, type SeenFiles } from './safetyCopyFolder';

const textOf = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);
const never = () => new Promise<never>(() => undefined);

/** What one device remembers; its windows share it. */
interface Device { readonly id: string; known: CopiedProject | null; seen: SeenFiles }
/** What a device's copy holds: `a` is a photo with layers, `b` a linked original. */
interface Held { readonly a: string | null; readonly b: string | null }
interface PhotoState { readonly a: string; readonly updatedAt: number }

class World {
  readonly disk = new Disk();
  /** The person's own files. */
  readonly own = new Map<string, string>();
  readonly here: Device = { id: 'here', known: null, seen: new Map() };
  readonly there: Device = { id: 'there', known: null, seen: new Map() };
  /** What the other device's last "Copied" was about. */
  theirs: Held | null = null;
  now: PhotoState = { a: 'a1', updatedAt: 10 };
  b = { text: 'b1', date: 1, isLost: false };
  canPack = true;
  isLocked = false;
  isLockedForGood = false;
  canRemember = true;
  /** Somebody deleted or cut files in the folder: a good copy of a lost original may be gone with them. */
  isHarmed = false;
  /** No project file could be read for a while, so only the mark says that the folder is ours, and only the device what is old in it. */
  hadNoProjectFile = false;
  hasForgotten = false;
  away = new Map<string, Uint8Array>();
  readonly wasAway = new Set<string>();
  /** The photo file written last, until the device has remembered it. */
  storing: string | null = null;
  /** Those that a closed window, or a device without room, never remembered. */
  readonly unremembered = new Set<string>();
  /** Marks that the person's own file replaced. */
  readonly marks = new Set<string>();
  /** Every write, removal and note on the device is a step; at one of them the window can close or be stopped. */
  steps = 0;
  closeAt = Infinity;
  stopAt = Infinity;
  wasInterrupted = false;
  clock = 1;
  /** The breaks met a copy that was whole. */
  hadCopy = false;
  readonly wrong = new Set<string>();

  /** The person's file took the mark's place while no copy could be read: nothing says any more that the folder is ours, and a new one is right. */
  get isFolderLost(): boolean { return this.hadNoProjectFile && this.marks.size > 0; }
  putOwn(path: string, text: string): void { this.disk.put(path, text); this.own.set(path, text); }
  copied(part: 'Projects' | 'Photos'): string[] { return [...this.disk.files.keys()].filter(path => path.includes(`/${part}/`) && !this.own.has(path)); }
  /** Changes the files of `part`, or only the one of photo `a`. */
  harm(part: 'Projects' | 'Photos', change: (path: string) => void): void {
    this.isHarmed = true;
    if (part === 'Projects') this.hadNoProjectFile = true;
    const file = this.here.known?.photos.a?.file;
    this.copied(part).filter(path => part === 'Projects' || (file && path.endsWith(file))).forEach(change);
  }
  changeOriginal(text: string, isLost = false): void { this.b = { text, date: this.b.date + 1, isLost }; }
}

interface Break { readonly on: (world: World) => unknown; readonly off?: (world: World) => void }

const unreadable = (part: 'Projects' | 'Photos'): Break => ({
  on: world => { world.hadNoProjectFile ||= part === 'Projects'; world.copied(part).forEach(path => world.disk.unreadable.add(path)); }, off: world => world.disk.unreadable.clear(),
});
const atStep = (word: string, last: number, on: (world: World, step: number) => void, off: (world: World) => void): Record<string, Break> =>
  Object.fromEntries(Array.from({ length: last }, (_, index) => [`${word} at step ${(index + 1).toString()}`, { on: world => on(world, world.steps + index + 1), off } satisfies Break]));

const BREAKS: Readonly<Record<string, Break>> = {
  'photo edited': { on: world => { world.now = { a: `${world.now.a}+`, updatedAt: world.now.updatedAt + 1 }; } },
  'original changed outside': { on: world => world.changeOriginal(`b${(world.b.date + 1).toString()}`) },
  'original emptied': { on: world => world.changeOriginal('', true) },
  'original damaged': { on: world => world.changeOriginal('broken', true) },
  'original locked': { on: world => { world.isLocked = true; }, off: world => { world.isLocked = world.isLockedForGood; } },
  'original locked for good': { on: world => { world.isLocked = true; world.isLockedForGood = true; } },
  'photo cannot be packed': { on: world => { world.canPack = false; }, off: world => { world.canPack = true; } },
  'disk full': { on: world => { world.disk.room = 1; }, off: world => { world.disk.room = Infinity; } },
  'copied photos unreadable': unreadable('Photos'),
  'project file unreadable': unreadable('Projects'),
  'copied photos away': {
    on: world => {
      for (const path of world.copied('Photos')) { world.away.set(path, world.disk.files.get(path)!); world.wasAway.add(path); world.disk.files.delete(path); }
    },
    // Where a stopped write left an empty file meanwhile, the one that comes back takes its place.
    off: world => { for (const [path, bytes] of world.away) if (!world.disk.files.get(path)?.length) world.disk.files.set(path, bytes); world.away.clear(); },
  },
  'copied photo deleted': { on: world => world.harm('Photos', path => { world.disk.files.delete(path); }) },
  'copied photo emptied': { on: world => world.harm('Photos', path => world.disk.put(path, '')) },
  'copied photo changed, same size': { on: world => world.harm('Photos', path => world.disk.put(path, 'x'.repeat(world.disk.files.get(path)!.length))) },
  'project file cut': { on: world => world.harm('Projects', path => world.disk.put(path, textOf(world.disk.files.get(path)).slice(0, 300))) },
  'project file deleted': { on: world => world.harm('Projects', path => { world.disk.files.delete(path); }) },
  "mark replaced by the person's file": { on: world => { for (const path of [...world.disk.files.keys()]) if (path.endsWith('/safety-copies.json') && !world.own.has(path)) { world.marks.add(path); world.putOwn(path, 'my own list, not JSON'); } } },
  'device forgot': { on: world => { world.here.known = null; world.hasForgotten = true; } },
  'list of checked files lost': { on: world => { world.here.seen = new Map(); } },
  'device cannot remember': { on: world => { world.canRemember = false; }, off: world => { world.canRemember = true; } },
  'second device copies': { on: world => copyRound(world, world.there) },
  'second window copies its older state': { on: world => copyRound(world, world.here, { a: 'a1', updatedAt: 10 }) },
  ...atStep('window closed', 6, (world, step) => { world.closeAt = step; }, world => { world.closeAt = Infinity; }),
  ...atStep('second window takes over', 6, (world, step) => { world.stopAt = step; }, world => { world.stopAt = Infinity; }),
};

/** The folder as one window sees it. A closed window goes no step further; a stopped one ends, but the step it is at still lands. */
function windowOn(world: World, onClose: () => void, stop: AbortController) {
  let isClosed = false;
  const step = async () => {
    if (isClosed) await never();
    world.steps += 1;
    world.wasInterrupted ||= world.steps === world.closeAt || world.steps === world.stopAt;
    if (world.steps === world.closeAt) { if (world.storing) world.unremembered.add(world.storing); isClosed = true; onClose(); await never(); }
    if (world.steps === world.stopAt) stop.abort(new DOMException('Stopped.', 'AbortError'));
  };
  const watch = (directory: FileSystemDirectoryHandle): FileSystemDirectoryHandle => ({
    ...directory,
    removeEntry: async (name: string) => { await step(); await directory.removeEntry(name); },
    getDirectoryHandle: async (name: string, options?: FileSystemGetDirectoryOptions) => watch(await directory.getDirectoryHandle(name, options)),
    getFileHandle: async (name: string, options?: FileSystemGetFileOptions) => {
      const file = await directory.getFileHandle(name, options);
      if (options?.create && directory.name === 'Photos') world.storing = name;
      return { ...file, createWritable: async () => { const writer = await file.createWritable!(); return { ...writer, close: async () => { await step(); await writer.close(); } }; } };
    },
  }) as unknown as FileSystemDirectoryHandle;
  return { root: watch(world.disk.directory()), step };
}

function projectOf(world: World, { a, updatedAt }: PhotoState): LibraryProject {
  const photo = { width: 4, height: 3, layerCount: 1, addedAt: 1, thumbnail: null };
  const getFile = async () => { if (world.isLocked) throw new DOMException('Locked.', 'NotAllowedError'); return new File([world.b.text], 'b.jpg', { lastModified: world.b.date }); };
  return { id: 'library-project-1', name: 'Mugs', createdAt: 1, updatedAt, documents: [
    { ...photo, id: 'a', title: 'a', source: { kind: 'snapshot', tileDocumentId: a } },
    { ...photo, id: 'b', title: 'b', source: { kind: 'handle', handle: { kind: 'file', name: 'b.jpg', getFile } } },
  ] } as unknown as LibraryProject;
}

type Said = 'copied' | 'not all' | 'failed' | 'closed';

/** One round of a device, in the order `safetyCopiesStore` works. What it says is held against the folder at once. */
async function copyRound(world: World, device = world.here, state = world.now): Promise<Said> {
  const { disk } = world;
  const project = projectOf(world, state);
  const stop = new AbortController();
  let close!: (said: 'closed') => void;
  const closed = new Promise<'closed'>(resolve => { close = resolve; });
  // Only this device's windows break down; the other one works undisturbed on the same folder.
  const { root, step } = device === world.here ? windowOn(world, () => close('closed'), stop) : { root: disk.directory(), step: async () => undefined };
  const remember = async (row: CopiedProject) => {
    stop.signal.throwIfAborted();
    await step();
    if (device === world.here && !world.canRemember) { if (world.storing) world.unremembered.add(world.storing); throw new Error('No room.'); }
    device.known = row;
    if (device === world.here) world.storing = null;
  };
  const readSnapshot = async (id: string) => {
    if (!world.canPack) return null;
    const last = device.known?.photos.a;
    const path = last && world.copied('Photos').find(name => name.endsWith(last.file));
    if (!world.isFolderLost && path && last.key === photoKey(project.documents[0]!) && textOf(disk.files.get(path)) === id && !disk.unreadable.has(path)) world.wrong.add('packs a photo again that was copied and remembered');
    return new TextEncoder().encode(id);
  };
  const theirFiles = () => world.there.known && JSON.stringify(world.copied('Projects').filter(path => path.includes('_there')).map(path => [path, textOf(disk.files.get(path))]));
  const theirsBefore = theirFiles();
  const work = async (): Promise<Said> => {
    try {
      const folder = await openSafetyCopyFolder(root, 'Read me', stop.signal);
      const { known } = device;
      const stamp = `stamp-${state.updatedAt.toString()}`;
      if (known?.copyId && known.stamp === stamp && known.uncopied.length === 0 && (world.isHarmed || world.away.size > 0) && await copyIsWhole(folder, { ...known, copyId: known.copyId }, device.seen)) {
        const held = await readHeld(world, device);
        if (held?.a == null || held.b == null) world.wrong.add('takes a broken copy for a whole one');
      }
      const next = await copyProject(folder, project, known, stamp, {
        deviceId: device.id, seen: device.seen, remember, details: {}, signal: stop.signal, readSnapshot,
        opens: async file => !(await file.text()).startsWith('broken'), now: () => world.clock += 1,
      });
      if (JSON.stringify(next) !== JSON.stringify(device.known)) await remember(next);
      const held = next.uncopied.length > 0 ? await readHeld(world, device) : null;
      for (const { id, copy } of next.uncopied) if (copy !== 'unread' && (copy === 'kept') !== (held?.[id as keyof Held] != null)) world.wrong.add(`says of an earlier copy that it is ${copy}, and it is not`);
      return next.uncopied.length > 0 ? 'not all' : 'copied';
    } catch { return 'failed'; }
  };
  const said = await Promise.race([work(), closed]);
  if (device === world.here && theirFiles() !== theirsBefore) world.wrong.add("changes another device's file");
  if (said === 'copied') {
    const held = await readHeld(world, device);
    if (held?.a !== state.a || (!world.isLocked && !world.b.isLost && held.b !== world.b.text)) world.wrong.add('says Copied, and it is not');
    if (device === world.there) world.theirs = held;
  }
  return stop.signal.aborted ? copyRound(world, device, state) : said;
}

/** What a person would get back from a device's newest copy, once everything can be read. */
async function readHeld({ disk }: World, device: Device): Promise<Held | null> {
  const unreadableNow = [...disk.unreadable];
  disk.unreadable.clear();
  try {
    const folder = await findSafetyCopyFolder(disk.directory());
    if (!folder) return null;
    let newest: SafetyCopy | null = null;
    for (const id of await safetyCopyIds(folder)) {
      const copy = await readSafetyCopy(folder, id);
      if (isWholeCopy(copy) && copy.deviceId === device.id && copy.copiedAt >= (newest?.copiedAt ?? 0)) newest = copy;
    }
    if (!newest) return null;
    const { photos } = newest;
    const read = async (id: string) => { const photo = photos[id]; const bytes = photo && await readStoredPhoto(folder, photo).catch(() => null); return bytes ? textOf(bytes) : null; };
    return { a: await read('a'), b: await read('b') };
  } finally {
    for (const path of unreadableNow) disk.unreadable.add(path);
  }
}

/** Whoever had a copy still has it, also of an original that is gone. */
async function checkCopies(world: World): Promise<void> {
  if (world.isHarmed || world.isFolderLost) return;
  const held = await readHeld(world, world.here);
  if (world.hadCopy && (held?.a == null || held.b == null)) world.wrong.add('a photo that was copied is in no copy');
  if (world.theirs && JSON.stringify(await readHeld(world, world.there)) !== JSON.stringify(world.theirs)) world.wrong.add("another device's copy is not whole any more");
}

async function checkEnd(world: World, said: Said): Promise<void> {
  const { disk, wrong, b } = world;
  const held = await readHeld(world, world.here);
  if (held?.a !== world.now.a || (!b.isLost && !world.isLocked && held.b !== b.text)) wrong.add('the last state is not in the folder');
  // While an original is locked, it is only known to be as it was copied when nothing else has happened.
  const mayDoubt = world.isLocked && (!world.hadCopy || world.now.updatedAt > 10 || b.date > 1 || world.isHarmed || world.hasForgotten || world.isFolderLost || world.wasInterrupted);
  if (!b.isLost && !mayDoubt && said !== 'copied') wrong.add('never says Copied again');
  if (!world.isFolderLost) {
    const folders = new Set([...disk.files.keys()].filter(path => !world.own.has(path)).map(path => path.split('/')[1]));
    if (folders.size > 1) wrong.add('a second folder');
    const files = world.copied('Projects');
    if (files.length > (world.there.known ? 2 : 1)) wrong.add('a project file too many');
    const named = files.map(path => textOf(disk.files.get(path))).join('');
    const left = world.copied('Photos').filter(path => !named.includes(path.slice(path.lastIndexOf('/') + 1)));
    // Allowed, and harmless, is one earlier state of a photo that nothing says is old any more: it was away when it should have
    // gone, it was stored but could not be remembered, or the folder and the device both forgot.
    const mayStay = (path: string) => world.wasAway.has(path) || [...world.unremembered].some(file => path.endsWith(file)) || (world.hadNoProjectFile && world.hasForgotten);
    if (!left.every(mayStay) || left.length > 2) wrong.add('leaves photo files behind');
  }
  for (const [path, text] of world.own) if (textOf(disk.files.get(path)) !== text) wrong.add("changes the person's own file");
}

export const breakNames = Object.keys(BREAKS);
/** Breaks that stop a window at one of its steps. A round with nothing to copy has no step, so they need an edit beside them. */
export const stopNames = breakNames.filter(name => name.includes(' at step '));
export const edit = ['photo edited', 'original changed outside'];

export interface Run {
  /** The breaks that meet each round. */
  readonly rounds: readonly (readonly string[])[];
  /** The first break meets the very first copy. */
  readonly beforeFirstCopy?: boolean;
  /** The person's own files in the folder, by path. */
  readonly own?: Readonly<Record<string, string>>;
}

/** What went wrong in one run; nothing when the promise was kept. */
async function tryRun({ rounds, beforeFirstCopy = false, own = {} }: Run): Promise<string[]> {
  const world = new World();
  for (const [path, text] of Object.entries(own)) world.putOwn(path, text);
  if (!beforeFirstCopy) world.hadCopy = await copyRound(world) === 'copied';
  for (const names of rounds) {
    for (const name of names) await BREAKS[name]!.on(world);
    const said = await copyRound(world);
    for (const name of names) BREAKS[name]!.off?.(world);
    // A true "Copied" was checked already, and nothing has changed since.
    if (said !== 'copied' || world.theirs || names.some(name => BREAKS[name]!.off)) await checkCopies(world);
  }
  await copyRound(world);
  if (world.there.known) await copyRound(world, world.there);
  await checkEnd(world, await copyRound(world));
  await checkCopies(world);
  return [...world.wrong];
}

/** Every run that broke the promise, with what went wrong. */
export async function tryRuns(runs: readonly Run[]): Promise<string[]> {
  // The same checksums, without a wait for each; and no time limit runs out in here, so none is set. Both only save time.
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_, data) => new Uint8Array(createHash('sha256').update(data as Uint8Array).digest()).buffer);
  vi.stubGlobal('setTimeout', () => 0);
  vi.stubGlobal('clearTimeout', () => undefined);
  try {
    const broken: string[] = [];
    for (const run of runs) for (const wrong of await tryRun(run)) broken.push(`${run.rounds.map(names => names.join(' + ')).join(' > ')}: ${wrong}`);
    return broken;
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
}
