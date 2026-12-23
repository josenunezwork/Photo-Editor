import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { sha256Text } from '@/lib/automation/core/digest';
import { automationJobsDatabase, type AutomationJobItemsResult } from '@/lib/automation/project/jobs/database';
import { projectMethodArrivalPhotoIds, readProjectMethodCoverage, readProjectPhotoLooks, type ProjectPhotoLooks } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { withoutFixedPhotos } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { readProjectLookLabels, type ProjectLookLabel } from '@/lib/library/libraryDb';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { photoReplacementEpoch, readPhotoReplacement } from '@/lib/library/projectPhotoHead';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { readLeftAloneByLook, subscribeLeftAlone, withoutLeftAlone } from './catalogue-flow/lookScopeCoverage';
import { PROJECT_CARD_COPY as COPY } from './projectCardCopy';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { loadHoldsWithAsides, subscribeHolds } from './projectMethodReviewHolds';
import {
  isProjectReviewWaitingPrioritized,
  projectNewLookPhotos,
  projectStaleLookWaiting,
  resolveProjectWaitingPair,
  resolveProjectWaitingReview,
  selectProjectWaitingReview,
  type ProjectWaiting,
  type ProjectWaitingHolds,
  type ProjectWaitingPair,
} from './projectWaitingModel';
import { standingAnswerKinds } from './photoAnswers';
import { usePhotoAnswers, useProjectFixedPhotoIds } from './useProjectPhotoLookStates';
import { useSameContents } from './useSameContents';
import { allNewSince, sinceFor, sinceWords } from './away/since';
import { SINCE_COPY } from './away/sinceCopy';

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

/** What a project's strip shows, and how to hide the new-photos offer it currently makes. */
export interface ProjectWaitingResult extends ProjectWaitingPair {
  readonly dismissNewPhotos: () => void;
}

