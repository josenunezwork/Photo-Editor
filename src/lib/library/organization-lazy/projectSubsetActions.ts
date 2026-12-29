import type { LibraryProject } from '@/lib/library/types';
import { productSheetForCopy } from './copiedPhotoProducts';

export interface ProjectSubsetRequest {
  readonly sourceProjectId: string;
  readonly sourceIncarnation: string;
  readonly destinationId: string;
  readonly destinationIncarnation: string;
  readonly name: string;
  readonly members: readonly { readonly sourceId: string; readonly destinationId: string }[];
}
export type ProjectSubsetResult =
  | { status: 'created'; project: LibraryProject }
  | { status: 'refused'; reason: 'source-changed' | 'members-changed' | 'placeholder' | 'destination-exists' | 'invalid-request' };

export interface ProjectSubsetPorts {
  transact: <T>(work: (projects: readonly LibraryProject[], incarnation: (id: string) => string | null,
    insert: (project: LibraryProject, incarnation: string) => LibraryProject) => T) => Promise<T>;
}

/** Membership, source identity and all tile references share the insertion transaction. */
export function createProjectSubset(request: ProjectSubsetRequest, ports: ProjectSubsetPorts): Promise<ProjectSubsetResult> {
  return ports.transact((projects, incarnation, insert): ProjectSubsetResult => {
    if (!request.name.trim() || request.name.length > 256 || !request.members.length
      || request.sourceProjectId === request.destinationId
      || new Set(request.members.map(member => member.sourceId)).size !== request.members.length
      || new Set(request.members.map(member => member.destinationId)).size !== request.members.length) {
      return { status: 'refused', reason: 'invalid-request' };
    }
    const source = projects.find(project => project.id === request.sourceProjectId);
    if (!source || incarnation(source.id) !== request.sourceIncarnation) return { status: 'refused', reason: 'source-changed' };
    if (projects.some(project => project.id === request.destinationId)) return { status: 'refused', reason: 'destination-exists' };
    const selected = new Set(request.members.map(member => member.sourceId));
    const byId = new Map<string, LibraryProject['documents'][number]>();
    for (const document of source.documents) {
      if (!selected.has(document.id)) continue;
      if (byId.has(document.id)) return { status: 'refused', reason: 'members-changed' };
      byId.set(document.id, document);
    }
    const documents: LibraryProject['documents'] = [];
    for (const member of request.members) {
      const document = byId.get(member.sourceId);
      if (!document) return { status: 'refused', reason: 'members-changed' };
      if (document.source.kind === 'placeholder') return { status: 'refused', reason: 'placeholder' };
      documents.push({ ...document, id: member.destinationId });
    }
    const now = Date.now();
    const productSheet = productSheetForCopy(source, documents);
    const project: LibraryProject = { id: request.destinationId, name: request.name.trim(),
      createdAt: now, updatedAt: now, documents, ...(productSheet ? { productSheet } : {}) };
    return { status: 'created', project: insert(project, request.destinationIncarnation) };
  });
}
