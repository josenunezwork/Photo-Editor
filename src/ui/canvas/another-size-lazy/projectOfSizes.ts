import type { Document } from '@/model/Document';

import { openSizes } from './updateSizes';

/**
 * Where a size goes at its first save: the sizes of a picture stay together in one project. `projectWith` gives the
 * project a photo lies in. Without one yet, the new project is named after the picture itself, not after its square.
 */
export async function projectOfSizes({ id, name, sizeLink }: Document, projectWith: (documentId: string) => Promise<string | null>): Promise<{ readonly name: string; readonly projectId: string | null }> {
  const isWhole = (other: Document) => name.startsWith(other.name.replace(/\.[a-z0-9]{2,8}$/iu, '') + ' ');
  // The project of the picture itself goes first, should somebody have moved the sizes apart.
  const others = openSizes(sizeLink?.family).flatMap(({ document }) => (document.id === id ? [] : [document]))
    .sort((a, b) => Number(isWhole(b)) - Number(isWhole(a)));
  const found = { name: others[0] && isWhole(others[0]) ? others[0].name : name, projectId: null as string | null };
  for (const other of others) found.projectId ??= await projectWith(other.id);
  return found;
}
