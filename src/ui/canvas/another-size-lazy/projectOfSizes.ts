import type { ProjectOfSizes } from '@/lib/shell/anotherSizeState';
import type { Document } from '@/model/Document';

import { openSizes } from './updateSizes';

/** The sizes of a picture stay together in one project: a size is saved beside another open one, or gives a new project the picture's name. */
export async function projectOfSizes({ id, name, sizeLink }: Document, projectWith: (documentId: string) => Promise<string | null>): Promise<ProjectOfSizes> {
  const isWhole = (other: Document) => name.startsWith(other.name.replace(/\.[a-z0-9]{2,8}$/iu, '') + ' ');
  // The project of the picture itself goes first, should somebody have moved the sizes apart.
  const others = openSizes(sizeLink?.family).flatMap(({ document }) => (document.id === id ? [] : [document]))
    .sort((a, b) => Number(isWhole(b)) - Number(isWhole(a)));
  let projectId: string | null = null;
  for (const other of others) projectId ??= await projectWith(other.id);
  return { projectId, name: others[0] && isWhole(others[0]) ? others[0].name : name };
}
