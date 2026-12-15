import { photoMeasurementSourceKey, photoMeasurementFileKey } from '@/lib/library/photoMeasurementCache';
import { loadProjectStrict, mutateProject } from '@/lib/library/libraryDb';
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { readProjectPhotoEvidence } from './projectPhotoSubjectEvidence';
import { PHOTO_TRIAGE_COPY, triageProjectPhotos, type PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { applyTriageFlagChange, captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { ProjectChange } from '@/lib/library/projectChangeUndo';
import { projectChangeHeld, recordProjectChange } from '@/state/projectChangeOrder';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { finishTriageReview, startTriageReview } from './projectTriageActions';

// Ask's project photo review and its undoable flags, loaded at first use behind `projectTriageActions`.

function refreshProject(project: NonNullable<Awaited<ReturnType<typeof loadProjectStrict>>>) {
  useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === project.id && item.createdAt === project.createdAt ? project : item) }));
}

export async function reviewProjectPhotos(projectId: string, request: PhotoTriageRequest): Promise<void> {
  const abort = startTriageReview();
  const project = await loadProjectStrict(projectId);
  if (abort.signal.aborted || !project) return;
  const available = new Set(project.documents.map(ref => ref.id));
  const token = {}, selected = projectPhotoSelection(projectId).filter(id => available.has(id));
  useProjectTriageStore.setState({ view: { projectId, createdAt: project.createdAt, token, phase: 'measuring', done: 0,
    total: selected.length || project.documents.length, result: null, offer: null, undo: null, message: null, busy: false } });
  useLibraryStore.getState().setHubSection('projects');
  useLibraryStore.getState().selectHubProject(projectId);
  useEditorStore.getState().setHubOpen(true);
  const patch = (values: Partial<NonNullable<ReturnType<typeof useProjectTriageStore.getState>['view']>>) => {
    useProjectTriageStore.setState(state => state.view?.token === token ? { view: { ...state.view, ...values } } : {});
  };
  try {
    const photos = request.kind === 'eyes' ? [] : await readProjectPhotoEvidence(projectId, {
      ...(selected.length ? { ids: selected } : {}), signal: abort.signal, progress: (done, total) => patch({ done, total }),
    });
    abort.signal.throwIfAborted();
    const fresh = await loadProjectStrict(projectId);
    if (!fresh || fresh.createdAt !== project.createdAt) throw new Error('Project changed.');
    const liveById = new Map<string, (typeof fresh.documents)[number]>();
    for (const ref of fresh.documents) if (!liveById.has(ref.id)) liveById.set(ref.id, ref);
    for (const photo of photos) {
      if (!photo.evidence) continue;
      const live = liveById.get(photo.id);
      if (!live || photoMeasurementSourceKey(live) !== photo.sourceKey || live.photoMeasurements?.fileKey !== photo.fileKey) throw new Error('Photo changed.');
    }
    refreshProject(fresh);
    const result = triageProjectPhotos(photos, request);
    patch({ phase: 'ready', result, offer: captureTriageFlagChange(fresh, result.photos.map(photo => photo.id), result.flag) });
  } catch { if (!abort.signal.aborted) patch({ phase: 'error', message: PHOTO_TRIAGE_COPY.failed }); }
  finally { finishTriageReview(abort); }
}

/** The caller holds the page reservation, so no Undo starts before these flags are in the order. */
export async function flagProjectTriage(): Promise<void> {
  const view = useProjectTriageStore.getState().view;
  if (!view || view.busy || !view.result || (view.undo && projectChangeHeld(view.undo)) || view.result.photos.length === 0) return;
  const project = await loadProjectStrict(view.projectId);
  if (!project || project.createdAt !== view.createdAt || useProjectTriageStore.getState().view !== view) return;
  const change = view.offer;
  useProjectTriageStore.setState({ view: { ...view, busy: true } });
  try {
    if (!change) throw new Error('Flag targets unavailable.');
    const refsById = new Map<string, (typeof project.documents)[number] | null>();
    for (const photo of project.documents) refsById.set(photo.id, refsById.has(photo.id) ? null : photo);
    for (const target of change.targets) {
      const ref = refsById.get(target.id);
      if (!ref) throw new Error('Photo changed.');
      if (!isLinkedSource(ref.source)) continue;
      // No read check here: the photo's file is compared, never shown, and a failed read refuses the change.
      const read = await readLinkedFile(ref.source, { prompt: false, permission: null });
      if (!read.ok) throw read.reason === 'missing' || read.reason === 'no-access' ? read.error : new Error('Photo changed.');
      if (photoMeasurementFileKey(read.file) !== target.fileKey) throw new Error('Photo changed.');
    }
    if (useProjectTriageStore.getState().view?.token !== view.token) return;
    const result = await mutateProject(view.projectId, current => applyTriageFlagChange(current, change));
    if (result.status !== 'changed') throw new Error('Flag targets changed.');
    refreshProject(result.project);
    // The write refuses unless every flag still is `previous`, so these are the replaced values.
    const changes = change.targets.filter(target => target.previous !== change.flag)
      .map(target => ({ id: target.id, before: target.previous ?? null, after: change.flag }));
    const saved: ProjectChange | null = changes.length > 0
      ? { projectId: view.projectId, createdAt: view.createdAt, field: 'flag', changes } : null;
    recordProjectChange(saved);
    useProjectTriageStore.setState(state => state.view?.token === view.token ? { view: { ...state.view, busy: false, undo: saved,
      message: saved ? PHOTO_TRIAGE_COPY.flagsSaved : PHOTO_TRIAGE_COPY.flagsUnchanged } } : {});
  } catch { useProjectTriageStore.setState(state => state.view?.token === view.token ? { view: { ...state.view, busy: false,
    message: PHOTO_TRIAGE_COPY.flagFailed } } : {}); }
}
