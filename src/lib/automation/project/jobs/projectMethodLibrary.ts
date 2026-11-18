import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { PROJECT_METHOD_COPY as COPY } from './projectMethodCopy';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { projectMethodPublicationId, projectMethodSource } from './projectMethodTypes';
import type { Compositor } from '@/engine/Compositor';
import { disposeHistoryCommands, type Command, type HistoryState } from '@/state/history';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS, libraryThumbnailDataUrl, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import { planCapacitySafeProjectDocumentVersionV1 } from '@/lib/library/libraryVersionActions';
import { discardFreshProjectDocumentSnapshotV1, ProjectSnapshotCapacityError,
  type AuthoritativeSavedProjectDocumentSnapshot } from '@/lib/library/projectDocuments';
import type { Document } from '@/model/Document';
import { hasPendingRasterCommit, useEditorStore, type DocumentIsolationToken } from '@/state/editorStore';
import type { AutomationJobsDatabase } from './database';
import type { ProjectMethodExecutionPorts } from './projectMethodExecutor';
import type { ProjectMethodPublicationRequest, ProjectMethodUndoRefusal, ProjectMethodUndoRequest } from './projectMethodKeep';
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
  /** A transient photo already has its own strict lock, released by the host. */
  readonly isolationToken?: DocumentIsolationToken;
  readonly revisionAtOpen?: number;
  readonly assertActive: () => boolean;
  readonly captureSnapshot: (document: Document) => Promise<AuthoritativeSavedProjectDocumentSnapshot>;
  /** The grid shows the kept result; Undo restores the prior thumbnail with the prior row. */
  readonly captureThumbnail?: (document: Document) => Promise<string | null>;
}
/** The canvas owner supplies the existing named-photo lease; the Job owns publication and resources. */
export interface ProjectMethodLibraryHost extends ProjectMethodExecutionPorts {
  readonly database: AutomationJobsDatabase;
  readonly getProject: (projectId: string) => Promise<LibraryProject | null>;
  readonly withPhoto: <T>(projectId: string, documentRefId: string, run: (context: ProjectMethodPhotoContext) => Promise<T>) => Promise<T>;
  readonly openPhotoHistory: (projectId: string, documentRefId: string) => { document: Document; history: HistoryState } | null;
  readonly onProjectChanged: (project: LibraryProject) => void;
  readonly cloudBackupEnabled: (projectId: string) => boolean;
}

