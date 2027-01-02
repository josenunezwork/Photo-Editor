/** Keep, when the bar holds photos of a project: its pictures go back into that project, all else to Downloads. Then it says where each went. */
import { namesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { projectChangesNewestFirst, projectChangeUndone, subscribeProjectChangeRetired } from '@/state/projectUndoStack';
import { unpacked, type PictureResult } from '@/ui/canvas/program-box-lazy/packedPictures';

import { photoOfProject, type HomeProject, type KeptPicture, type MadePicture } from './projectFiles';

const quoted = (names: readonly string[]): string => (names.length === 1 ? `“${names[0]!}”` : namesOf(names, 5)), last = (name: string): string => name.split('/').at(-1)!;
const COPY = {
  versions: (names: readonly string[]) => (names.length === 1 ? `${quoted(names)} has a new version, and the one before is kept.` : `${countNoun(names.length, 'photo')} have a new version each, and the ones before are kept.`),
  photos: (names: readonly string[]) => (names.length === 1 ? `${quoted(names)} is a new photo in this project.` : `${countNoun(names.length, 'new photo')} in this project: ${quoted(names)}.`),
  why: { unsaved: 'has changes that are not saved', changed: 'was changed meanwhile', open: 'is open in another window' },
  beside: (name: string, why: string, made: string) => `“${name}” ${why}, so it stays as it is. The result, made from the photo as it was saved, is a new photo beside it: “${made}”.`,
  downloads: (names: readonly string[]) => `In Downloads: ${namesOf(names, 5)}.`, undo: (steps: number) => (steps > 1 ? 'Undo takes back what is in the project, one Keep at a time.' : 'One Undo takes back what is in the project.'),
} as const;

/** The project all these files are photos of, while it is there. */
export function projectOf(files: readonly File[] | null): HomeProject | null {
  const [first, ...others] = (files ?? []).map(file => photoOfProject(file)?.home ?? null);
  return first && others.every(home => home?.projectId === first.projectId) && useLibraryStore.getState().projects.some(({ deletedAt, id }) => id === first.projectId && deletedAt === undefined) ? first : null;
}

/** Each picture with the photo it is a new version of: a photo with several results gets none of them, for nobody can say which one it should be. */
export function picturesFor(results: readonly ProgramBoxResult[], from: readonly (string | null)[], files: readonly File[]): ReadonlyMap<ProgramBoxResult, MadePicture> {
  const given = new Map(files.map(file => [file.name, file])), pictures = results.flatMap((one, at) => (one.kind === 'picture' ? [{ one, name: from[at] ?? null }] : []));
  return new Map(pictures.map(({ name, one }) => {
    const file = name !== null && pictures.filter(other => other.name === name).length === 1 ? given.get(name) : undefined, photo = file && photoOfProject(file);
    return [one, { title: last(one.name).replace(/\.[a-z0-9]{2,5}$/iu, ''), of: file && photo ? { ref: photo.ref, file } : null, picture: () => pixelsOf(one) }];
  }));
}
async function pixelsOf({ bytes, height, packed, width }: PictureResult): Promise<{ width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }> {
  const read = packed ? await unpacked(packed.file) : { width, height, data: bytes };
  if (!('data' in read)) throw new Error('This picture could not be read.');
  return { width: read.width, height: read.height, data: new Uint8ClampedArray(read.data.buffer as ArrayBuffer, read.data.byteOffset, read.data.byteLength) };
}

interface Kept { readonly made: string; readonly photo: LibraryDocumentRef | null; readonly how: KeptPicture; /** The new photo put into the project, when `how.is === 'photo'`. */ readonly addedId?: string; /** It is not kept any more. */ readonly back: () => void }
/** One press of Keep, and its step in the project's Undo. */
interface Press { readonly projectId: string; step: ProjectChange | null; pictures: Kept[]; readonly knownIds: Set<string> }
function stands({ projectId, step }: Press, { addedId, how, photo }: Kept): boolean {
  if (!step) return true;
  // A step can go back photo by photo, and an Undo can leave some where they are.
  const still = step.kept?.still?.();
  if (how.is === 'version') return still && !(still instanceof Promise) ? still.includes(photo!.id) : !projectChangeUndone(step);
  // A new photo is kept while it lies in the project: one that somebody worked on since stays there when the step goes back, and the step hears of one that is taken out only after the project did.
  if (addedId !== undefined && useLibraryStore.getState().projects.some(({ id }) => id === projectId)) return photoNow(projectId, addedId) !== undefined;
  return !projectChangeUndone(step);
}
const whose = (one: Kept): unknown => (one.how.is === 'version' ? one.photo!.id : one);
const photoNow = (projectId: string, id: string): LibraryDocumentRef | undefined => useLibraryStore.getState().projects.find(one => one.id === projectId)?.documents.find(one => one.id === id);
const stepsOf = (projectId: string): readonly ProjectChange[] => { const project = useLibraryStore.getState().projects.find(({ id }) => id === projectId); return project ? projectChangesNewestFirst(projectId, project.createdAt) : []; };

/** Where each lies by now, across every press of Keep. What the project's Undo takes back is out of it again. */
export class WentWhere {
  private readonly presses: Press[] = [];
  private readonly files: string[] = [];
  /** Each photo as our own Keeps left it. */
  private readonly own = new Map<string, LibraryDocumentRef[]>();
  /** With its photo as it lies there now, where that is our own doing: a version we made is no change of theirs. Any other head stays a change. */
  asWeLeftIt(projectId: string, made: MadePicture): MadePicture {
    const { of } = made, now = of && photoNow(projectId, of.ref.id), head = now && projectPhotoHead(now), ours = of && head ? this.own.get(of.ref.id)?.find(ref => matchesProjectPhotoHead(ref, { tileDocumentId: head.tileDocumentId })) : undefined;
    return of && ours ? { ...made, of: { ...of, ref: ours } } : made;
  }
  /** A press of Keep: `keep` puts its pictures into the project and tells of each by `picture`. */
  async press(projectId: string, keep: () => Promise<void>): Promise<void> {
    const before = stepsOf(projectId), knownIds = new Set(useLibraryStore.getState().projects.find(({ id }) => id === projectId)?.documents.map(({ id }) => id) ?? []), press: Press = { projectId, step: null, pictures: [], knownIds };
    this.presses.push(press);
    // One that breaks off has its step, too.
    try { await keep(); } finally { press.step = stepsOf(projectId).find(one => !before.includes(one) && (one.kept !== undefined || one.field === 'added')) ?? null; }
  }
  /** Told right after it was saved: what lies there now is ours. */
  picture({ of, title }: MadePicture, how: KeptPicture, back: () => void): void {
    const press = this.presses.at(-1)!, now = how.is === 'version' && of ? photoNow(press.projectId, of.ref.id) : undefined;
    if (now) this.own.set(now.id, [...this.own.get(now.id) ?? [], now]);
    const addedId = how.is === 'photo' ? useLibraryStore.getState().projects.find(({ id }) => id === press.projectId)?.documents.find(({ id }) => !press.knownIds.has(id))?.id : undefined;
    if (addedId !== undefined) press.knownIds.add(addedId);
    press.pictures.push({ made: title, photo: now ?? of?.ref ?? null, how, ...(addedId !== undefined ? { addedId } : {}), back });
  }
  file({ name }: ProgramBoxResult): void { this.files.push(last(name)); }
  /** Lets go of all that was taken back since, and names them: a photo that was kept twice is one. */
  takenBack(): readonly unknown[] {
    const back: unknown[] = [];
    for (const press of this.presses) press.pictures = press.pictures.filter((one) => { const isHere = stands(press, one); if (!isHere) { back.push(whose(one)); one.back(); } return isHere; });
    return back;
  }
  /** Empty while nothing is kept. */
  get words(): string {
    const { files } = this, presses = this.presses.filter(one => one.pictures.length > 0), pictures = presses.flatMap(one => one.pictures), versions = [...new Map(pictures.filter(({ how }) => how.is === 'version').map(({ photo }) => [photo!.id, photo!.title])).values()], own = pictures.filter(({ how }) => how.is === 'photo' && !how.why).map(({ made }) => made);
    const beside = pictures.flatMap(({ how, made, photo }) => (how.is === 'photo' && how.why && photo ? [COPY.beside(photo.title, COPY.why[how.why], made)] : []));
    return [...(versions.length ? [COPY.versions(versions)] : []), ...(own.length ? [COPY.photos(own)] : []), ...beside, ...(files.length ? [COPY.downloads(files)] : []), ...(presses.length ? [COPY.undo(presses.length)] : [])].join(' ');
  }
}

/** Hears of every change that Undo could have made to a project. */
export function hearOfUndo(listener: () => void): () => void {
  const stops = [subscribeProjectChangeRetired(listener), useLibraryStore.subscribe((now, was) => { if (now.projects !== was.projects) listener(); })];
  return () => { for (const stop of stops) stop(); };
}
