import { encodeInWorker } from '@/lib/export/encoderWorker';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROGRAM_BOX_LIMITS } from '@/lib/automation/programBox/programBox';
import { namedApart } from '@/ui/canvas/program-box-lazy/programBoxResults';

/** Photos of a project as files for the bar: a linked one as it lies on the disk, an edited one as it looks now. Null when one of them cannot be read: none is left out without a word. */
export async function projectFiles(photos: readonly LibraryDocumentRef[]): Promise<readonly File[] | null> {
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
  return namedApart(files).files;
}
