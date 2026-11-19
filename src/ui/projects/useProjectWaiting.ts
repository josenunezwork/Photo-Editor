import { useCallback, useEffect, useMemo, useState } from 'react';
import { sha256Text } from '@/lib/automation/core/digest';
import { automationJobsDatabase, type AutomationJobItemsResult } from '@/lib/automation/project/jobs/database';
import { readProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { readProjectLookLabels, type ProjectLookLabel } from '@/lib/library/libraryDb';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { photoReplacementEpoch, readPhotoReplacement } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { projectMethodWaiting, projectNewLookPhotos, projectStaleLookWaiting, projectWaitingMethod, type ProjectWaiting } from './projectWaitingModel';

export interface ProjectWaitingInputs {
  readonly jobs?: readonly AutomationJobRecord[];
  readonly looks?: readonly ProjectLookLabel[];
}

/** One pass over the cached records and one key-range batch serve the whole grid. */
export function useProjectWaitingInputs(projects: readonly LibraryProject[]) {
  const jobs = useAutomationJobsStore(state => state.jobs);
  const jobsReady = useAutomationJobsStore(state => state.hydrationState === 'ready');
  const jobsByProject = useMemo(() => {
    const identities = new Map(projects.map(project => [project.id, project.createdAt]));
    const groups = new Map<string, AutomationJobRecord[]>();
    for (const job of jobs) {
      const { plan } = job;
      if (plan.kind !== 'project-method-v1' || plan.target.kind !== 'project' || !plan.projectMethod) continue;
      const id = plan.target.projectId;
      if (identities.get(id) !== plan.projectMethod.projectCreatedAt) continue;
      const group = groups.get(id);
      if (group) group.push(job);
      else groups.set(id, [job]);
    }
    return groups;
  }, [jobs, projects]);
  const lookProjectKey = useMemo(() => JSON.stringify(projects.filter(project => project.documents.length)
    .map(project => project.id).sort()), [projects]);
  const [lookLabels, setLookLabels] = useState<ReadonlyMap<string, readonly ProjectLookLabel[]>>();
  const [lookRevision, setLookRevision] = useState(0);
  const refreshLooks = useCallback(() => setLookRevision(value => value + 1), []);
  useEffect(() => {
    let current = true;
    const ids: string[] = JSON.parse(lookProjectKey);
    void readProjectLookLabels(ids).then(labels => {
      if (current) setLookLabels(labels.size ? labels : undefined);
    }).catch(() => { if (current) setLookLabels(undefined); });
    return () => { current = false; };
  }, [lookProjectKey, lookRevision]);
  useEffect(() => {
    const ids: string[] = JSON.parse(lookProjectKey);
    return subscribeLibraryChanges(change => {
      if (!change || change.kind === 'looks-changed' && ids.includes(change.projectId)) refreshLooks();
    });
  }, [lookProjectKey, refreshLooks]);
  return { jobsByProject, lookLabels: jobsReady ? lookLabels : undefined, refreshLooks };
}

const NO_JOBS: readonly AutomationJobRecord[] = [];

export function useProjectWaiting(project: LibraryProject, { jobs = NO_JOBS, looks }: ProjectWaitingInputs = {}, allowNewPhotos = true) {
  const method = projectWaitingMethod(jobs);
  const [review, setReview] = useState<{ method: AutomationJobRecord; ledger: AutomationJobItemsResult }>();
  const [newPhotos, setNewPhotos] = useState<{
    project: LibraryProject;
    looks: readonly ProjectLookLabel[];
    replacedOnly: boolean;
    waiting: ProjectWaiting;
  }>();
  const [dismissed, setDismissed] = useState<{ projectId: string; signature: string }>();
  useEffect(() => {
    if (!method) return;
    let current = true;
    void automationJobsDatabase.listItems(method.id).then(ledger => {
      if (current) setReview({ method, ledger });
    }).catch(() => {
      if (current) setReview(undefined);
    });
    return () => { current = false; };
  }, [method]);

  const reviewWaiting = useMemo(
    () => (method && review?.method.id === method.id ? projectMethodWaiting(method, review.ledger.items, looks, project) : null),
    [looks, method, project, review],
  );
  const staleWaiting = looks && projectStaleLookWaiting(looks);
  const reviewIsLive = reviewWaiting?.destination.kind === 'review' && reviewWaiting.destination.section === 'progress';
  const hasReplacedPhotos = useMemo(
    () => project.documents.some(ref => photoReplacementEpoch(ref) > 0),
    [project.documents],
  );
  // While a finished review still has other photos waiting, freshly replaced originals must still surface "Apply to N Photos".
  const replacedOnlyMode = Boolean(reviewWaiting && !reviewIsLive && hasReplacedPhotos);
  const canOfferNewPhotos = allowNewPhotos && !staleWaiting
    && (!method || (review?.method === method && (!reviewWaiting || replacedOnlyMode)));
  useEffect(() => {
    if (!canOfferNewPhotos || !looks?.length) return;
    let current = true;
    void (async () => {
      const coverage = await readProjectMethodCoverage(project, looks.map(look => look.methodId), {
        list: async () => ({ jobs: [...jobs], corruptCount: 0 }),
        listItems: id => review && review.method === method && id === method?.id
          ? Promise.resolve(review.ledger) : automationJobsDatabase.listItems(id),
      });
      const { look, photoIds: rawPhotoIds } = projectNewLookPhotos(looks, coverage);
      const refsById = new Map(project.documents.map(ref => [ref.id, ref] as const));
      const photoIds = replacedOnlyMode
        ? rawPhotoIds.filter(id => photoReplacementEpoch(refsById.get(id)) > 0)
        : rawPhotoIds;
      if (!current) return;
      if (!photoIds.length) { setNewPhotos(undefined); return; }
      const heads = new Map(project.documents.map(ref => [ref.id, [
        ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
        ref.revisionAtAdd ?? null,
        ref.versions?.length ?? 0,
        readPhotoReplacement(ref)?.tileDocumentId ?? null,
        photoReplacementEpoch(ref),
      ]]));
      const signature = await sha256Text(JSON.stringify([project.createdAt, [...photoIds].sort().map(id => [id, heads.get(id) ?? null])]));
      if (current) setNewPhotos({ project, looks, replacedOnly: replacedOnlyMode, waiting: { label: COPY.newPhotos(photoIds.length, look?.name),
        destination: { kind: 'new-photos', methodId: look?.methodId, photoIds, signature } } });
    })().catch(() => { if (current) setNewPhotos(undefined); });
    return () => { current = false; };
  }, [canOfferNewPhotos, jobs, looks, method, project, replacedOnlyMode, review]);

  const newWaiting = canOfferNewPhotos && newPhotos?.project === project && newPhotos.looks === looks
    && newPhotos.replacedOnly === replacedOnlyMode ? newPhotos.waiting : null;
  const signature = newWaiting?.destination.kind === 'new-photos' ? newWaiting.destination.signature : null;
  const hidden = signature && signature === (dismissed?.projectId === project.id
    ? dismissed.signature : readProjectGridView(project.id).dismissedNewLookPhotos);
  const dismissNewPhotos = () => {
    if (!signature) return;
    writeProjectGridView(project.id, { dismissedNewLookPhotos: signature });
    setDismissed({ projectId: project.id, signature });
  };
  const visibleNewWaiting = hidden ? null : newWaiting;
  return {
    waiting: reviewIsLive
      ? reviewWaiting
      : (replacedOnlyMode && visibleNewWaiting ? visibleNewWaiting : (reviewWaiting ?? staleWaiting ?? visibleNewWaiting)),
    dismissNewPhotos,
  };
}
