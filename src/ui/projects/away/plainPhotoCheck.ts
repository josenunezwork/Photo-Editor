// Whether a look can run on a project's photos with no model at all: every photo is one the plain-background step
// separates by itself. It only ever takes the look model's question away, never answers it: nothing here loads or
// downloads the model, records a yes, or changes what the model worker refuses, so a wrong answer would leave a photo
// held for a check and could not start a download.
//
// Reached through import() only: the mark learner and the method code must stay off the project page's first load.

import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import { readValidPhotoPrep } from '@/lib/library/projectPhotoPrepStore';
import type { ProjectSampleSubject } from '@/lib/library/projectPhotoPrepSubject';
import type { LibraryProject } from '@/lib/library/types';
import { documentContentVersionKey, learnProjectBrandMarks } from '@/ui/projects/project-methods-lazy/projectMethodBrandMarks';
import { HAND_BUILT_DEFAULTS } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { sampleSubjectCheckConcurrency } from '@/ui/projects/project-methods-lazy/useProjectSampleSubjectChecks';
import type { LookSubjectRules } from '@/ui/projects/project-methods-lazy/projectMethodLookSubject';
import type { ProjectSampleSubjectRequest } from '@/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker';
import { readSourceWithoutPrompt } from '@/ui/projects/catalogue-flow/useProjectLookAuthoring';
import { PLAIN_CHECK_MAX_PHOTOS } from './usePlainPhotoCheck';

/**
 * The run answers this photo before it reaches the model: the plain step found the product, with no refusal. The
 * picker's own check says nothing (`null`) wherever the model may be asked, so nothing said counts as a no.
 */
export function answeredByPlainStep(subject: ProjectSampleSubject | null | undefined): boolean {
  return Boolean(subject && !subject.subjectRefusal && (subject.subjectConfidence ?? 0) > 0);
}

/** The look the project page suggests, before anyone has changed it. */
export const SUGGESTED_LOOK: LookSubjectRules = { anchorClipped: false, background: HAND_BUILT_DEFAULTS.background };

export interface PlainPhotoPorts {
  readonly learnMarks: (project: LibraryProject, signal: AbortSignal) => Promise<BrandMarkSet>;
  /** Reads one original on this device, without asking for folder access; null when it cannot. */
  readonly assess: (project: LibraryProject, id: string, look: LookSubjectRules, signal: AbortSignal) => Promise<ProjectSampleSubject | null>;
}

/** One worker per photo: a check may decode a large original, and ending the worker is what stops it. */
function assessInWorker(project: LibraryProject, id: string, look: LookSubjectRules, signal: AbortSignal): Promise<ProjectSampleSubject | null> {
  return new Promise(resolve => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../project-methods-lazy/projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' });
    } catch { resolve(null); return; }
    const end = (value: ProjectSampleSubject | null) => {
      signal.removeEventListener('abort', stop);
      worker.onmessage = worker.onerror = worker.onmessageerror = null;
      worker.terminate();
      resolve(value);
    };
    const stop = () => end(null);
    if (signal.aborted) { stop(); return; }
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (event: MessageEvent<ProjectSampleSubject | null>) => end(event.data);
    worker.onerror = event => { event.preventDefault(); end(null); };
    worker.onmessageerror = stop;
    const request: ProjectSampleSubjectRequest = { id, ...look, projectId: project.id, projectCreatedAt: project.createdAt,
      documents: project.documents.filter(ref => ref.id === id) };
    try { worker.postMessage(request); } catch { stop(); }
  });
}

const pagePorts: PlainPhotoPorts = {
  learnMarks: (project, signal) => learnProjectBrandMarks(project, readSourceWithoutPrompt, signal, undefined, { useWorkers: true }),
  async assess(project, id, look, signal) {
    const prep = await readValidPhotoPrep(project, id, { signal });
    const prepared = prep?.sampleSubjects?.[look.anchorClipped ? 1 : 0];
    // A photo is prepared for no look in particular: its yes leaves open whether the outline is right on this background.
    return prepared && !(look.background && answeredByPlainStep(prepared)) ? prepared : assessInWorker(project, id, look, signal);
  },
};

