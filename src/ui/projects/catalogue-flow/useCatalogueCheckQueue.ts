import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { answerRunEnded, type PersonAnswer } from '@/lib/automation/project/decide';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { GivenAnswer } from '@/ui/projects/decide/answers';
import { useDecide } from '@/ui/projects/decide/useDecide';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { deriveProjectMethodRowFreshness, projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { groupNeedCheckRows, ledgerDeliveryOriginalIds, needCheckCardDetail, needCheckDeliveryChoices, needCheckStoredReason, splitFixedByYou, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { deliveryUndone, takeBackPress } from './deliveryStep';
import { projectMethodReviewIsLive, projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';

/** `stopped` is a run a closed tab or crash left `interrupted`, which the page calls stopped, not paused. */
export type CatalogueDeliveryUnavailableReason = 'running' | 'paused' | 'stopped' | null;

export interface CatalogueCheckEntry {
  readonly row: ProjectMethodResultRow;
  /** The reason in plain words (`title`) and what usually fixes it (`fix`), as Review groups it. */
  readonly group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'groupKey' | 'title' | 'fix'>;
  readonly detail: string | null;
  /** The saved reason when it has no plain words, for Details. */
  readonly storedReason?: string | null;
  /** Use the original and Leave it out can be recorded for this photo here. */
  readonly decidable: boolean;
}

export type CatalogueCheckDecision = GivenAnswer;

/** One press for a whole reason group: the photos it settled (one Undo takes them all back) and the ones it skipped. */
export type CatalogueCheckGroupResult = { readonly ok: true; readonly decisions: readonly CatalogueCheckDecision[]; readonly skipped: number }
  | { readonly ok: false };

/**
 * The photos a group decision would settle: the open, decidable photos held for the same reason as `entry`. Empty
 * when Review offers no delivery choice for that reason, and when fewer than two are left (one is the one-key case).
 */
export function catalogueCheckGroupMembers(entries: readonly CatalogueCheckEntry[], entry: CatalogueCheckEntry): {
  readonly decidable: readonly CatalogueCheckEntry[];
  readonly skipped: number;
} {
  const members = entries.filter(item => item.group.groupKey === entry.group.groupKey);
  const decidable = members.filter(item => item.decidable && Boolean(item.row.recordedHead));
  if (decidable.length < 2 || needCheckDeliveryChoices(entry.group.kind).length === 0) return { decidable: [], skipped: 0 };
  return { decidable, skipped: members.length - decidable.length };
}

type Rows = { readonly jobId: string; readonly rows: readonly ProjectMethodResultRow[] } | { readonly jobId: string; readonly failed: true };

const isPrepared = ({ state }: ProjectMethodResultRow) => state === 'changed' || state === 'kept' || state === 'undone';

/**
 * The photos of one finished run that still need a check, in Review's order, with the decisions Review's
 * `Fix This Photo…` menu records. Nothing here is a second copy of that logic: the rows, the split between decided
 * and open, the reason groups, the Fix ledger and the delivery-decision store are the ones Review uses, so a
 * photo settled here is settled there and the other way round.
 */
export function useCatalogueCheckQueue(project: LibraryProject, jobId: string) {
  const job = useAutomationJobsStore(state => state.jobs.find(item => item.id === jobId) ?? null);
  const scope = job?.plan.projectMethod;
  const terminal = job ? !projectMethodReviewIsLive(job) : false;
  const deliveryTerminal = job ? answerRunEnded(job) : false;
  const deliveryUnavailableReason: CatalogueDeliveryUnavailableReason = !job ? null : !terminal ? 'running' : job.status === 'interrupted' ? 'stopped' : !deliveryTerminal ? 'paused' : null;
  const { store, read, decide: answer, fixes } = useDecide(project, jobId, job);
  const [loaded, setLoaded] = useState<Rows | null>(null);
  const completed = job?.batchSummary?.completed ?? 0;
  const updatedAt = job?.updatedAt;
  const projectRef = useRef(project);
  projectRef.current = project;
  useEffect(() => {
    if (!scope) return;
    let active = true;
    void projectMethodResultRows(automationJobsDatabase, jobId, {
      finishedTargets: terminal ? scope.targets : undefined, project: projectRef.current, projectCreatedAt: scope.projectCreatedAt,
    }).then(rows => { if (active) setLoaded({ jobId, rows }); }, () => { if (active) setLoaded({ jobId, failed: true }); });
    return () => { active = false; };
  }, [completed, jobId, scope, terminal, updatedAt]);

  const versionJson = scope?.versionJson;
  const proofJson = scope?.proofJson;
  const lookDefinition = useMemo(() => {
    if (!versionJson) return null;
    try { return parseStoredGeneralImageMethodVersion(JSON.parse(versionJson))?.definition ?? null; } catch { return null; }
  }, [versionJson]);
  const parameters = useMemo(() => {
    if (!proofJson) return undefined;
    try { return parseStoredMethodSampleProof(JSON.parse(proofJson))?.parameters; } catch { return undefined; }
  }, [proofJson]);
  const photoSizes = useMemo(() => new Map(project.documents.flatMap(ref => ref.width > 0 && ref.height > 0
    ? [[ref.id, { width: ref.width, height: ref.height }] as const] : [])), [project.documents]);

  const eligiblePhotoIds = useMemo(() => new Set(projectMethodPhotos(project).map(photo => photo.id)), [project]);
  const pointCutout = useMemo(() => ({ lookDefinition, eligiblePhotoIds }), [eligiblePhotoIds, lookDefinition]);

  const current = loaded?.jobId === jobId ? loaded : null;
  const rawRows = current && 'rows' in current ? current.rows : null;
  const { ledger } = fixes;
  const entries = useMemo<readonly CatalogueCheckEntry[] | null>(() => {
    if (!rawRows || !scope) return null;
    const rows = deriveProjectMethodRowFreshness(rawRows, project, scope);
    const checks = rows.filter(row => !isPrepared(row) && !row.staleLook && !projectMethodReviewItemUnfinished(row.state));
    const partition = splitNeedCheckDecisions(checks, read, { project, scope, terminal: deliveryTerminal && terminal });
    const { rest } = splitFixedByYou(partition.unresolved, ledger?.fixes ?? [], project, jobId);
    // Use the Original chosen in Review before the run ended has no decision beside it, and still settles the photo.
    const settled = new Set(ledger ? ledgerDeliveryOriginalIds(project, scope, rows, read, partition, ledger) : []);
    const refs = new Map(project.documents.map(ref => [ref.id, ref]));
    const open = rest.filter(row => !settled.has(row.documentRefId));
    return groupNeedCheckRows(open, { lookDefinition, parameters, photoSizes }).flatMap(group => group.rows.map(row => {
      const photo = refs.get(row.documentRefId);
      return {
        row,
        group: { kind: group.kind, groupKey: group.groupKey, title: group.title, fix: group.fix },
        detail: needCheckCardDetail(row, group, terminal),
        storedReason: needCheckStoredReason(row, group),
        decidable: terminal && deliveryTerminal && partition.eligible.has(row) && Boolean(row.recordedHead) && Boolean(photo && photo.source.kind !== 'placeholder'),
      };
    }));
  }, [read, deliveryTerminal, jobId, ledger, lookDefinition, parameters, photoSizes, project, rawRows, scope, terminal]);

  const { id, createdAt } = project;
  const { begin } = fixes;
  /** What Review's menu does for Use the original and Leave it out, for every listed photo at once, all or nothing. */
  const decideEntries = useCallback((decidable: readonly CatalogueCheckEntry[], skipped: number, kind: PersonAnswer): CatalogueCheckGroupResult => {
    const made = answer(decidable.map(({ row }) => row), kind);
    return made.ok ? { ok: true, skipped, decisions: made.answers } : { ok: false };
  }, [answer]);
  const decide = useCallback((entry: CatalogueCheckEntry, kind: PersonAnswer): CatalogueCheckDecision | null => {
    const made = decideEntries(entry.decidable ? [entry] : [], 0, kind);
    return made.ok ? made.decisions[0] ?? null : null;
  }, [decideEntries]);
  const decideGroup = useCallback((entry: CatalogueCheckEntry, kind: PersonAnswer): CatalogueCheckGroupResult => {
    const { decidable, skipped } = catalogueCheckGroupMembers(entries ?? [], entry);
    return decideEntries(decidable, skipped, kind);
  }, [decideEntries, entries]);
  /**
   * The same for the listed photos (the project grid's group buttons), one photo or many. Photos with no open check,
   * or that cannot be decided here, are skipped and counted.
   */
  const decidePhotos = useCallback((refIds: readonly string[], kind: PersonAnswer): CatalogueCheckGroupResult => {
    const wanted = new Set(refIds);
    const listed = (entries ?? []).filter(item => wanted.has(item.row.documentRefId));
    const decidable = listed.filter(item => item.decidable && Boolean(item.row.recordedHead));
    return decideEntries(decidable, wanted.size - decidable.length, kind);
  }, [decideEntries, entries]);
  /** The row's own Undo: the press also leaves the project's undo order. Returns how many photos wait for the person again. */
  const undo = useCallback((made: readonly CatalogueCheckDecision[]): number => {
    const back = takeBackPress({ project: { id, createdAt }, jobId, store }, made);
    return back.ok ? back.taken : 0;
  }, [createdAt, id, jobId, store]);
  /** The menu's Ask on This Photo: the fix is recorded only once the photo has a new saved head. */
  const beginAsk = useCallback((entry: CatalogueCheckEntry) => begin(entry.row, 'ask'), [begin]);

  return {
    /** Null while the rows are being read. */
    entries,
    unavailable: Boolean(current && 'failed' in current) || !job || !scope || fixes.unreadable || !read.ok,
    live: Boolean(job) && !terminal,
    /** Why group delivery decisions cannot be recorded yet, or null when the run is finished. */
    deliveryUnavailableReason,
    /** What the click-the-product rule reads beyond a row (`canPointCutoutFix`): the run's Look and the project's method photos. */
    pointCutout,
    /** The run's Look, or null while unread: the page's Smaller Result count needs its size profile. */
    lookDefinition,
    decide, decideGroup, decidePhotos, undo, beginAsk,
    /** Whether a press is taken back, here, by Cmd+Z on the page or by the other place's Undo, and not redone since. */
    undone: deliveryUndone,
  };
}