export function useProjectWaiting(project: LibraryProject, { jobs = NO_JOBS, looks }: ProjectWaitingInputs = {}, allowNewPhotos = true): ProjectWaitingResult {
  const jobsKey = jobs.map(job => `${job.id}:${job.status}:${job.updatedAt}:${job.batchSummary?.processed ?? ''}:${job.batchSummary?.needsCheck ?? ''}`).join('|');
  const [review, setReview] = useState<{
    jobsKey: string;
    /** Null when the read failed: the review part of the strip is then empty, never held. */
    ledgers: ReadonlyMap<string, AutomationJobItemsResult> | null;
    /** What those ledgers leave to the person; null while the person has answered nothing, or when it cannot be read. */
    photoLooks: ProjectPhotoLooks | null;
  }>();
  const [newPhotos, setNewPhotos] = useState<{
    project: LibraryProject;
    looks: readonly ProjectLookLabel[];
    replacedOnly: boolean;
    waiting: ProjectWaiting;
  }>();
  const [dismissed, setDismissed] = useState<{ projectId: string; signature: string }>();
  const answers = usePhotoAnswers(project);
  const fixedPhotoIds = useProjectFixedPhotoIds(answers);
  const hasAnswers = answers.size > 0;
  const [leftAloneRevision, setLeftAloneRevision] = useState(0);
  useEffect(() => subscribeLeftAlone(id => { if (id === project.id) setLeftAloneRevision(value => value + 1); }), [project.id]);
  useEffect(() => {
    if (!jobs.length) return;
    let current = true;
    void resolveProjectWaitingReview(
      jobs,
      id => automationJobsDatabase.listItems(id),
      looks,
      project,
    ).then(async resolved => {
      const ledgers = resolved.ledgers as ReadonlyMap<string, AutomationJobItemsResult>;
      // The same reading the page's tiles and exports use, so an answer that no longer settles a photo waits here too.
      const photoLooks = hasAnswers ? await readProjectPhotoLooks(project, {
        list: async () => ({ jobs: jobs.filter(job => ledgers.has(job.id)), corruptCount: 0 }),
        listItems: async id => ledgers.get(id)!,
      }).catch(() => null) : null;
      if (current) setReview({ jobsKey, ledgers, photoLooks });
    }).catch(() => {
      if (current) setReview({ jobsKey, ledgers: null, photoLooks: null });
    });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by jobsKey so inline [job] arrays do not re-trigger reads.
  }, [hasAnswers, jobsKey, looks, project]);
  const photoLooks = review?.photoLooks ?? null;
  const settledPhotoIds = useSameContents<ReadonlySet<string>>(useMemo(() => new Set(standingAnswerKinds(answers, photoLooks).keys()), [answers, photoLooks]));

  const [holdRevision, setHoldRevision] = useState(0);
  useEffect(() => jobs.length ? subscribeHolds(() => setHoldRevision(value => value + 1)) : undefined, [jobs.length]);
  const reviewReady = review?.jobsKey === jobsKey;
  const reviewSelection = useMemo(() => {
    if (!jobs.length || !reviewReady || !review?.ledgers) return null;
    const itemsByJobId = new Map<string, AutomationJobItemsResult['items']>();
    for (const [id, ledger] of review.ledgers) itemsByJobId.set(id, ledger.items);
    // Holds are saved by Review on this device; a held draft must not read as ready to keep.
    const holdsByJobId = new Map<string, ProjectWaitingHolds>();
    for (const id of itemsByJobId.keys()) {
      const targets = jobs.find(job => job.id === id)?.plan.projectMethod?.targets;
      const saved = loadHoldsWithAsides(project, id, ordinal => targets?.[ordinal]?.documentRefId);
      if (saved.ok && saved.holds.size) holdsByJobId.set(id, saved.holds);
    }
    // A check the person settled (Use the original, Leave it out, a saved fix) is no longer waiting, as on its tile.
    return selectProjectWaitingReview(jobs, itemsByJobId, looks, project, holdsByJobId, settledPhotoIds);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by jobsKey so inline [job] arrays stay stable.
  }, [settledPhotoIds, holdRevision, jobsKey, looks, project, review, reviewReady]);
  const reviewWaiting = reviewSelection?.waiting ?? null;
  const staleWaiting = looks && projectStaleLookWaiting(looks);
  const reviewIsLive = reviewWaiting?.destination.kind === 'review' && reviewWaiting.destination.section === 'progress';
  const reviewPrioritized = isProjectReviewWaitingPrioritized(reviewWaiting);
  const hasReplacedPhotos = useMemo(
    () => project.documents.some(ref => photoReplacementEpoch(ref) > 0),
    [project.documents],
  );
  // While a finished Ready/stopped review still has drafts waiting, only freshly replaced originals jump ahead of it;
  // lingering checks never block newly dropped or replaced photos from offering "Apply to N Photos".
  const replacedOnlyMode = Boolean(reviewPrioritized && !reviewIsLive && hasReplacedPhotos);
  const canOfferNewPhotos = allowNewPhotos && !staleWaiting && !reviewIsLive
    && (!jobs.length || reviewReady)
    && (!reviewPrioritized || replacedOnlyMode);
  useEffect(() => {
    if (!canOfferNewPhotos || !looks?.length) return;
    let current = true;
    void (async () => {
      const leftAlone = readLeftAloneByLook(project);
      // Photos the person left alone under a look are not new for it, and never offered to it, until they bring them back.
      const coverage = withoutLeftAlone(withoutFixedPhotos(await readProjectMethodCoverage(
        project,
        looks.map(look => ({
          methodId: look.methodId,
          ...(look.contentDigest ? { contentDigest: look.contentDigest } : {}),
        })),
        {
          list: async () => ({ jobs: [...jobs], corruptCount: 0 }),
          listItems: id => {
            const cached = reviewReady ? review?.ledgers?.get(id) : undefined;
            return cached ? Promise.resolve(cached) : automationJobsDatabase.listItems(id);
          },
        },
      ), fixedPhotoIds), await leftAlone);
      const { look, photoIds: rawPhotoIds } = projectNewLookPhotos(looks, coverage);
      const refsById = new Map(project.documents.map(ref => [ref.id, ref] as const));
      const arrivals = projectMethodArrivalPhotoIds(project.documents, jobs, look?.methodId);
      const arrivalIds = rawPhotoIds.filter(id => arrivals.has(id)
        && (!replacedOnlyMode || photoReplacementEpoch(refsById.get(id)) > 0));
      const photoIds = arrivalIds.length > 0 || replacedOnlyMode ? arrivalIds : rawPhotoIds;
      if (!current) return;
      if (!photoIds.length) { setNewPhotos(undefined); return; }
      // "14 new photos since Tuesday": only when every one of them arrived after the person left this project.
      const away = arrivalIds.length ? sinceFor(project.id) : null;
      const since = away && allNewSince(project.documents, photoIds, away) ? sinceWords(away.since, Date.now()) : null;
      const heads = new Map(project.documents.map(ref => [ref.id, [
        ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : null,
        ref.revisionAtAdd ?? null,
        ref.versions?.length ?? 0,
        readPhotoReplacement(ref)?.tileDocumentId ?? null,
        photoReplacementEpoch(ref),
      ]]));
      const signature = await sha256Text(JSON.stringify([project.createdAt, [...photoIds].sort().map(id => [id, heads.get(id) ?? null])]));
      if (current) setNewPhotos({ project, looks, replacedOnly: replacedOnlyMode, waiting: {
        label: since ? SINCE_COPY.noLookYet(photoIds.length, since, look?.name) : (arrivalIds.length ? COPY.newPhotos : COPY.photosToTry)(photoIds.length, look?.name),
        // Only arrivals are "new": the "photos waiting to try" sentence keeps its own words on the card.
        ...(since || arrivalIds.length ? { compactLabel: COPY.newPhotosCard(photoIds.length) } : {}),
        destination: { kind: 'new-photos', methodId: look?.methodId, photoIds, signature, arrivals: arrivalIds.length > 0 },
      } });
    })().catch(() => { if (current) setNewPhotos(undefined); });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by jobsKey so inline [job] arrays do not re-trigger coverage reads.
  }, [canOfferNewPhotos, fixedPhotoIds, jobsKey, leftAloneRevision, looks, project, replacedOnlyMode, review, reviewReady]);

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
  const { waiting, secondaryWaiting } = resolveProjectWaitingPair({
    reviewWaiting,
    secondaryReviewWaiting: reviewSelection?.secondaryWaiting,
    staleWaiting,
    visibleNewWaiting,
    replacedOnlyMode,
  });
  // Every job change starts a fresh ledger read. Until it lands, the pair this project last showed stays, so the
  // band never flashes an earlier stage between two reads (as a run ends it read "no look yet" for a moment).
  const settled = useRef<{ readonly projectId: string; readonly pair: ProjectWaitingPair } | null>(null);
  const reading = jobs.length > 0 && !reviewReady;
  if (!reading) settled.current = { projectId: project.id, pair: { waiting, secondaryWaiting } };
  const held = reading && settled.current?.projectId === project.id ? settled.current.pair : null;
  return {
    waiting: held ? held.waiting : waiting,
    secondaryWaiting: held ? held.secondaryWaiting : secondaryWaiting,
    dismissNewPhotos,
  };
}
