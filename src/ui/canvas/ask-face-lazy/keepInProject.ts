/** Keep, when the bar holds photos of a project: its pictures go back into that project, all else to Downloads. Then it says where each went. */
import { namesOf } from '@/lib/automation/programBox/manyNames';
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { useLibraryStore } from '@/state/libraryStore';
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

/** Where each lies by now, across every press of Keep. */
export class WentWhere {
  private readonly pictures: { readonly made: string; readonly photo: LibraryDocumentRef | null; readonly how: KeptPicture }[] = [];
  private readonly files: string[] = [];
  /** Presses of Keep that put pictures into the project: each is a step of its Undo. */
  private steps = 0; private isNew = false;
  press(): void { this.isNew = true; }
  picture({ of, title }: MadePicture, how: KeptPicture): void { if (this.isNew || this.steps === 0) { this.isNew = false; this.steps += 1; } this.pictures.push({ made: title, photo: of?.ref ?? null, how }); }
  file({ name }: ProgramBoxResult): void { this.files.push(last(name)); }
  /** Empty while nothing is kept. */
  get words(): string {
    const { files, pictures } = this, versions = pictures.filter(({ how }) => how.is === 'version').map(({ photo }) => photo!.title), own = pictures.filter(({ how }) => how.is === 'photo' && !how.why).map(({ made }) => made);
    const beside = pictures.flatMap(({ how, made, photo }) => (how.is === 'photo' && how.why && photo ? [COPY.beside(photo.title, COPY.why[how.why], made)] : []));
    return [...(versions.length ? [COPY.versions(versions)] : []), ...(own.length ? [COPY.photos(own)] : []), ...beside, ...(files.length ? [COPY.downloads(files)] : []), ...(pictures.length ? [COPY.undo(this.steps)] : [])].join(' ');
  }
}
