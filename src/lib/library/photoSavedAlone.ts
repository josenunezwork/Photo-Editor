import type { LibraryProject } from './types';

/**
 * A photo saved on its own is kept in a project named after it. Beside the photo that project says nothing, so lists
 * that show both show the photo.
 */
export function isPhotoSavedAlone({ documents, name }: Pick<LibraryProject, 'documents' | 'name'>): boolean {
  const title = documents.length === 1 ? documents[0]!.title : '';
  return title !== '' && name.startsWith(title) && /^(?: \(\d+\))?$/u.test(name.slice(title.length));
}
