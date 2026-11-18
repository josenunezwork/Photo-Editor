import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { projectMethodSource } from './projectMethodTypes';
import type { Compositor } from '@/engine/Compositor';
import { disposeHistoryCommands, type Command } from '@/state/history';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS, libraryThumbnailDataUrl, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planCapacitySafeProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import type { Document } from '@/model/Document';
import { useEditorStore, type CompletedDocumentResourceCommandOptions } from '@/state/editorStore';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodPublicationRequest, ProjectMethodUndoRequest } from './projectMethodKeep';
import { applyProjectMethodCandidate, type ProjectMethodResourcePort } from './projectMethodResources';
import { methodJobJson } from './projectMethodPlan';
import { ProjectMethodNotPublishedError } from './projectMethodTypes';

export interface ProjectMethodPublicationData {
  readonly id: string;
  readonly jobId: string;
  readonly ordinal: number;
  readonly projectId: string;
  readonly operationId: string;
  readonly commandId: string;
  readonly priorRef: LibraryDocumentRef;
  readonly priorSourceKind: 'snapshot' | 'handle';
  readonly nextTileDocumentId: string;
  readonly nextRevision: number;
}
export interface ProjectMethodPhotoContext {
  readonly document: Document;
  readonly renderer: ProjectMethodResourcePort & Pick<Compositor, 'readCompositePixelsSrgb'>;
  readonly commandOptions?: CompletedDocumentResourceCommandOptions;
  readonly assertActive: () => boolean;
  readonly captureSnapshot: (document: Document) => Promise<{ tileDocumentId: string; estimatedBytes: number; fidelity?: 'editable' | 'flattened' }>;
  /** The grid shows the kept result; Undo restores the prior thumbnail with the prior row. */
  readonly captureThumbnail?: (document: Document) => Promise<string | null>;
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

/** Older rows can share a ref ID; a Keep or Undo must address exactly one photo or none. */
function uniqueRef(project: LibraryProject | null, id: string): LibraryDocumentRef | undefined {
  const matches = project?.documents.filter(row => row.id === id) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
}
const rowJson = (ref: LibraryDocumentRef) => { const { originalHandle: _handle, ...row } = ref; return methodJobJson(JSON.parse(JSON.stringify(row))); };

/** WebGL can clear RGB under zero alpha on reopen. The stored source retains those bytes under its exact digest. */
function sameVisiblePixels(actual: Uint8Array, stored: Uint8Array): boolean {
  if (actual.length !== stored.length) return false;
  for (let i = 0; i < actual.length; i += 4) {
    const alpha = actual[i + 3];
    if (alpha !== stored[i + 3] || (alpha !== 0
      && (actual[i] !== stored[i] || actual[i + 1] !== stored[i + 1] || actual[i + 2] !== stored[i + 2]))) return false;
  }
  return true;
}

/** No implicit capture or head advancement: this adapter is handed only to explicit Keep. */
export function createProjectMethodLibraryPorts(host: ProjectMethodLibraryHost) {
  const liveCommands = new Map<string, { readonly command: Command; readonly documentId: string }>();
  return {
    database: host.database, readSource: host.readSource, getProject: host.getProject,
    async publish(request: ProjectMethodPublicationRequest) {
      if (host.cloudBackupEnabled(request.projectId)) throw new ProjectMethodNotPublishedError(COPY.cloudBackup);
      let applying = false;
      try {
      return await host.withPhoto(request.projectId, request.target.documentRefId, async context => {
        const project = await host.getProject(request.projectId);
        const ref = uniqueRef(project, request.target.documentRefId);
        if (!project || !ref || !request.assertCurrent(project) || !context.assertActive()
          || useEditorStore.getState().document !== context.document) throw new Error(COPY.changedDuringKeep);
        const source = projectMethodSource(request.target);
        const pixels = context.renderer.readCompositePixelsSrgb(context.document);
        if (pixels.width !== source.width || pixels.height !== source.height) throw new Error(COPY.changedDuringKeep);
        const storedPixels = request.candidate.candidate.source.rgba;
        const sourceMatches = await sha256Bytes(pixels.data) === source.pixelDigest
          || (sameVisiblePixels(pixels.data, storedPixels) && await sha256Bytes(storedPixels) === source.pixelDigest);
        if (!sourceMatches
          || request.target.revisionAtAdd !== null && context.document.revision !== request.target.revisionAtAdd
          || !context.assertActive() || useEditorStore.getState().document !== context.document) throw new Error(COPY.changedDuringKeep);
        if ((ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS) throw new Error(COPY.versionSlotsFull);
        const originalSnapshot = ref.source.kind === 'handle' ? await context.captureSnapshot(context.document) : null;
        if (originalSnapshot && originalSnapshot.fidelity !== 'editable' || !context.assertActive() || useEditorStore.getState().document !== context.document) throw new Error(COPY.captureRefused);
        const priorHeadTileDocumentId = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : originalSnapshot!.tileDocumentId;
        // A new command would retire the person's Redo steps before Keep is known to succeed.
        if (useEditorStore.getState().history.redoStack.length) throw new Error(COPY.redoPending);
        applying = true;
        const applied = applyProjectMethodCandidate(request.candidate.candidate, context.document, context.renderer, context.commandOptions, request.candidate.nativePixels);
        if (!applied) throw new Error(COPY.keepRefused);
        let publicationAttempted = false, markerWritten = false;
        try {
          const saved = await context.captureSnapshot(applied.after);
          if (saved.fidelity !== 'editable' || !context.assertActive() || useEditorStore.getState().document !== applied.after) throw new Error(COPY.captureRefused);
          const thumbnail = await context.captureThumbnail?.(applied.after) ?? null;
          if (!context.assertActive() || useEditorStore.getState().document !== applied.after) throw new Error(COPY.captureRefused);
          // Undo writes the prior row back, so it must carry the prior thumbnail's bytes: the stored record is replaced by Keep.
          const priorThumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
          const sourceProject = await host.getProject(request.projectId);
          if (!sourceProject || !request.assertCurrent(sourceProject)) throw new Error(COPY.changedDuringKeep);
          const currentSource = await host.readSource(sourceProject, ref.id);
          if (methodJobJson(await methodSampleWitness(source.id, currentSource)) !== methodJobJson(source)
            || !context.assertActive() || useEditorStore.getState().document !== applied.after) throw new Error(COPY.changedDuringKeep);
          const { originalHandle: _originalHandle, ...priorRef } = { ...ref, thumbnail: priorThumbnail };
          const data: ProjectMethodPublicationData = { id: `publication:${request.candidate.jobId}:${request.candidate.ordinal}`,
            jobId: request.candidate.jobId, ordinal: request.candidate.ordinal, projectId: request.projectId, operationId: request.operationId, commandId: request.operationId,
            priorRef: ref.source.kind === 'snapshot' ? structuredClone(priorRef) : { ...structuredClone(priorRef), source: { kind: 'snapshot', tileDocumentId: priorHeadTileDocumentId, fidelity: 'editable' } }, priorSourceKind: ref.source.kind === 'handle' ? 'handle' : 'snapshot', nextTileDocumentId: saved.tileDocumentId, nextRevision: applied.after.revision };
          if (!await host.database.writeMethodPublicationData(data)) throw new Error(COPY.publicationStorage);
          markerWritten = true;
          const preimage = rowJson(ref);
          const now = Date.now();
          publicationAttempted = true;
          const changed = await mutateProjectTileReferences(request.projectId, fresh => {
            if (!context.assertActive() || useEditorStore.getState().document !== applied.after || host.cloudBackupEnabled(request.projectId)
              || !request.assertCurrent(fresh)) return null;
            // The receipt above records this exact row; any other change since (a rename, a new thumbnail) refuses.
            const currentRef = uniqueRef(fresh, ref.id);
            if (!currentRef || rowJson(currentRef) !== preimage) return null;
            if (currentRef?.source.kind === 'handle' && originalSnapshot) {
              const nextRef: LibraryDocumentRef = { ...currentRef, ...(thumbnail ? { thumbnail } : {}), originalHandle: currentRef.source.handle,
                source: { kind: 'snapshot', tileDocumentId: saved.tileDocumentId, fidelity: 'editable' },
                storageBytes: saved.estimatedBytes, width: applied.after.width, height: applied.after.height,
                layerCount: applied.after.layers.length, revisionAtAdd: applied.after.revision,
                versions: [...(currentRef.versions ?? []), { id: request.operationId, tileDocumentId: priorHeadTileDocumentId, savedAt: now,
                  estimatedBytes: originalSnapshot.estimatedBytes, fidelity: 'editable', revisionAtSave: context.document.revision,
                  title: currentRef.title, width: currentRef.width, height: currentRef.height, layerCount: currentRef.layerCount }] };
              return { ...fresh, updatedAt: Math.max(now, fresh.updatedAt + 1), documents: fresh.documents.map(row => row.id === ref.id ? nextRef : row) };
            }
            const planned = planCapacitySafeProjectDocumentVersionV1(fresh, ref.id, { ...saved, title: ref.title, width: applied.after.width,
              height: applied.after.height, layerCount: applied.after.layers.length, revision: applied.after.revision }, request.operationId, now,
            MAX_DOCUMENT_VERSIONS, { mode: 'archive-head', expectedHeadTileDocumentId: priorHeadTileDocumentId,
              expectedHeadRevisionAtAdd: request.target.revisionAtAdd, expectedVersionCount: request.target.versionCount }).project;
            return planned && thumbnail ? { ...planned, documents: planned.documents.map(row => row.id === ref.id ? { ...row, thumbnail } : row) } : planned;
          }, 'version-eviction', now);
          if (changed.status !== 'changed') { publicationAttempted = false; throw new Error(COPY.changedDuringKeep); }
          host.onProjectChanged(changed.project);
          liveCommands.set(request.operationId, { command: applied.command, documentId: applied.after.id });
          return { operationId: request.operationId, commandId: request.operationId, versionId: request.operationId,
            headTileDocumentId: saved.tileDocumentId, priorHeadTileDocumentId, documentRevision: applied.after.revision };
        } catch (error) {
          // Compensate only a proven non-publication, and only our exact top command. Ambiguous writes require review.
          if (!publicationAttempted && useEditorStore.getState().document === applied.after
            && useEditorStore.getState().history.undoStack.at(-1) === applied.command) {
            useEditorStore.getState().undo();
            // Undo leaves the refused Keep redoable; the cursor returns to exactly where the person left it.
            const history = useEditorStore.getState().history;
            if (history.redoStack.at(-1) === applied.command) {
              useEditorStore.setState({ history: { ...history, redoStack: history.redoStack.slice(0, -1) } });
              disposeHistoryCommands([applied.command]);
            }
            throw new ProjectMethodNotPublishedError(error instanceof Error ? error.message : COPY.keepRefused, markerWritten);
          }
          throw error;
        }
      });
      } catch (error) {
        // Before the candidate is applied nothing can have changed: the photo could not be borrowed or was not current.
        if (!applying && !(error instanceof ProjectMethodNotPublishedError)) throw new ProjectMethodNotPublishedError(error instanceof Error ? error.message : COPY.keepRefused);
        throw error;
      }
    },
    canUndo(request: ProjectMethodUndoRequest): boolean {
      if (host.cloudBackupEnabled(request.projectId)) return false;
      if (!host.isPhotoOpen(request.projectId, request.documentRefId)) return true;
      const live = liveCommands.get(request.receipt.operationId), state = useEditorStore.getState();
      return !!live && state.document?.id === live.documentId && state.history.undoStack.at(-1) === live.command;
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
        const ref = uniqueRef(project, request.documentRefId);
        if (project.createdAt !== request.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== data.nextTileDocumentId
          || ref.revisionAtAdd !== data.nextRevision || ref.versions?.length !== (data.priorRef.versions?.length ?? 0) + 1
          || !ref.versions.some(v => v.id === data.operationId && v.tileDocumentId === request.receipt.priorHeadTileDocumentId)
          || host.cloudBackupEnabled(request.projectId)) return null;
        if (live && host.isPhotoOpen(request.projectId, request.documentRefId)
          && (useEditorStore.getState().document?.id !== live.documentId || useEditorStore.getState().history.undoStack.at(-1) !== live.command)) return null;
        // Any metadata change after Keep requires review; restoring an old row must not erase a later rating or note.
        const expectedCurrent = { ...data.priorRef, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}), thumbnail: ref.thumbnail, source: ref.source, width: ref.width, height: ref.height, layerCount: ref.layerCount,
          storageBytes: ref.storageBytes, revisionAtAdd: ref.revisionAtAdd, versions: ref.versions };
        if (methodJobJson(JSON.parse(JSON.stringify(ref))) !== methodJobJson(JSON.parse(JSON.stringify(expectedCurrent)))) return null;
        if (data.priorSourceKind === 'handle' && !ref.originalHandle) return null;
        const restoredRef: LibraryDocumentRef = data.priorSourceKind === 'handle' ? { ...data.priorRef, source: { kind: 'handle', handle: ref.originalHandle! } }
          : { ...data.priorRef, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}) };
        return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: project.documents.map(row => row.id === ref.id ? restoredRef : row) };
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