/** Older rows can share a ref ID; a Keep or Undo must address exactly one photo or none. */
function uniqueRef(project: LibraryProject | null, id: string): LibraryDocumentRef | undefined {
  const matches = project?.documents.filter(row => row.id === id) ?? [];
  return matches.length === 1 ? matches[0] : undefined;
}
const rowJson = (ref: LibraryDocumentRef) => { const { originalHandle: _handle, ...row } = ref; return methodJobJson(JSON.parse(JSON.stringify(row))); };
const isCapacityError = (error: unknown) => error instanceof ProjectSnapshotCapacityError
  || error instanceof Error && error.name === 'QuotaExceededError';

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
  const liveCommands = new Map<string, { readonly command: Command; readonly before: Document }>();
  const undoneCommands = new WeakMap<Command, { readonly operationId: string; readonly before: Document }>();
  const undoRefusal = (request: ProjectMethodUndoRequest, open: ReturnType<ProjectMethodLibraryHost['openPhotoHistory']>,
    isolation?: DocumentIsolationToken): ProjectMethodUndoRefusal | null => {
    if (host.cloudBackupEnabled(request.projectId)) return 'unavailable';
    if (!open) return null;
    const live = liveCommands.get(request.receipt.operationId);
    const state = useEditorStore.getState();
    if (!live || open.document.id !== live.before.id) return 'close-editor';
    if (state.automationDocumentIsolationActive && !isolation
      || open.document === state.document && (state.opacityDraft || state.effectDraft || hasPendingRasterCommit())) return 'editor-busy';
    if (open.document === live.before && open.history.redoStack.at(-1) === live.command) return 'editor-check';
    if (open.document.revision !== request.receipt.documentRevision || open.history.undoStack.at(-1) !== live.command) return 'edited';
    return live.command.spill?.needsHydration() ? 'unavailable' : null;
  };
  return {
    database: host.database, readSource: host.readSource, getProject: host.getProject,
    async publish(request: ProjectMethodPublicationRequest, start: () => Promise<boolean>) {
      if (host.cloudBackupEnabled(request.projectId)) throw new ProjectMethodNotPublishedError(COPY.cloudBackup);
      if (useEditorStore.getState().automationDocumentIsolationActive) throw new ProjectMethodNotPublishedError(COPY.keepRefused, false, true);
      let applying = false;
      let publicationAttempted = false;
      const staged: AuthoritativeSavedProjectDocumentSnapshot[] = [];
      try {
      return await host.withPhoto(request.projectId, request.target.documentRefId, async context => {
        const project = await host.getProject(request.projectId);
        const ref = uniqueRef(project, request.target.documentRefId);
        const changedSource = () => new ProjectMethodNotPublishedError(COPY.changedDuringKeep, false, false, false, !!request.undoneOperationId);
        if (!project || !ref || !request.assertCurrent(project) || !context.assertActive()
          || useEditorStore.getState().document !== context.document) throw changedSource();
        const source = projectMethodSource(request.target);
        const pixels = context.renderer.readCompositePixelsSrgb(context.document);
        if (pixels.width !== source.width || pixels.height !== source.height) throw changedSource();
        const storedPixels = request.candidate.candidate.source.rgba;
        const sourceMatches = await sha256Bytes(pixels.data) === source.pixelDigest
          || (sameVisiblePixels(pixels.data, storedPixels) && await sha256Bytes(storedPixels) === source.pixelDigest);
        const sourceRevision = request.target.revisionAtAdd ?? (request.undoneOperationId ? context.revisionAtOpen : undefined);
        if (!sourceMatches
          || sourceRevision !== undefined && context.document.revision !== sourceRevision
          || !context.assertActive() || useEditorStore.getState().document !== context.document) throw changedSource();
        if ((ref.versions?.length ?? 0) >= MAX_DOCUMENT_VERSIONS) throw new Error(COPY.versionSlotsFull);
        // A new command would retire the person's Redo steps before Keep is known to succeed.
        const editor = useEditorStore.getState();
        const redo = editor.history.redoStack.at(-1);
        const undone = redo && undoneCommands.get(redo);
        const reuse = undone && undone.operationId === request.undoneOperationId && undone.before === context.document
          && !redo.spill?.needsHydration() ? redo : null;
        if (!reuse && redo) throw new Error(COPY.redoPending);
        if (editor.opacityDraft || editor.effectDraft || hasPendingRasterCommit()) throw new Error(COPY.changedDuringKeep);
        let isolation: DocumentIsolationToken;
        try {
          isolation = context.isolationToken ?? editor.acquireDocumentIsolation(context.document.id);
        } catch { throw new ProjectMethodNotPublishedError(COPY.keepRefused, false, true); }
        let expectedDocument = context.document;
        try {
          if (!await start()) throw new Error(COPY.publicationStorage);
          if (!context.assertActive() || useEditorStore.getState().document !== context.document) throw changedSource();
          const capture = async (document: Document) => {
            const snapshot = await context.captureSnapshot(document);
            staged.push(snapshot);
            return snapshot;
          };
          const originalSnapshot = ref.source.kind === 'handle' ? await capture(context.document) : null;
          if (originalSnapshot && originalSnapshot.fidelity !== 'editable' || !context.assertActive() || useEditorStore.getState().document !== context.document) throw new Error(COPY.captureRefused);
          const priorHeadTileDocumentId = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : originalSnapshot!.tileDocumentId;
          applying = true;
          // Only this result's project Undo can authorize reusing its exact History command.
          if (reuse) editor.redo({ token: isolation, command: reuse });
          const applied = reuse ? { after: useEditorStore.getState().document!, command: reuse }
            : applyProjectMethodCandidate(request.candidate.candidate, context.document, context.renderer, { isolationToken: isolation }, request.candidate.nativePixels);
          if (!applied || applied.after === context.document || useEditorStore.getState().history.undoStack.at(-1) !== applied.command) {
            if (useEditorStore.getState().document === context.document) applying = false;
            throw new Error(COPY.keepRefused);
          }
          expectedDocument = applied.after;
          let markerWritten = false;
          const isCurrent = () => {
            const state = useEditorStore.getState();
            return context.assertActive() && state.document === applied.after && state.history.undoStack.at(-1) === applied.command
              && !state.opacityDraft && !state.effectDraft && !hasPendingRasterCommit();
          };
          try {
            const saved = await capture(applied.after);
            if (saved.fidelity !== 'editable' || !isCurrent()) throw new Error(COPY.captureRefused);
            const thumbnail = await context.captureThumbnail?.(applied.after) ?? null;
            if (!isCurrent()) throw new Error(COPY.captureRefused);
            // Undo writes the prior row back, so it must carry the prior thumbnail's bytes: the stored record is replaced by Keep.
            const priorThumbnail = await libraryThumbnailDataUrl(ref.thumbnail);
            const sourceProject = await host.getProject(request.projectId);
            if (!sourceProject || !request.assertCurrent(sourceProject)) throw new Error(COPY.changedDuringKeep);
            const currentSource = await host.readSource(sourceProject, ref.id);
            if (methodJobJson(await methodSampleWitness(source.id, currentSource)) !== methodJobJson(source)
              || !isCurrent()) throw new Error(COPY.changedDuringKeep);
            const { originalHandle: _originalHandle, ...priorRef } = { ...ref, thumbnail: priorThumbnail };
            const data: ProjectMethodPublicationData = { id: projectMethodPublicationId(request.operationId),
              jobId: request.candidate.jobId, ordinal: request.candidate.ordinal, projectId: request.projectId, operationId: request.operationId, commandId: request.operationId,
              priorRef: ref.source.kind === 'snapshot' ? structuredClone(priorRef) : { ...structuredClone(priorRef), source: { kind: 'snapshot', tileDocumentId: priorHeadTileDocumentId, fidelity: 'editable' } }, priorSourceKind: ref.source.kind === 'handle' ? 'handle' : 'snapshot', nextTileDocumentId: saved.tileDocumentId, nextRevision: applied.after.revision };
            if (!await host.database.writeMethodPublicationData(data)) throw new Error(COPY.publicationStorage);
            markerWritten = true;
            const preimage = rowJson(ref);
            const now = Date.now();
            publicationAttempted = true;
            const changed = await mutateProjectTileReferences(request.projectId, fresh => {
              if (!isCurrent() || host.cloudBackupEnabled(request.projectId)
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
            }, 'version-eviction', now, undefined, undefined, committed => { publicationAttempted = committed; });
            if (changed.status !== 'changed') { publicationAttempted = false; throw new Error(COPY.changedDuringKeep); }
            liveCommands.set(request.operationId, { command: applied.command, before: context.document });
            undoneCommands.delete(applied.command);
            host.onProjectChanged(changed.project);
            return { operationId: request.operationId, commandId: request.operationId, versionId: request.operationId,
              headTileDocumentId: saved.tileDocumentId, priorHeadTileDocumentId, documentRevision: applied.after.revision };
          } catch (error) {
            // Compensate only a proven non-publication, and only our exact top command. Ambiguous writes require review.
            if (!publicationAttempted && useEditorStore.getState().document === applied.after
              && useEditorStore.getState().history.undoStack.at(-1) === applied.command) {
              useEditorStore.getState().undo({ token: isolation, command: applied.command });
              if (useEditorStore.getState().document !== context.document) throw error;
              expectedDocument = context.document;
              // Undo leaves the refused Keep redoable; the cursor returns to exactly where the person left it.
              const history = useEditorStore.getState().history;
              if (!reuse && history.redoStack.at(-1) === applied.command) {
                useEditorStore.setState({ history: { ...history, redoStack: history.redoStack.slice(0, -1) } });
                disposeHistoryCommands([applied.command]);
              }
              throw new ProjectMethodNotPublishedError(error instanceof Error ? error.message : COPY.keepRefused, markerWritten, false, isCapacityError(error));
            }
            throw error;
          }
        } finally {
          if (!context.isolationToken) useEditorStore.getState().releaseDocumentIsolation(isolation, () => useEditorStore.getState().document === expectedDocument);
        }
      });
      } catch (error) {
        // Before the candidate is applied nothing can have changed: the photo could not be borrowed or was not current.
        if (!applying && !(error instanceof ProjectMethodNotPublishedError)) throw new ProjectMethodNotPublishedError(error instanceof Error ? error.message : COPY.keepRefused, false, false, isCapacityError(error));
        throw error;
      } finally {
        if (!publicationAttempted) {
          // Only discard snapshots created by this attempt. The repair queue can retry a failed discard.
          for (const snapshot of staged) await discardFreshProjectDocumentSnapshotV1(snapshot).catch(() => undefined);
        }
      }
    },
    async undo(request: ProjectMethodUndoRequest, start: () => Promise<boolean>): Promise<boolean | ProjectMethodUndoRefusal> {
      const data = await host.database.readMethodPublicationData(request.receipt.operationId);
      if (!data || data.projectId !== request.projectId || data.nextTileDocumentId !== request.receipt.headTileDocumentId || data.priorRef.id !== request.documentRefId
        || data.commandId !== request.receipt.commandId || host.cloudBackupEnabled(request.projectId)) return 'unavailable';
      const live = liveCommands.get(request.receipt.operationId);
      const open = () => host.openPhotoHistory(request.projectId, request.documentRefId);
      const original = open();
      const preflight = undoRefusal(request, original);
      if (preflight) return preflight;
      const restore = async (context?: ProjectMethodPhotoContext): Promise<boolean | ProjectMethodUndoRefusal> => {
        const current = open();
        const editor = useEditorStore.getState();
        const blocked = undoRefusal(request, current);
        if (blocked) return blocked;
        let isolation: DocumentIsolationToken | undefined;
        let expectedDocument = editor.document;
        if (original) {
          if (!current || current.document !== editor.document || context && !context.assertActive()) return 'editor-busy';
          try {
            isolation = editor.acquireDocumentIsolation(current.document.id);
          } catch { return 'editor-busy'; }
        } else if (current) return 'editor-busy';
        const release = () => {
          if (!isolation) return;
          const token = isolation;
          isolation = undefined;
          useEditorStore.getState().releaseDocumentIsolation(token, () => useEditorStore.getState().document === expectedDocument);
        };
        let undone = false;
        let committed: boolean | undefined;
        try {
          if (!await start()) return false;
          const now = Date.now();
          let refusal: ProjectMethodUndoRefusal = 'unavailable';
          const changed = await mutateProjectTileReferences(request.projectId, project => {
            const ref = uniqueRef(project, request.documentRefId);
            if (project.createdAt !== request.projectCreatedAt || ref?.source.kind !== 'snapshot' || ref.source.tileDocumentId !== data.nextTileDocumentId
              || ref.revisionAtAdd !== data.nextRevision || ref.versions?.length !== (data.priorRef.versions?.length ?? 0) + 1
              || !ref.versions.some(v => v.id === data.operationId && v.tileDocumentId === request.receipt.priorHeadTileDocumentId)
              || host.cloudBackupEnabled(request.projectId)) return null;
            // Any metadata change after Keep requires review; restoring an old row must not erase a later rating or note.
            const expectedCurrent = { ...data.priorRef, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}), thumbnail: ref.thumbnail, source: ref.source, width: ref.width, height: ref.height, layerCount: ref.layerCount,
              storageBytes: ref.storageBytes, revisionAtAdd: ref.revisionAtAdd, versions: ref.versions };
            if (methodJobJson(JSON.parse(JSON.stringify(ref))) !== methodJobJson(JSON.parse(JSON.stringify(expectedCurrent)))) return null;
            if (data.priorSourceKind === 'handle' && !ref.originalHandle) return null;
            const restoredRef: LibraryDocumentRef = data.priorSourceKind === 'handle' ? { ...data.priorRef, source: { kind: 'handle', handle: ref.originalHandle! } }
              : { ...data.priorRef, ...(ref.originalHandle ? { originalHandle: ref.originalHandle } : {}) };
            const photo = open();
            const denied = undoRefusal(request, photo, isolation);
            if (denied) { refusal = denied; return null; }
            const state = useEditorStore.getState();
            if (current ? photo?.document !== state.document || state.document !== expectedDocument : photo !== null) {
              refusal = 'editor-busy';
              return null;
            }
            if (isolation && live) {
              state.undo({ token: isolation, command: live.command });
              const after = useEditorStore.getState();
              if (after.document !== live.before || after.history.redoStack.at(-1) !== live.command) return null;
              expectedDocument = live.before;
              undone = true;
            }
            return { ...project, updatedAt: Math.max(now, project.updatedAt + 1), documents: project.documents.map(row => row.id === ref.id ? restoredRef : row) };
          }, 'version-eviction', now, undefined, undefined, saved => {
            committed = saved;
            if (!saved && undone && isolation && live) {
              // Keep the lock through the compensating Redo so it cannot consume a person's later edit.
              useEditorStore.getState().redo({ token: isolation, command: live.command });
              const restored = useEditorStore.getState();
              if (restored.document?.id !== live.before.id || restored.document.revision !== request.receipt.documentRevision
                || restored.history.undoStack.at(-1) !== live.command) throw new Error(COPY.uncertainPublication);
              expectedDocument = restored.document;
              undone = false;
            }
            release();
          });
          if (changed.status !== 'changed') return refusal;
          host.onProjectChanged(changed.project);
        } catch (error) {
          if (undone && committed === false) return 'editor-check';
          if (committed === undefined) throw error;
          if (!committed) return 'storage-refused';
        } finally {
          release();
        }
        if (undone && live) undoneCommands.set(live.command, { operationId: request.receipt.operationId, before: live.before });
        liveCommands.delete(request.receipt.operationId);
        return true;
      };
      if (!original || useEditorStore.getState().document === original.document) return restore();
      let entered = false;
      try {
        return await host.withPhoto(request.projectId, request.documentRefId, context => {
          entered = true;
          return restore(context);
        });
      } catch (error) {
        if (entered) throw error;
        return 'editor-busy';
      }
    },
  };
}