/** A check that has not finished by then counts as a no: the question is shown rather than kept back by a slow or stuck read. */
export const PLAIN_CHECK_MAX_MS = 20_000;

/** Photos already found plain on this visit, by their stored content, so Use This Look does not read them again. */
const plain = new Set<string>();

/**
 * True only when each photo in `ids` was read and the plain step alone found its product, with an outline the run would
 * keep on this look's background, in a project of at most `PLAIN_CHECK_MAX_PHOTOS` photos with no learned logo or overlay
 * (cleaning one changes the pixels the run separates). Ends at the first photo that says otherwise, or after `PLAIN_CHECK_MAX_MS`.
 */
export async function everyPhotoIsPlain(project: LibraryProject, ids: readonly string[], look: LookSubjectRules, signal: AbortSignal,
  ports: PlainPhotoPorts = pagePorts): Promise<boolean> {
  if (!ids.length || project.documents.length > PLAIN_CHECK_MAX_PHOTOS) return false;
  const photos = ids.map(id => project.documents.filter(ref => ref.id === id));
  // A row that lists one id twice cannot say which photo was read.
  if (photos.some(found => found.length !== 1)) return false;
  const ended = new AbortController();
  const both = AbortSignal.any([signal, ended.signal]);
  const timer = setTimeout(() => ended.abort(), PLAIN_CHECK_MAX_MS);
  const stopped = new Promise<false>(resolve => {
    if (both.aborted) resolve(false);
    else both.addEventListener('abort', () => resolve(false), { once: true });
  });
  const read = async (): Promise<boolean> => {
    const marks = await ports.learnMarks(project, both);
    if (both.aborted || marks.templates.length || marks.overlayTemplates?.length || marks.unreadablePhotos) return false;
    const queue = photos.flat();
    let every = true;
    const next = async (): Promise<void> => {
      for (let ref = queue.shift(); ref && every; ref = queue.shift()) {
        const key = `${project.id}@${project.createdAt}@${look.anchorClipped}@${look.background ?? ''}@${documentContentVersionKey(ref)}`;
        // A linked file can change without the project knowing, so only a stored copy is remembered.
        const stored = ref.source.kind === 'snapshot';
        if (stored && plain.has(key)) continue;
        const answered = answeredByPlainStep(await ports.assess(project, ref.id, look, both));
        if (both.aborted) every = false;
        else if (!answered) { every = false; ended.abort(); }
        else if (stored) plain.add(key);
      }
    };
    await Promise.all(Array.from({ length: sampleSubjectCheckConcurrency(globalThis.navigator?.hardwareConcurrency) }, next));
    return every && !both.aborted;
  };
  try {
    // A read that does not listen to the signal cannot hold the answer back.
    return await Promise.race([read(), stopped]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    ended.abort();
  }
}

/**
 * Whether this saved look, run on `ids`, reaches the plain step's answer unchanged on every photo. A look that clears
 * or replaces logos, leaves out approved margin marks, names its subject, carries a capability or was proved on learned
 * marks separates other pixels or separates them some other way, so it is asked about as before.
 */
export async function lookRunsWithoutObjectModel(project: LibraryProject, version: Pick<GeneralImageMethodVersion, 'definition'>,
  ids: readonly string[], ports?: PlainPhotoPorts): Promise<boolean> {
  const { definition } = version;
  if (definition.schema !== 'general-image-method-v6') return false;
  const { artifact } = definition;
  if ((artifact.logos && artifact.logos.policy !== 'keep') || artifact.subjectPrompt || artifact.capabilities?.length
    || (artifact.marginText !== undefined && artifact.marginText !== 'check')) return false;
  const look: LookSubjectRules = {
    anchorClipped: artifact.helpers.some(helper => helper.op === 'frame-subject' && helper.edgeClipped === 'anchor-flush'),
    ...(artifact.helpers.some(helper => helper.op === 'background-fill') ? { background: artifact.targetProfile.background } : {}),
  };
  return everyPhotoIsPlain(project, ids, look, new AbortController().signal, ports);
}
