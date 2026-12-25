import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

/**
 * Finds the project that already holds every photo of an incoming folder or drop. It reads only what linked
 * photos already keep (their file handles, or their folder grant and path) and stores nothing. Every doubt answers `null`, which means
 * "make a new project, as before": no handles, a failing comparison, an archived project, or even one photo
 * that is not in the project yet (a partial overlap is never merged or opened as if it were the same folder).
 */
export type FolderMatch = Readonly<{ projectId: string; name: string }>;

type Handles = readonly (FileSystemFileHandle | null | undefined)[];

async function sameEntry(known: FileSystemFileHandle, incoming: FileSystemFileHandle): Promise<boolean> {
  if (known === incoming) return true;
  if (typeof known.isSameEntry !== 'function') return false;
  try {
    return await known.isSameEntry(incoming);
  } catch {
    return false;
  }
}

/** The file a photo was made from: a saved edit keeps it as its original, so an edited photo is still held. */
const fileOf = (doc: LibraryDocumentRef) => (doc.source.kind === 'handle' ? doc.source.handle : doc.originalHandle);
const folderFileOf = (doc: LibraryDocumentRef) => (doc.source.kind === 'folder' ? doc.source : doc.originalFolder);

async function projectHoldsAll(project: LibraryProject, incoming: readonly FileSystemFileHandle[]): Promise<boolean> {
  const byName = new Map<string, FileSystemFileHandle[]>();
  for (const doc of project.documents) {
    const handle = fileOf(doc);
    if (!handle) continue;
    const list = byName.get(handle.name);
    if (list) list.push(handle); else byName.set(handle.name, [handle]);
  }
  if (byName.size === 0) return false;
  for (const handle of incoming) {
    const candidates = byName.get(handle.name);
    if (!candidates) return false;
    let found = false;
    for (const known of candidates) {
      if (await sameEntry(known, handle)) { found = true; break; }
    }
    if (!found) return false;
  }
  return true;
}

/** A picked desktop folder: its grant and the relative paths of the photos it holds. */
export type FolderGrantPhotos = Readonly<{ grantId: string; paths: readonly string[] }>;

/**
 * The project that already links every photo of a picked desktop folder by the same grant and path.
 * The shell hands back the same grant for the same folder, so picking it again finds the project it
 * made. Same rules as {@link findProjectContainingPhotos}: any doubt answers `null`.
 */
export function findProjectLinkingFolder(projects: readonly LibraryProject[], folder: FolderGrantPhotos): FolderMatch | null {
  if (folder.paths.length === 0) return null;
  for (const project of projects) {
    if (project.archivedAt !== undefined || project.deletedAt !== undefined) continue;
    if (project.documents.length < folder.paths.length) continue;
    const linked = new Set<string>();
    for (const doc of project.documents) {
      const file = folderFileOf(doc);
      if (file?.grantId === folder.grantId) linked.add(file.path);
    }
    if (folder.paths.every((path) => linked.has(path))) return { projectId: project.id, name: project.name };
  }
  return null;
}

export async function findProjectContainingPhotos(
  projects: readonly LibraryProject[],
  handles: Handles,
): Promise<FolderMatch | null> {
  try {
    if (handles.length === 0) return null;
    const incoming: FileSystemFileHandle[] = [];
    for (const handle of handles) {
      if (!handle || handle.kind !== 'file') return null;
      incoming.push(handle);
    }
    const names = new Set(incoming.map((handle) => handle.name));
    for (const project of projects) {
      if (project.archivedAt !== undefined || project.deletedAt !== undefined) continue;
      if (project.documents.length < incoming.length) continue;
      // Cheap prefilter on file names before any handle comparison.
      const projectNames = new Set<string>();
      for (const doc of project.documents) {
        const handle = fileOf(doc);
        if (handle) projectNames.add(handle.name);
      }
      if (![...names].every((name) => projectNames.has(name))) continue;
      if (await projectHoldsAll(project, incoming)) return { projectId: project.id, name: project.name };
    }
    return null;
  } catch {
    return null;
  }
}
