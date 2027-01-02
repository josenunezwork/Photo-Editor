/** Keep, when the bar holds photos of a project: its pictures go back into that project, all else to Downloads. Then it says where each went. */
import { namesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import { matchesProjectPhotoHead, projectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
import { subscribeKeptPhotoSettled, type KeptPhotoId, type KeptPhotoSettled, type KeptPhotoSettledListener } from '@/state/projectLongStep';
import { unpacked, type PictureResult } from '@/ui/canvas/program-box-lazy/packedPictures';

import { photoOfProject, type HomeProject, type KeptPicture, type MadePicture } from './projectFiles';

const quoted = (names: readonly string[]): string => (names.length === 1 ? `“${names[0]!}”` : namesOf(names, 5)), last = (name: string): string => name.split('/').at(-1)!;
const COPY = {
  versions: (names: readonly string[]) => (names.length === 1 ? `${quoted(names)} has a new version, and the one before is kept.` : `${countNoun(names.length, 'photo')} have a new version each, and the ones before are kept.`),
  photos: (names: readonly string[]) => (names.length === 1 ? `${quoted(names)} is a new photo in this project.` : `${countNoun(names.length, 'new photo')} in this project: ${quoted(names)}.`),
  why: { unsaved: 'has changes that are not saved', changed: 'was changed meanwhile', open: 'is open in another window' },
  beside: (name: string, why: string, made: string) => `“${name}” ${why}, so it stays as it is. The result, made from the photo as it was saved, is a new photo beside it: “${made}”.`,
  stayed: (names: readonly string[]) => (names.length === 1 ? `${quoted(names)} was changed since, so it stays as it is.` : `${quoted(names)} were changed since, so they stay as they are.`),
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

interface Kept { readonly made: string; readonly photo: LibraryDocumentRef | null; readonly how: KeptPicture; /** The project photo id and stored version id written by Keep. */ readonly id: string; readonly tile: string; /** Settled by Undo as changed since: stays kept and is no longer undoable. */ stayed?: true; /** It is not kept any more. */ readonly back: () => void }
/** One press of Keep. */
interface Press { readonly projectId: string; pictures: Kept[] }
const whose = (one: Kept): unknown => (one.how.is === 'version' ? one.photo!.id : one);
const photoNow = (projectId: string, id: string): LibraryDocumentRef | undefined => useLibraryStore.getState().projects.find(one => one.id === projectId)?.documents.find(one => one.id === id);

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
    this.presses.push({ projectId, pictures: [] });
    await keep();
  }
  /** Told right after it was saved: what lies there now is ours. */
  picture({ of, title }: MadePicture, how: KeptPicture, saved: KeptPhotoId, back: () => void): void {
    const press = this.presses.at(-1)!, now = how.is === 'version' && of ? photoNow(press.projectId, of.ref.id) : undefined;
    if (now) this.own.set(now.id, [...this.own.get(now.id) ?? [], now]);
    press.pictures.push({ made: title, photo: now ?? of?.ref ?? null, how, id: saved.id, tile: saved.tile, back });
  }
  file({ name }: ProgramBoxResult): void { this.files.push(last(name)); }
  /** Applies one settled Undo outcome for a kept photo. Returns what was taken back, and whether any photo newly stayed because it changed since. */
  settle(projectId: string, refId: string, tile: string | undefined, outcome: KeptPhotoSettled): { readonly takenBack: readonly unknown[]; readonly stayed: boolean } {
    const takenBack: unknown[] = [];
    let stayed = false;
    const matches = (one: Kept): boolean => one.id === refId && (tile === undefined || one.tile === tile);
    for (const press of this.presses) {
      if (press.projectId !== projectId) continue;
      if (outcome === 'undone') {
        press.pictures = press.pictures.filter((one) => {
          if (!matches(one)) return true;
          takenBack.push(whose(one));
          one.back();
          return false;
        });
      } else {
        press.pictures = press.pictures.filter((one) => {
          if (one.stayed || !matches(one)) return true;
          // Superseded by a newer Keep on this same sheet: not a change outside it.
          if (one.how.is === 'version' && this.presses.some(other => other.projectId === projectId && other.pictures.some(entry => entry !== one && !entry.stayed && entry.how.is === 'version' && entry.id === one.id))) return false;
          one.stayed = true;
          stayed = true;
          return true;
        });
      }
    }
    return { takenBack, stayed };
  }
  /** Every photo currently kept and still undoable, across every press of Keep. */
  kept(): readonly KeptPhotoId[] {
    return this.presses.flatMap(one => one.pictures.flatMap(entry => (entry.stayed ? [] : [{ id: entry.id, tile: entry.tile }])));
  }
  /** Empty while nothing is kept. */
  get words(): string {
    const { files } = this, pictures = this.presses.flatMap(one => one.pictures), active = pictures.filter(one => !one.stayed);
    const activeIds = new Set(active.flatMap(({ photo }) => (photo ? [photo.id] : [])));
    const versions = [...new Map(active.filter(({ how }) => how.is === 'version').map(({ photo }) => [photo!.id, photo!.title])).values()];
    const own = active.filter(({ how }) => how.is === 'photo' && !how.why).map(({ made }) => made);
    const beside = active.flatMap(({ how, made, photo }) => (how.is === 'photo' && how.why && photo ? [COPY.beside(photo.title, COPY.why[how.why], made)] : []));
    const stayed = [...new Set(pictures.filter(one => one.stayed && !(one.photo && activeIds.has(one.photo.id))).map(({ how, made, photo }) => (how.is === 'version' ? photo!.title : made)))];
    const undoable = this.presses.filter(one => one.pictures.some(entry => !entry.stayed));
    return [...(versions.length ? [COPY.versions(versions)] : []), ...(own.length ? [COPY.photos(own)] : []), ...beside, ...(stayed.length ? [COPY.stayed(stayed)] : []), ...(files.length ? [COPY.downloads(files)] : []), ...(undoable.length ? [COPY.undo(undoable.length)] : [])].join(' ');
  }
}

/** Hears of every kept photo settled by Undo. */
export function hearOfUndo(listener: KeptPhotoSettledListener): () => void {
  return subscribeKeptPhotoSettled(listener);
}
