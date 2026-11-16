import { loadProjectStrict, readProjectIncarnationV1, restoreProjectDocumentVersion } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { photoNameChanges, renameProjectPhotos, type PhotoRenameRequest } from '@/lib/library/projectPhotoNames';
import { automationProjectExportNames } from './automationProjectExportNames';
import { automationSourceImageFileFromDataUrl } from '@/lib/automation/recipe/sourceImage';
import { materializeProjectDocuments, withAutomationRuntimeSession } from '@/lib/automation/recipe/runtime';
import { parseProjectManagementRequest, type ProjectManagementCommand, type ProjectManagementPanelCommand, type ProjectManagementRequests } from '@/lib/automation/recipe/projectManagement';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos, projectPhotoDateError } from '@/ui/projects/projectPhotoQueryModel';
import { sortDocuments } from '@/ui/projects/browserModel';
import { ensureLibraryHydrated } from './automationProjectCommands';

export interface ProjectPhotoSummary {
  id: string; displayName: string; width: number; height: number; rating: number | null;
  flag: 'pick' | 'reject' | null; edited: boolean; versionsCount: number;
  source: LibraryDocumentRef['source']['kind']; thumbnail?: string | null;
}
export interface ProjectManagementResult {
  projectId: string;
  job?: { id: string; status: string; items: { documentId: string; status: string }[] };
  documents?: ProjectPhotoSummary[]; total?: number; nextOffset?: number | null;
  documentIds?: string[]; added?: string[]; skipped?: { name: string; reason: string }[];
  undoToken?: string; status?: string; name?: string;
  brief?: LibraryProject['brief'] | null;
  versions?: { id: string; savedAt: number; revision: number; title: string | null; width: number | null; height: number | null; fidelity: string | null }[];
  files?: { documentId: string; fileName: string; status: 'download-requested' }[];
  failed?: { documentId: string; reason: string }[];
}

const renames = new Map<string, PhotoRenameRequest>();

/** Read current durable membership; a stale hydrated cache must never authorize a different project. */
async function requireProject(projectId: string, deletedAllowed = false): Promise<LibraryProject> {
  await ensureLibraryHydrated();
  const project = await loadProjectStrict(projectId);
  if (!project) throw new Error('Library project was not found.');
  if (!deletedAllowed && project.deletedAt !== undefined) throw new Error('Restore the project from Recently deleted first.');
  useLibraryStore.getState().applySyncProjectPostimage(project);
  return project;
}

export function requireProjectDocuments(project: LibraryProject, ids: readonly string[]): LibraryDocumentRef[] {
  const selected = new Set(ids);
  const refs = project.documents.filter(ref => selected.has(ref.id));
  if (refs.length !== ids.length) throw new Error('A requested document was not found in this project.');
  return refs;
}

function summary(ref: LibraryDocumentRef, projectId: string, thumbnails = false): ProjectPhotoSummary {
  const live = useEditorStore.getState().document;
  const link = live ? getProjectDocumentLink(live.id) : null;
  return { id: ref.id, displayName: ref.title, width: ref.width, height: ref.height,
    rating: ref.rating ?? null, flag: ref.flag ?? null, source: ref.source.kind,
    edited: (ref.versions?.length ?? 0) > 0 || (ref.revisionAtAdd ?? 0) > 0
      || (link?.projectId === projectId && link.refId === ref.id && live !== null && live.revision !== ref.revisionAtAdd),
    versionsCount: ref.versions?.length ?? 0, ...(thumbnails ? { thumbnail: ref.thumbnail } : {}) };
}

async function sourceMatches(left: LibraryDocumentRef, right: LibraryDocumentRef | undefined): Promise<boolean> {
  if (!right || left.id !== right.id || left.addedAt !== right.addedAt || left.revisionAtAdd !== right.revisionAtAdd) return false;
  return left.source.kind === 'snapshot' ? right.source.kind === 'snapshot' && left.source.tileDocumentId === right.source.tileDocumentId
    : left.source.kind === 'handle' ? right.source.kind === 'handle' && await left.source.handle.isSameEntry(right.source.handle)
      : right.source.kind === 'placeholder' && left.source.reason === right.source.reason;
}

async function assertSource(project: LibraryProject, ref: LibraryDocumentRef): Promise<void> {
  const current = await requireProject(project.id);
  if (current.createdAt !== project.createdAt || !await sourceMatches(ref, current.documents.find(entry => entry.id === ref.id))) {
    throw new Error('The project photo changed. Read the current project and try again.');
  }
}

