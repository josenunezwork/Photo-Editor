import type { Document } from '@/model/Document';

import { photoLayerRevisions, subjectPhotoModelKey, type SubjectPhotoRenderer } from './photoModelKey';

export { subjectPhotoModelKey, type SubjectPhotoRenderer };

export function subjectPhotoContentKey(
  document: Document,
  renderer: SubjectPhotoRenderer,
  selectionIdentity: string | null = null,
): string {
  return `${subjectPhotoModelKey(document, selectionIdentity)}#${photoLayerRevisions(document, renderer)}`;
}
