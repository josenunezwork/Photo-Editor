import type { Command } from '@/state/history';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planCapacitySafeProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import type { Document } from '@/model/Document';
import { useEditorStore, type CompletedDocumentResourceCommandOptions } from '@/state/editorStore';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodPublicationRequest, ProjectMethodUndoRequest } from './projectMethodKeep';
import { applyProjectMethodCandidate, type ProjectMethodResourcePort } from './projectMethodResources';
import { methodJobJson } from './projectMethodPlan';

export interface ProjectMethodPublicationData {
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly projectId: string;
  readonly operationId: string;
  readonly commandId: string;
  readonly priorRef: LibraryDocumentRef;
  readonly nextTileDocumentId: string;
  readonly nextRevision: number;
}
export interface ProjectMethodPhotoContext {
  readonly document: Document;
  readonly renderer: ProjectMethodResourcePort;
  readonly commandOptions?: CompletedDocumentResourceCommandOptions;
  readonly assertActive: () => boolean;
  readonly captureSnapshot: (document: Document) => Promise<{ tileDocumentId: string; estimatedBytes: number; fidelity?: 'editable' | 'flattened' }>;
}
/** The canvas owner supplies the existing named-photo lease; the Job owns publication and resources. */
export interface ProjectMethodLibraryHost extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly withPhoto: <T>(projectId: string, documentRefId: string, run: (context: ProjectMethodPhotoContext) => Promise<T>) => Promise<T>;
  readonly isPhotoOpen: (projectId: string, documentRefId: string) => boolean;
  readonly onProjectChanged: (project: LibraryProject) => void;
  readonly cloudBackupEnabled: (projectId: string) => boolean;
}