/** Every transport validates and detaches before awaiting storage or entering the shared execution gate. */
export async function automationProjectManagement<K extends ProjectManagementCommand>(
  command: K, input: ProjectManagementRequests[K], actions: CanvasActions | null,
): Promise<ProjectManagementResult> {
  const request = parseProjectManagementRequest(command, input);
  const parsed = { command, request } as ProjectManagementPanelCommand;
  if (command === 'get-project-batch-status' || command === 'list-project-documents' || command === 'query-project-documents' || command === 'list-versions' || command === 'get-project-brief') {
    return execute(parsed, actions);
  }
  return withAutomationRuntimeSession(() => execute(parsed, actions));
}

async function execute(parsed: ProjectManagementPanelCommand, actions: CanvasActions | null): Promise<ProjectManagementResult> {
  const { command, request } = parsed;
  const project = await requireProject(request.projectId, command === 'restore-project');
  const store = useLibraryStore.getState();
  const base = { projectId: project.id };
  switch (command) {
    case 'get-project-batch-status': {
      const { automationJobsDatabase } = await import('@/lib/automation/project/jobs/database');
      const loaded = await automationJobsDatabase.load(request.jobId);
      const job = loaded.job;
      if (!job || job.plan.target.kind !== 'project' || job.plan.target.projectId !== project.id) throw new Error('The batch job was not found in this project.');
      const items = await automationJobsDatabase.listItems(job.id);
      if (items.corruptCount) throw new Error('The batch item ledger could not be read safely.');
      return { ...base, job: { id: job.id, status: job.status,
        items: items.items.map(item => ({ documentId: item.documentRefId, status: item.status })) } };
    }

    case 'list-project-documents':
    case 'query-project-documents': {
      const query = { ...EMPTY_PROJECT_PHOTO_QUERY, ...request.query };
      if (projectPhotoDateError(query)) throw new Error('The capture date range is invalid or inverted.');
      if (query.camera !== 'any' && query.camera !== 'unknown' && !query.camera.startsWith('camera:')) throw new Error('Use any, unknown or a camera: value from the project UI.');
      const refs = sortDocuments(filterProjectPhotos(project.documents, query), request.sort ?? 'added');
      const offset = request.offset ?? 0, limit = request.limit ?? 50;
      return { ...base, total: refs.length, nextOffset: offset + limit < refs.length ? offset + limit : null,
        documents: refs.slice(offset, offset + limit).map(ref => summary(ref, project.id, request.thumbnails)) };
    }
    case 'add-photos-to-project': {
      const added: string[] = [], skipped: { name: string; reason: string }[] = [];
      const { ingestFilesToProject } = await import('@/lib/library/bulkIngest');
      for (const photo of request.photos) {
        try {
          const file = await automationSourceImageFileFromDataUrl(photo);
          const original = photo.storage === 'local-original'
            ? await (await import('./automationProjectOriginal')).retainAutomationProjectOriginal(file) : null;
          const result = await ingestFilesToProject([{ file, ...(original ? { handle: original.handle } : {}) }], project.id, {
            addDocumentToProject: async (id, ref) => {
              const current = await requireProject(id);
              if (current.createdAt !== project.createdAt) throw new Error('The destination project changed.');
              await store.addDocumentToProject(id, ref);
              const saved = await requireProject(id);
              if (!saved.documents.some(entry => entry.id === ref.id)) throw new Error('The photo was not attached.');
              added.push(ref.id);
            },
          });
          if (original && result.added === 0) await original.discardUnattached();
          skipped.push(...result.skipped);
        } catch (error) { skipped.push({ name: photo.name, reason: error instanceof Error ? error.message : 'Photo import failed.' }); }
      }
      return { ...base, added, skipped };
    }
    case 'set-document-rating':
    case 'set-document-flag': {
      const refs = requireProjectDocuments(project, request.documentIds);
      for (const ref of refs) {
        const result = command === 'set-document-rating'
          ? await store.setDocumentRating(project.id, ref.id, request.rating)
          : await store.setDocumentFlag(project.id, ref.id, request.flag);
        if (result.status === 'missing') throw new Error('The project or document disappeared during the update.');
      }
      return { ...base, documentIds: refs.map(ref => ref.id), status: 'saved' };
    }
    case 'rename-documents': {
      const refs = requireProjectDocuments(project, request.documentIds);
      const rename: PhotoRenameRequest = { projectId: project.id, createdAt: project.createdAt, changes: photoNameChanges(refs, request.pattern) };
      const result = await renameProjectPhotos(rename);
      if (result.status !== 'changed') throw new Error('The photo names changed before the rename. Read the project and try again.');
      store.applySyncProjectPostimage(result.project);
      const undoToken = crypto.randomUUID();
      renames.set(undoToken, rename);
      if (renames.size > 100) renames.delete(renames.keys().next().value!);
      return { ...base, documentIds: refs.map(ref => ref.id), undoToken, status: 'renamed' };
    }
    case 'undo-rename-documents': {
      const rename = renames.get(request.undoToken);
      if (!rename || rename.projectId !== project.id) throw new Error('This rename Undo token is unavailable for this project.');
      const result = await renameProjectPhotos(rename, true);
      if (result.status !== 'changed') throw new Error('The photo names changed; the rename cannot be undone safely.');
      store.applySyncProjectPostimage(result.project); renames.delete(request.undoToken);
      return { ...base, status: 'undone' };
    }
    case 'list-versions': {
      const [ref] = requireProjectDocuments(project, [request.documentId]);
      return { ...base, versions: (ref.versions ?? []).map(version => ({ id: version.id, savedAt: version.savedAt,
        revision: version.revisionAtSave, title: version.title ?? null, width: version.width ?? null,
        height: version.height ?? null, fidelity: version.fidelity ?? null })) };
    }
    case 'save-document-version': {
      const [ref] = requireProjectDocuments(project, [request.documentId]);
      const editor = useEditorStore.getState(), document = editor.document;
      const link = document ? getProjectDocumentLink(document.id) : null;
      if (!document || !actions || ref.source.kind !== 'snapshot' || link?.projectId !== project.id || link.refId !== ref.id) {
        throw new Error('Open this exact saved project photo before saving an edited version.');
      }
      const revision = document.revision;
      const checkEditor = () => {
        const live = useEditorStore.getState();
        if (live.document !== document || live.document?.revision !== revision || live.history !== editor.history
          || live.documentReplacementEpoch !== editor.documentReplacementEpoch) throw new Error('The open document changed before the version was saved.');
      };
      const assertCurrent = async () => {
        checkEditor();
        await assertSource(project, ref);
        checkEditor();
      };
      await assertCurrent();
      const saved = await actions.captureLibrarySnapshot('editable', { documentId: document.id, expectedDocument: document, expectedRevision: revision, ownedFresh: true });
      try { await assertCurrent(); }
      catch (error) {
        const { discardFreshProjectDocumentSnapshotV1 } = await import('@/lib/library/projectDocuments');
        await discardFreshProjectDocumentSnapshotV1(saved);
        throw error;
      }
      const result = await store.pushDocumentVersionModeV1(project.id, ref.id, { ...saved, title: document.name.trim() || ref.title,
        width: document.width, height: document.height, layerCount: document.layers.length, revision }, crypto.randomUUID(), {
        mode: 'archive-head', expectedHeadTileDocumentId: ref.source.tileDocumentId,
        expectedHeadRevisionAtAdd: ref.revisionAtAdd ?? null, expectedVersionCount: ref.versions?.length ?? 0,
        expectedProjectUpdatedAt: project.updatedAt,
        assertMaySave: () => { try { checkEditor(); return true; } catch { return false; } },
      });
      if (result.status !== 'changed') {
        const { discardFreshProjectDocumentSnapshotV1 } = await import('@/lib/library/projectDocuments');
        await discardFreshProjectDocumentSnapshotV1(saved);
        throw new Error('The version was not attached: the source changed or the saved-version limit was reached.');
      }
      return { ...base, documentIds: [ref.id], status: 'saved' };
    }
    case 'restore-version': {
      const [ref] = requireProjectDocuments(project, [request.documentId]);
      const version = ref.versions?.find(version => version.id === request.versionId);
      if (!version || ref.source.kind !== 'snapshot') throw new Error('The saved version was not found in this project photo.');
      const incarnation = await readProjectIncarnationV1(project.id, project.createdAt);
      if (!incarnation) throw new Error('The project changed before the version could be restored.');
      const result = await restoreProjectDocumentVersion(project.id, ref.id, request.versionId, crypto.randomUUID(), Date.now(), {
        expectedProjectIncarnation: incarnation, expectedProjectUpdatedAt: project.updatedAt,
        expectedHeadTileDocumentId: ref.source.tileDocumentId, expectedHeadRevisionAtAdd: ref.revisionAtAdd,
        expectedVersionTileDocumentId: version.tileDocumentId, expectedVersionRevisionAtSave: version.revisionAtSave,
        expectedVersionSavedAt: version.savedAt,
      });
      if (result.status !== 'changed') throw new Error('The photo or saved version changed before restoration. Read the project and try again.');
      store.applySyncProjectPostimage(result.project);
      return { ...base, documentIds: [ref.id], status: 'restored' };
    }
    case 'export-documents': {
      if (!actions) throw new Error('Canvas actions are not ready for project export.');
      const refs = requireProjectDocuments(project, request.documentIds);
      const names = automationProjectExportNames(refs, request.preset.format);
      const files: NonNullable<ProjectManagementResult['files']> = [], failed: NonNullable<ProjectManagementResult['failed']> = [];
      for (let index = 0; index < refs.length; index++) {
        const ref = refs[index], fileName = names[index].fileName;
        try {
          await assertSource(project, ref);
          let requestedFileName: string | null = null;
          const exportPhoto = async () => {
            await assertSource(project, ref);
            const document = useEditorStore.getState().document;
            if (!document) throw new Error('The export source could not be opened.');
            const prepared = await actions.prepareReviewedExport({ format: request.preset.format, quality: request.preset.quality ?? .92,
              scale: Math.min(1, request.preset.longEdge / Math.max(document.width, document.height)), background: 'white', metadataPolicy: 'strip-all',
              scope: 'document', fileName, expectedDocument: document, expectedRevision: document.revision,
              maxBytes: 64 * 1024 * 1024, maxPixels: 8192 * 8192 });
            if (!prepared) throw new Error('The export could not be prepared.');
            try {
              const delivered = await actions.downloadPreparedExport(prepared.handle, () => assertSource(project, ref));
              if (delivered.status !== 'download-requested') throw new Error('The export source changed before the download.');
              requestedFileName = delivered.fileName;
            } finally { actions.discardPreparedExport(prepared.handle); }
          };
          if (ref.source.kind === 'snapshot') {
            await actions.withTransientLibrarySnapshotDocument({ tileDocumentId: ref.source.tileDocumentId, title: ref.title }, exportPhoto, { isolateDocument: true });
          } else {
            const resolved = await materializeProjectDocuments([ref], { ensureReadPermission: async handle => !handle.queryPermission || (await handle.queryPermission({ mode: 'read' })) === 'granted' });
            if (!resolved.files[0]) throw new Error(resolved.errors[0]?.message ?? 'The original photo is unavailable.');
            await actions.withTransientImageDocument(resolved.files[0], exportPhoto, { isolateDocument: true });
          }
          if (!requestedFileName) throw new Error('The export did not request a download.');
          files.push({ documentId: ref.id, fileName: requestedFileName, status: 'download-requested' });
        } catch (error) { failed.push({ documentId: ref.id, reason: error instanceof Error ? error.message : 'Project export failed.' }); }
      }
      return { ...base, files, failed };
    }
    case 'get-project-brief': return { ...base, brief: project.brief ?? null };
    case 'set-project-brief':
      if (request.brief === null) await store.clearProjectBrief(project.id);
      else await store.setProjectBrief(project.id, request.brief);
      return { ...base, brief: (await requireProject(project.id)).brief ?? null };
    case 'rename-project': {
      const result = await store.renameProject(project.id, request.name);
      if (result.status === 'missing') throw new Error('The project was not found.');
      return { ...base, name: result.project.name, status: 'renamed' };
    }
    case 'archive-project': await store.archiveProject(project.id, true); return { ...base, status: 'archived' };
    case 'unarchive-project': await store.archiveProject(project.id, false); return { ...base, status: 'active' };
    case 'delete-project': await store.deleteProject(project.id); return { ...base, status: 'recently-deleted' };
    case 'restore-project': await store.restoreDeletedProject(project.id); return { ...base, status: 'restored' };
    case 'run-project-selection': throw new Error('Selection batches must use the durable Jobs coordinator.');
  }
}

