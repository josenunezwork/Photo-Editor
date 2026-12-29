import { mutateProject, type ProjectMutationResult } from './libraryDb';
import type { ProjectWriteStep } from './projectChangeUndo';
import type { LibraryProject } from './types';

export interface PhotoNameChange { id: string; before: string; after: string }
export interface PhotoRenameRequest { projectId: string; createdAt: number; changes: readonly PhotoNameChange[] }
export interface PhotoNameSource {
  readonly id: string;
  readonly title: string;
  readonly product?: {
    readonly sku?: string;
    readonly handle?: string;
    readonly title?: string;
  };
}

const PHOTO_NAME_TOKEN_RE = /\{(n+|title|sku|handle)\}/g;

export function photoNameChanges(refs: readonly PhotoNameSource[], pattern: string): PhotoNameChange[] {
  const name = pattern.trim();
  if (!name || name.length > 256) return [];
  const changes: PhotoNameChange[] = [];
  for (let index = 0; index < refs.length; index += 1) {
    const ref = refs[index]!;
    const after = name
      .replace(PHOTO_NAME_TOKEN_RE, (_match, token: string) => {
        if (token === 'title') return ref.title;
        if (token === 'sku') return ref.product?.sku ?? '';
        if (token === 'handle') return ref.product?.handle ?? '';
        return String(index + 1).padStart(token.length, '0');
      })
      .slice(0, 256)
      .trim();
    // Every target must produce a non-empty name so the atomic transaction cannot fail after preview.
    if (!after) return [];
    changes.push({ id: ref.id, before: ref.title, after });
  }
  // Name tokens can repeat across photos (shared SKU, same title); refuse rather than give two photos one name.
  if (/\{(?:title|sku|handle)\}/.test(name) && new Set(changes.map(change => change.after)).size !== changes.length) return [];
  return changes;
}

/** One native metadata transaction renames the entire selection or refuses it, including Undo. */
export function renamedProject(project: LibraryProject, request: PhotoRenameRequest, undo = false): LibraryProject | null {
  if (project.id !== request.projectId || project.createdAt !== request.createdAt || request.changes.length === 0
    || new Set(request.changes.map(change => change.id)).size !== request.changes.length) return null;
  const byId = new Map(project.documents.map(ref => [ref.id, ref]));
  for (const change of request.changes) {
    const name = undo ? change.before : change.after;
    if (!name.trim() || name.length > 256 || byId.get(change.id)?.title !== (undo ? change.after : change.before)) return null;
  }
  const names = new Map(request.changes.map(change => [change.id, undo ? change.before : change.after]));
  return { ...project, updatedAt: Math.max(Date.now(), project.updatedAt + 1),
    documents: project.documents.map(ref => names.has(ref.id) ? { ...ref, title: names.get(ref.id)! } : ref) };
}

export function renameProjectPhotos(request: PhotoRenameRequest, step: ProjectWriteStep, undo = false): Promise<ProjectMutationResult> {
  return mutateProject(request.projectId, project => renamedProject(project, request, undo), step);
}
