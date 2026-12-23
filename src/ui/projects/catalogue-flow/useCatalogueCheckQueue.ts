import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useProjectMethodFixes } from '@/ui/projects/project-methods-lazy/ProjectMethodFixMenu';
import type { RecordedProjectMethodFixes } from '@/ui/projects/projectMethodFixes';
import { projectMethodPhotos } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { deriveProjectMethodRowFreshness, projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { captureGroupDecision, onePhotoDecision, groupDecisionRowKey, holdFailureReason, useProjectMethodGroupDecisions, type GroupDecisionRecord } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { groupNeedCheckRows, ledgerDeliveryOriginalIds, needCheckCardDetail, needCheckDeliveryChoices, needCheckStoredReason, splitFixedByYou, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { currentPress, deliveryUndone, recordDeliveryStep, settleDeliveryStep } from './deliveryStep';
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

export interface CatalogueCheckDecision {
  readonly row: ProjectMethodResultRow;
  readonly kind: 'original' | 'left-out';
  /** The saved delivery decision, when the row was eligible for one; Undo removes exactly this record. */
  readonly record: GroupDecisionRecord | null;
  /**
   * The press's whole Fix ledger write, shared by every decision of the press. Undo clears this photo's record from
   * it only while it is still that record, and puts back the record it replaced, so an earlier decision returns.
   */
  readonly ledger?: RecordedProjectMethodFixes;
}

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

/**
 * The reason a group press stores: the members' shared hold token, normalised as `decideOnePhoto` stores it for one
 * photo, so the project's context learns from group presses too. `'fix-this-photo'` when the members' reasons differ
 * or any is unknown (never the raw failure text).
 */
export function catalogueCheckGroupReason(rows: readonly Pick<ProjectMethodResultRow, 'failure'>[]): string {
  const tokens = new Set(rows.map(row => row.failure ? normalizeHoldReason(holdFailureReason(row.failure)) : 'unknown'));
  const [only] = tokens;
  return tokens.size === 1 && only !== undefined && only !== 'unknown' ? only : 'fix-this-photo';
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
  const deliveryTerminal = job?.status === 'succeeded' || job?.status === 'failed' || job?.status === 'cancelled';
  const deliveryUnavailableReason: CatalogueDeliveryUnavailableReason = !job ? null : !terminal ? 'running' : job.status === 'interrupted' ? 'stopped' : !deliveryTerminal ? 'paused' : null;
  const decisions = useProjectMethodGroupDecisions(project, jobId);
  const fixes = useProjectMethodFixes(project, jobId, job, decisions.read);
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
    const partition = splitNeedCheckDecisions(checks, decisions.read, { project, scope, terminal: deliveryTerminal && terminal });
    const { rest } = splitFixedByYou(partition.unresolved, ledger?.fixes ?? [], project, jobId);
    // Use the Original chosen in Review before the run ended has no decision beside it, and still settles the photo.
    const settled = new Set(ledger ? ledgerDeliveryOriginalIds(project, scope, rows, decisions.read, partition, ledger) : []);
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
  }, [decisions.read, deliveryTerminal, jobId, ledger, lookDefinition, parameters, photoSizes, project, rawRows, scope, terminal]);

  const { store } = decisions;
  const { id, createdAt } = project;
  const { recordMany, clearMany, begin } = fixes;
  /**
   * Review's Undo for one press's decisions plus the menu's Clear Recorded Fix: those photos need a check again.
   * Only a photo whose saved decision is still the one the press wrote is taken back; a photo decided again since
   * (Review, another tab) keeps both of its records. A photo's ledger record is cleared only while it is still the
   * one the press wrote: a fix made since (by hand, with Ask) stays, and the photo reads as fixed, not as needing a
   * check. Where the press replaced an earlier record of the photo, that record is put back, not cleared with it.
   * One ledger write per press undone. Returns how many photos' decisions were taken back; 0 means none were.
   */
  const takeBack = useCallback((decisions: readonly CatalogueCheckDecision[]): number => {
    const withRecord = decisions.filter(decision => decision.record);
    let current: readonly CatalogueCheckDecision[] = decisions;
    if (withRecord.length > 0) {
      const read = store.load(jobId);
      if (!read.ok) return 0;
      const unchanged = new Set(withRecord.filter(({ record }) => {
        const saved = read.records.get(groupDecisionRowKey(record!));
        return saved && saved.kind === record!.kind && saved.decidedAt === record!.decidedAt
          && saved.documentRefId === record!.documentRefId;
      }));
      if (unchanged.size === 0 || !store.undo({ jobId, entries: [...unchanged].map(({ record }) => record!) }).ok) return 0;
      current = decisions.filter(decision => !decision.record || unchanged.has(decision));
    }
    const byWrite = new Map<RecordedProjectMethodFixes | undefined, CatalogueCheckDecision[]>();
    for (const decision of current) byWrite.set(decision.ledger, [...byWrite.get(decision.ledger) ?? [], decision]);
    for (const [ledger, made] of byWrite) clearMany(made.map(({ row }) => row), ledger);
    return current.length;
  }, [clearMany, jobId, store]);
  /** What Review's menu does for Use the original and Leave it out: the ledger record, then the delivery decision. */
  const decide = useCallback((entry: CatalogueCheckEntry, kind: 'original' | 'left-out'): CatalogueCheckDecision | null => {
    const { row } = entry;
    if (!entry.decidable || !row.recordedHead) return null;
    const written = recordMany([row], kind);
    if (!written) return null;
    const snapshot = onePhotoDecision(jobId, { ...row, recordedHead: row.recordedHead }, kind);
    if (!store.setGroupDecision(snapshot).ok) { clearMany([row], written); return null; }
    const read = store.load(jobId);
    const decision = { row, kind, record: read.ok ? read.records.get(groupDecisionRowKey(row)) ?? null : null, ledger: written };
    recordDeliveryStep({ project: { id, createdAt }, store, snapshot, ledger: written, decisions: [decision], takeBack });
    return decision;
  }, [clearMany, createdAt, id, jobId, recordMany, store, takeBack]);
  /**
   * The same two records for every decidable photo held for the entry's reason, all or nothing: every ledger record
   * in one write, then every delivery decision in one store write; a failed delivery write takes back, in one more
   * ledger write, exactly the ledger records this press wrote.
   */
  const decideEntries = useCallback((decidable: readonly CatalogueCheckEntry[], skipped: number, kind: 'original' | 'left-out'): CatalogueCheckGroupResult => {
    if (decidable.length === 0) return { ok: false };
    const rows = decidable.map(({ row }) => row);
    const written = recordMany(rows, kind);
    if (!written) return { ok: false };
    const snapshot = captureGroupDecision(jobId, catalogueCheckGroupReason(rows), kind === 'original' ? 'original' : 'omit',
      decidable.map(({ row }) => ({ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: row.recordedHead! })));
    if (!store.setGroupDecision(snapshot).ok) { clearMany(rows, written); return { ok: false }; }
    const read = store.load(jobId);
    const decisions = rows.map(row => ({ row, kind, record: read.ok ? read.records.get(groupDecisionRowKey(row)) ?? null : null, ledger: written }));
    recordDeliveryStep({ project: { id, createdAt }, store, snapshot, ledger: written, decisions, takeBack });
    return { ok: true, skipped, decisions };
  }, [clearMany, createdAt, id, jobId, recordMany, store, takeBack]);
  const decideGroup = useCallback((entry: CatalogueCheckEntry, kind: 'original' | 'left-out'): CatalogueCheckGroupResult => {
    const { decidable, skipped } = catalogueCheckGroupMembers(entries ?? [], entry);
    return decideEntries(decidable, skipped, kind);
  }, [decideEntries, entries]);
  /**
   * The same records for the listed photos (the project grid's group buttons), one photo or many, all or nothing.
   * Photos with no open check, or that cannot be decided here, are skipped and counted.
   */
  const decidePhotos = useCallback((refIds: readonly string[], kind: 'original' | 'left-out'): CatalogueCheckGroupResult => {
    const wanted = new Set(refIds);
    const listed = (entries ?? []).filter(item => wanted.has(item.row.documentRefId));
    const decidable = listed.filter(item => item.decidable && Boolean(item.row.recordedHead));
    return decideEntries(decidable, wanted.size - decidable.length, kind);
  }, [decideEntries, entries]);
  /** The strip's and the row's own Undo: the press also leaves the project's undo order. */
  const undo = useCallback((made: readonly CatalogueCheckDecision[]): number => {
    const decisions = currentPress(made);
    const taken = takeBack(decisions);
    settleDeliveryStep(decisions, taken);
    return taken;
  }, [takeBack]);
  /** The menu's Ask on This Photo: the fix is recorded only once the photo has a new saved head. */
  const beginAsk = useCallback((entry: CatalogueCheckEntry) => begin(entry.row, 'ask'), [begin]);

  return {
    /** Null while the rows are being read. */
    entries,
    unavailable: Boolean(current && 'failed' in current) || !job || !scope || fixes.unreadable || !decisions.read.ok,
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