export async function automationProjectSelection(
  input: ProjectManagementRequests['run-project-selection'],
  submit: (submission: import('@/ui/automation/projectMission/projectAutomationModel').ProjectAutomationSubmission,
    options: { requestHandlePermission: false }) => Promise<import('@/ui/automation/projectMission/projectAutomationModel').ProjectAutomationJobReceipt>,
) {
  const request = parseProjectManagementRequest('run-project-selection', input);
  const { automationExecutionGate } = await import('@/lib/automation/recipe/executionGate');
  automationExecutionGate.assertAvailable();
  const project = await requireProject(request.projectId);
  const refs = requireProjectDocuments(project, request.documentIds);
  const { parseAutomationRecipeJson } = await import('@/lib/automation/recipe/recipeValidation');
  const recipe = parseAutomationRecipeJson(request.recipe);
  if (!recipe.recipe) throw new Error(recipe.errors.join('\n'));
  const { validateProjectAutomationPlan, projectAutomationSubmission } = await import('@/ui/automation/projectMission/projectAutomationModel');
  const validation = validateProjectAutomationPlan(project, recipe.recipe, request.variables ?? {}, refs.map(ref => ref.id));
  if (!validation.plan) throw new Error(validation.errors.join('\n'));
  return submit(projectAutomationSubmission(validation.plan, request.idempotencyKey), { requestHandlePermission: false });
}
