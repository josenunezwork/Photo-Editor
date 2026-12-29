import { isRecord } from '@/lib/guards';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { productSheetWithCopies } from './copiedPhotoProducts';

export interface ProjectCollectionChoice {
  readonly id: string;
  readonly name: string;
  readonly count: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly eligible: boolean;
}
export interface ProjectCollectionDestination extends ProjectCollectionChoice {
  readonly incarnation: string;
  readonly documentIds: readonly string[];
}
export interface ProjectCollectionAppendRequest {
  readonly sourceProjectId: string;
  readonly sourceIncarnation: string;
  readonly destination: ProjectCollectionDestination;
  readonly members: readonly { readonly sourceId: string; readonly destinationId: string }[];
}
export type ProjectCollectionAppendResult =
  | { status: 'added'; project: LibraryProject; recovered: boolean }
  | { status: 'refused'; reason: 'invalid-request' | 'source-changed' | 'members-changed' | 'placeholder' | 'destination-changed' | 'cloud-history' | 'native-refused' }
  | { status: 'unconfirmed' };
export interface ProjectCollectionAppendPorts {
  transact: <T>(work: (projects: readonly LibraryProject[], values: readonly unknown[],
    incarnation: (id: string) => string | null, replace: (project: LibraryProject) => LibraryProject | null) => T) => Promise<T>;
  read: (id: string, incarnation: string) => Promise<LibraryProject | null>;
}

function cloudSidecarProjectId(value: unknown): string | null {
  return isRecord(value) && Array.isArray(value.id) && typeof value.id[1] === 'string'
    && typeof value.id[0] === 'string' && value.id[0].startsWith('project-sync-') ? value.id[1] : null;
}
/** Absence of sync metadata alone cannot exclude durable, disabled Cloud consent. */
export function collectionDestinationIsLocal(project: LibraryProject, values: readonly unknown[]): boolean {
  return project.sync === undefined && !values.some(value => cloudSidecarProjectId(value) === project.id);
}
export function projectCollectionChoices(projects: readonly LibraryProject[], values: readonly unknown[], sourceId: string): ProjectCollectionChoice[] {
  const cloudProjects = new Set(values.map(cloudSidecarProjectId));
  return projects.filter(project => project.id !== sourceId && project.deletedAt === undefined).map(project => ({ id: project.id,
    name: project.name, count: project.documents.length, createdAt: project.createdAt,
    updatedAt: project.updatedAt, eligible: project.sync === undefined && !cloudProjects.has(project.id) }));
}

function referenceMetadata(ref: LibraryDocumentRef): string {
  // A copied thumbnail is stored under the destination photo with a new revision, so only its presence is compared.
  return JSON.stringify({ ...ref, thumbnail: ref.thumbnail !== null, source: ref.source.kind === 'handle' ? { kind: 'handle' } : ref.source });
}

/** Recovery proves the exact inserted suffix and native sources; it never repeats a write. */
async function exactAppendWasStored(project: LibraryProject, request: ProjectCollectionAppendRequest, added: readonly LibraryDocumentRef[]): Promise<boolean> {
  const destination = request.destination;
  if (project.createdAt !== destination.createdAt || project.documents.length !== destination.documentIds.length + added.length
    || !destination.documentIds.every((id, index) => project.documents[index]?.id === id)) return false;
  for (let index = 0; index < added.length; index += 1) {
    const expected = added[index];
    const stored = project.documents[destination.documentIds.length + index];
    if (!stored || referenceMetadata(stored) !== referenceMetadata(expected)) return false;
    if (expected.source.kind === 'handle') {
      if (stored.source.kind !== 'handle' || typeof expected.source.handle.isSameEntry !== 'function'
        || !await expected.source.handle.isSameEntry(stored.source.handle)) return false;
    }
  }
  return true;
}

/** All captured members append in one closed transaction, sharing native heads, versions and handles. */
export async function appendProjectCollection(request: ProjectCollectionAppendRequest, ports: ProjectCollectionAppendPorts): Promise<ProjectCollectionAppendResult> {
  let evidence: readonly LibraryDocumentRef[] | null = null;
  try {
    return await ports.transact((projects, values, incarnation, replace): ProjectCollectionAppendResult => {
      const destination = request.destination;
      const requestedSourceIds = new Set(request.members.map(member => member.sourceId));
      const requestedDestinationIds = new Set(request.members.map(member => member.destinationId));
      if (!request.members.length || !destination.eligible || request.sourceProjectId === destination.id
        || requestedSourceIds.size !== request.members.length
        || requestedDestinationIds.size !== request.members.length
        || request.members.some(member => !member.sourceId || !member.destinationId)
        || new Set(destination.documentIds).size !== destination.documentIds.length) return { status: 'refused', reason: 'invalid-request' };
      const source = projects.find(project => project.id === request.sourceProjectId);
      if (!source || incarnation(source.id) !== request.sourceIncarnation) return { status: 'refused', reason: 'source-changed' };
      const target = projects.find(project => project.id === destination.id);
      // Moving a project to Recently deleted leaves its date and photos as they were, so it is asked by itself.
      if (!target || target.deletedAt !== undefined || incarnation(target.id) !== destination.incarnation || target.createdAt !== destination.createdAt
        || target.updatedAt !== destination.updatedAt || target.documents.length !== destination.documentIds.length
        || !destination.documentIds.every((id, index) => target.documents[index]?.id === id)) return { status: 'refused', reason: 'destination-changed' };
      if (!collectionDestinationIsLocal(target, values)) return { status: 'refused', reason: 'cloud-history' };
      for (const project of projects) {
        for (const ref of project.documents) {
          if (requestedDestinationIds.has(ref.id)) return { status: 'refused', reason: 'invalid-request' };
        }
      }
      const added: LibraryDocumentRef[] = [];
      const sourceMembers = new Map<string, LibraryDocumentRef>();
      const duplicateMembers = new Set<string>();
      for (const ref of source.documents) {
        if (!requestedSourceIds.has(ref.id)) continue;
        if (sourceMembers.has(ref.id)) duplicateMembers.add(ref.id);
        sourceMembers.set(ref.id, ref);
      }
      for (const member of request.members) {
        const ref = sourceMembers.get(member.sourceId);
        if (!ref || duplicateMembers.has(member.sourceId)) return { status: 'refused', reason: 'members-changed' };
        if (ref.source.kind === 'placeholder') return { status: 'refused', reason: 'placeholder' };
        added.push({ ...ref, id: member.destinationId });
      }
      evidence = added;
      const productSheet = productSheetWithCopies(target, source, added);
      const next = { ...target, updatedAt: Math.max(Date.now(), target.updatedAt + 1), documents: [...target.documents, ...added],
        ...(productSheet ? { productSheet } : {}) };
      // The project as written names the copied thumbnails under the destination, not the source.
      const written = replace(next);
      if (!written) return { status: 'refused', reason: 'native-refused' };
      return { status: 'added', project: written, recovered: false };
    });
  } catch {
    if (!evidence) return { status: 'unconfirmed' };
    try {
      const project = await ports.read(request.destination.id, request.destination.incarnation);
      if (project && await exactAppendWasStored(project, request, evidence)) return { status: 'added', project, recovered: true };
    } catch { /* Missing source proof leaves attachment unconfirmed. */ }
    return { status: 'unconfirmed' };
  }
}
