import { photoMeasurementSourceKey, photoMeasurementFileKey } from '@/lib/library/photoMeasurementCache';
import { loadProjectStrict, mutateProject } from '@/lib/library/libraryDb';
import type { ProjectWriteStep } from '@/lib/library/projectChangeUndo';
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
import { readProjectPhotoEvidence } from './projectPhotoSubjectEvidence';
import { PHOTO_TRIAGE_COPY, type PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';
import { triageProjectPhotos } from '@/lib/library/projectPhotoTriageRun';
import { applyTriageFlagChange, captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useProjectTriageStore, type ProjectTriageView, type TriageFlagRefusal } from '@/state/projectTriageStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { finishTriageReview, startTriageReview, type PhotoTriageAnswer } from './projectTriageActions';

// Ask's project photo review and the write of its flags, loaded at first use behind `projectTriageActions`.

function refreshProject(project: NonNullable<Awaited<ReturnType<typeof loadProjectStrict>>>) {
  useLibraryStore.setState(state => ({ projects: state.projects.map(item => item.id === project.id && item.createdAt === project.createdAt ? project : item) }));
}

export async function reviewProjectPhotos(projectId: string, request: PhotoTriageRequest, again: readonly string[] = []): Promise<PhotoTriageAnswer | null> {
  const abort = startTriageReview();
  const project = await loadProjectStrict(projectId);
  if (abort.signal.aborted || !project) return null;
  const available = new Set(project.documents.map(ref => ref.id));
  const token = {}, selected = (again.length ? again : projectPhotoSelection(projectId)).filter(id => available.has(id));
  useProjectTriageStore.setState({ view: { projectId, createdAt: project.createdAt, token, phase: 'measuring', done: 0,
    total: selected.length || project.documents.length, result: null, offer: null, undo: null, message: null, scope: selected, busy: false } });
  useLibraryStore.getState().setHubSection('projects');
  useLibraryStore.getState().selectHubProject(projectId);
  useEditorStore.getState().setHubOpen(true);
  const patch = (values: Partial<NonNullable<ReturnType<typeof useProjectTriageStore.getState>['view']>>) => {
    useProjectTriageStore.setState(state => state.view?.token === token ? { view: { ...state.view, ...values } } : {});
  };
  if (again.length > 0 && selected.length === 0) {
    // An empty selection means the whole project, which is not what the person asked to review again.
    patch({ phase: 'error', message: PHOTO_TRIAGE_COPY.photosLeft });
    finishTriageReview(abort);
    return null;
  }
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
    const titles = new Map(photos.map(photo => [photo.id, photo.title]));
    const line = PHOTO_TRIAGE_COPY.answer(request.kind, result.photos.map(photo => titles.get(photo.id) ?? photo.id), result.measured, result.unavailable);
    return { line: line ?? result.summary, found: result.photos.length, token };
  } catch { if (!abort.signal.aborted) patch({ phase: 'error', message: PHOTO_TRIAGE_COPY.failed }); return null; }
  finally { finishTriageReview(abort); }
}

/** The photos of `ids` that look dark, bright or soft beside each other, measured on this device; the page is left as it is. */
export async function photosThatLook(projectId: string, kind: 'dark' | 'bright' | 'blur', ids: readonly string[]): Promise<{ readonly ids: readonly string[]; readonly measured: number }> {
  const photos = await readProjectPhotoEvidence(projectId, { ids });
  return { ids: triageProjectPhotos(photos, { kind }).photos.map(photo => photo.id), measured: photos.filter(photo => photo.evidence !== null).length };
}

/** Undo waits for the flags to be decided, so the check ends once storage has not answered for this long. A slow drive that still answers may finish. */
const LONGEST_SILENCE_MS = 10_000;
const PARALLEL_READS = 8;

/** Why the photos cannot be flagged, or null when every one still is the photo that was reviewed. */
export async function checkTriageFlags(view: ProjectTriageView): Promise<TriageFlagRefusal | null> {
  let limit: ReturnType<typeof setTimeout> | undefined, giveUp!: () => void;
  const stop = new AbortController();
  const stalled = new Promise<TriageFlagRefusal>(resolve => { giveUp = () => resolve('unread'); });
  const answered = () => {
    clearTimeout(limit);
    if (!stop.signal.aborted) limit = setTimeout(giveUp, LONGEST_SILENCE_MS);
  };
  answered();
  try { return await Promise.race([compareReviewedPhotos(view, stop, answered), stalled]); } finally { stop.abort(); clearTimeout(limit); }
}

async function compareReviewedPhotos(view: ProjectTriageView, stop: AbortController, answered: () => void): Promise<TriageFlagRefusal | null> {
  const project = await loadProjectStrict(view.projectId);
  answered();
  if (!view.offer || !project || project.createdAt !== view.createdAt) return 'changed';
  const refsById = new Map<string, (typeof project.documents)[number] | null>();
  for (const photo of project.documents) refsById.set(photo.id, refsById.has(photo.id) ? null : photo);
  const linked: { source: (typeof project.documents)[number]['source']; fileKey: string | null }[] = [];
  for (const target of view.offer.targets) {
    const ref = refsById.get(target.id);
    if (!ref) return 'changed';
    if (isLinkedSource(ref.source)) linked.push({ source: ref.source, fileKey: target.fileKey });
  }
  let refused: TriageFlagRefusal | null = null;
  const files = linked.values();
  // The readers share one iterator, so each file is read once; the first refusal stops them all.
  await Promise.all(Array.from({ length: PARALLEL_READS }, async () => {
    for (const { source, fileKey } of files) {
      if (stop.signal.aborted) return;
      // No read check here: the photo's file is compared, never shown, and a failed read refuses the change.
      const read = await readLinkedFile(source, { mustBe: 'whatever-is-there', prompt: false, permission: null }).catch(() => null);
      answered();
      if (read?.ok && photoMeasurementFileKey(read.file) === fileKey) continue;
      refused ??= read?.ok ? 'changed' : 'unread';
      stop.abort();
    }
  }));
  return refused;
}

/** Null when the review was closed or replaced before the write. */
export async function writeTriageFlags(view: ProjectTriageView, step: ProjectWriteStep) {
  const { offer } = view;
  if (!offer || useProjectTriageStore.getState().view?.token !== view.token) return null;
  return mutateProject(view.projectId, current => applyTriageFlagChange(current, offer), step);
}