/** No implicit capture or head advancement: this adapter is handed only to explicit Keep. */
export function createProjectMethodLibraryPorts(host: ProjectMethodLibraryHost) {
  const liveCommands = new Map<string, { readonly command: Command; readonly documentId: string }>();
  return {
    database: host.database, readSource: host.readSource, getProject: host.getProject,
    async publish(request: ProjectMethodPublicationRequest) {
      if (host.cloudBackupEnabled(request.projectId)) throw new Error('Local method Keep is unavailable while Cloud backup is enabled.');
      return host.withPhoto(request.projectId, request.target.documentRefId, async context => {
        const project = await host.getProject(request.projectId);
        const ref = project?.documents.find(row => row.id === request.target.documentRefId);
        if (!project || !ref || !request.assertCurrent(project) || !context.assertActive()
          || useEditorStore.getState().document !== context.document) throw new Error('The method source changed before Keep.');
        const applied = applyProjectMethodCandidate(request.candidate.candidate, context.document, context.renderer, context.commandOptions);
        if (!applied) throw new Error('Method Keep was refused.');
        let publicationAttempted = false;
        try {
          const saved = await context.captureSnapshot(applied.after);
          if (saved.fidelity !== 'editable' || !context.assertActive() || useEditorStore.getState().document !== applied.after) throw new Error('Editable method capture was refused.');
          const data: ProjectMethodPublicationData = { id: `publication:${request.candidate.jobId}:${request.candidate.ordinal}`,
            jobId: request.candidate.jobId, ordinal: request.candidate.ordinal, projectId: request.projectId, operationId: request.operationId, commandId: request.operationId,
            priorRef: structuredClone(ref), nextTileDocumentId: saved.tileDocumentId, nextRevision: applied.after.revision };
          if (!await host.database.writeMethodPublicationData(data)) throw new Error('Method publication storage was refused.');
          const now = Date.now();
          publicationAttempted = true;
          const changed = await mutateProjectTileReferences(request.projectId, fresh => {
            if (!context.assertActive() || useEditorStore.getState().document !== applied.after || host.cloudBackupEnabled(request.projectId)
              || !request.assertCurrent(fresh)) return null;
            return planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, { ...saved, title: ref.title, width: applied.after.width,
              height: applied.after.height, layerCount: applied.after.layers.length, revision: applied.after.revision }, request.operationId, now,
            MAX_DOCUMENT_VERSIONS, { mode: 'archive-head', expectedHeadTileDocumentId: request.target.headTileDocumentId,
              expectedHeadRevisionAtAdd: request.target.revisionAtAdd, expectedVersionCount: request.target.versionCount }).project;
          }, 'version-eviction', now);
          if (changed.status !== 'changed') { publicationAttempted = false; throw new Error('The project head changed before Keep.'); }
          host.onProjectChanged(changed.project);
          liveCommands.set(request.operationId, { command: applied.command, documentId: applied.after.id });
          return { operationId: request.operationId, commandId: request.operationId, versionId: request.operationId,
            headTileDocumentId: saved.tileDocumentId, priorHeadTileDocumentId: request.target.headTileDocumentId, documentRevision: applied.after.revision };
        } catch (error) {
          // Compensate only a proven non-publication, and only our exact top command. Ambiguous writes require review.
          if (!publicationAttempted && useEditorStore.getState().document === applied.after
            && useEditorStore.getState().history.undoStack.at(-1) === applied.command) useEditorStore.getState().undo();
          throw error;
        }
      });
    },
    async undo(request: ProjectMethodUndoRequest): Promise<boolean> {
      const data = await host.database.readMethodPublicationData(request.receipt.operationId);
      if (!data || data.projectId !== request.projectId || data.nextTileDocumentId !== request.receipt.headTileDocumentId || data.priorRef.id !== request.documentRefId
        || data.commandId !== request.receipt.commandId || host.cloudBackupEnabled(request.projectId)) return false;
      const live = liveCommands.get(request.receipt.operationId);
      const state = useEditorStore.getState();
      if (host.isPhotoOpen(request.projectId, request.documentRefId)
        && (!live || state.document?.id !== live.documentId || state.history.undoStack.at(-1) !== live.command)) return false;
      const now = Date.now();
      const changed = await mutateProjectTileReferences(request.projectId, project => {
        const ref = project.documents.find(row => row.id === request.documentRefId);
        if (project.createdAt !== request.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== data.nextTileDocumentId
          || ref.revisionAtAdd !== data.nextRevision || ref.versions?.length !== (data.priorRef.versions?.length ?? 0) + 1
          || !ref.versions.some(v => v.id === data.operationId && v.tileDocumentId === request.receipt.priorHeadTileDocumentId)
          || host.cloudBackupEnabled(request.projectId)) return null;
        if (live && host.isPhotoOpen(request.projectId, request.documentRefId)
          && (useEditorStore.getState().document?.id !== live.documentId || useEditorStore.getState().history.undoStack.at(-1) !== live.command)) return null;
        // Any metadata change after Keep requires review; restoring an old row must not erase a later rating or note.
        const expectedCurrent = { ...data.priorRef, source: ref.source, width: ref.width, height: ref.height, layerCount: ref.layerCount,
          storageBytes: ref.storageBytes, revisionAtAdd: ref.revisionAtAdd, versions: ref.versions };
        if (methodJobJson(JSON.parse(JSON.stringify(ref))) !== methodJobJson(JSON.parse(JSON.stringify(expectedCurrent)))) return null;
        return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: project.documents.map(row => row.id === ref.id ? data.priorRef : row) };
      }, 'version-eviction', now);
      if (changed.status !== 'changed') return false;
      host.onProjectChanged(changed.project);
      if (live && host.isPhotoOpen(request.projectId, request.documentRefId)) {
        const current = useEditorStore.getState();
        if (current.document?.id !== live.documentId || current.history.undoStack.at(-1) !== live.command) return false;
        current.undo();
        if (useEditorStore.getState().history.redoStack.at(-1) !== live.command) return false;
      }
      liveCommands.delete(request.receipt.operationId);
      return true;
    },
  };
}
