import { encodeInWorker } from '@/lib/export/encoderWorker';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import type { KeptPhotoId } from '@/state/projectLongStep';
import { namedApart } from '@/ui/canvas/program-box-lazy/programBoxResults';

/** `of`: the photo it is a new version of, as it was when it was sent, and the file that was sent for it. Null: it belongs to no single photo. */
export interface MadePicture { readonly title: string; readonly of: { readonly ref: LibraryDocumentRef; readonly file: File } | null; readonly picture: () => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8ClampedArray<ArrayBuffer> }> }
export type KeptPicture = { readonly is: 'version' } | { readonly is: 'photo'; /** Why it did not become a version of its photo. */ readonly why?: 'unsaved' | 'changed' | 'open' };
/** `keep` puts pictures into it: Ask hands it over with the photos, for the editor knows nothing of Ask's own ways. */
export interface HomeProject { readonly projectId: string; readonly keep: (projectId: string, made: readonly MadePicture[], words: string, signal: AbortSignal, onPicture: (at: number) => void, tell: (at: number, how: KeptPicture, saved: KeptPhotoId) => void) => Promise<void> }
/** The photo of a project that a file for the bar was made from, as it was then. */
export interface PhotoOfProject { readonly home: HomeProject; readonly ref: LibraryDocumentRef }
const madeFrom = new WeakMap<File, PhotoOfProject>();
export const photoOfProject = (file: File): PhotoOfProject | null => madeFrom.get(file) ?? null;

/** Photos of a project as files for the bar: a linked one as it lies on the disk, an edited one as it looks now. Null when one of them cannot be read: none is left out without a word. */
export async function projectFiles(photos: readonly LibraryDocumentRef[], home: HomeProject): Promise<readonly File[] | null> {
  if (photos.length === 0 || photos.length > PROGRAM_BOX_LIMITS.files) return null;
  const files: File[] = [];
  for (const photo of photos) {
    if (photo.source.kind !== 'snapshot') {
      const read = await readLinkedFile(photo.source, { mustBe: photo, prompt: false });
      if (!read.ok) return null;
      files.push(read.file);
      continue;
    }
    const looks = await (await loadProjectDocuments()).loadProjectDocumentComposite(photo.source.tileDocumentId);
    if (!looks) return null;
    files.push(new File([await encodeInWorker(looks, { format: 'png' })], `${photo.title.replace(/\.[a-z0-9]{2,5}$/iu, '')}.png`, { type: 'image/png' }));
  }
  const apart = namedApart(files).files;
  for (const [at, file] of apart.entries()) madeFrom.set(file, { home, ref: photos[at]! });
  return apart;
}
