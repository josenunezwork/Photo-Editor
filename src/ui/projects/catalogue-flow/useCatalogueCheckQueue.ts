import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useProjectMethodFixes } from '@/ui/projects/project-methods-lazy/ProjectMethodFixMenu';
import { deriveProjectMethodRowFreshness, projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { captureGroupDecision, decideOnePhoto, groupDecisionRowKey, useProjectMethodGroupDecisions, type GroupDecisionRecord } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { groupNeedCheckRows, needCheckCardDetail, needCheckDeliveryChoices, splitFixedByYou, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { projectMethodReviewIsLive, projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';

export interface CatalogueCheckEntry {
  readonly row: ProjectMethodResultRow;
  /** The reason in plain words (`title`) and what usually fixes it (`fix`), as Review groups it. */
  readonly group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'groupKey' | 'title' | 'fix'>;
  readonly detail: string | null;
  /** Use the original and Leave it out can be recorded for this photo here. */
  readonly decidable: boolean;
}

export interface CatalogueCheckDecision {
  readonly row: ProjectMethodResultRow;
  readonly kind: 'original' | 'left-out';
  /** The saved delivery decision, when the row was eligible for one; Undo removes exactly this record. */
  readonly record: GroupDecisionRecord | null;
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
  const decisions = useProjectMethodGroupDecisions(project, jobId);
  const fixes = useProjectMethodFixes(project, jobId);
  const [loaded, setLoaded] = useState<Rows | null>(null);
  const updatedAt = job?.updatedAt;
  const projectRef = useRef(project);
  projectRef.current = project;
  useEffect(() => {
    if (!scope || !terminal) return;
    let active = true;
    void projectMethodResultRows(automationJobsDatabase, jobId, {
      finishedTargets: scope.targets, project: projectRef.current, projectCreatedAt: scope.projectCreatedAt,
    }).then(rows => { if (active) setLoaded({ jobId, rows }); }, () => { if (active) setLoaded({ jobId, failed: true }); });
    return () => { active = false; };
  }, [jobId, scope, terminal, updatedAt]);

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

  const current = loaded?.jobId === jobId ? loaded : null;
  const rawRows = current && 'rows' in current ? current.rows : null;
  const ledgerFixes = fixes.ledger?.fixes;
  const entries = useMemo<readonly CatalogueCheckEntry[] | null>(() => {
    if (!rawRows || !scope || !terminal) return null;
    const rows = deriveProjectMethodRowFreshness(rawRows, project, scope);
    const checks = rows.filter(row => !isPrepared(row) && !row.staleLook && !projectMethodReviewItemUnfinished(row.state));
    const partition = splitNeedCheckDecisions(checks, decisions.read, { project, scope, terminal: deliveryTerminal && terminal });
    const { rest } = splitFixedByYou(partition.unresolved, ledgerFixes ?? [], project, jobId);
    const refs = new Map(project.documents.map(ref => [ref.id, ref]));
    return groupNeedCheckRows(rest, { lookDefinition, parameters, photoSizes }).flatMap(group => group.rows.map(row => {
      const photo = refs.get(row.documentRefId);
      return {
        row,
        group: { kind: group.kind, groupKey: group.groupKey, title: group.title, fix: group.fix },
        detail: needCheckCardDetail(row, group, terminal),
        decidable: partition.eligible.has(row) && Boolean(row.recordedHead) && Boolean(photo && photo.source.kind !== 'placeholder'),
      };
    }));
  }, [decisions.read, deliveryTerminal, jobId, ledgerFixes, lookDefinition, parameters, photoSizes, project, rawRows, scope, terminal]);

  const { store } = decisions;
  const { record, clear, begin } = fixes;
  /** What Review's menu does for Use the original and Leave it out: the ledger record, then the delivery decision. */
  const decide = useCallback((entry: CatalogueCheckEntry, kind: 'original' | 'left-out'): CatalogueCheckDecision | null => {
    const { row } = entry;
    if (!entry.decidable || !row.recordedHead || !record(row, kind)) return null;
    const saved = decideOnePhoto(store, jobId, { ...row, recordedHead: row.recordedHead }, kind);
    if (!saved.ok) { clear(row); return null; }
    const read = store.load(jobId);
    return { row, kind, record: read.ok ? read.records.get(groupDecisionRowKey(row)) ?? null : null };
  }, [clear, jobId, record, store]);
  /**
   * The same two records for every decidable photo held for the entry's reason, all or nothing: the ledger records
   * one by one, then every delivery decision in one store write; any failure takes back what was written.
   */
  const decideGroup = useCallback((entry: CatalogueCheckEntry, kind: 'original' | 'left-out'): CatalogueCheckGroupResult => {
    const { decidable, skipped } = catalogueCheckGroupMembers(entries ?? [], entry);
    if (decidable.length === 0) return { ok: false };
    const written: ProjectMethodResultRow[] = [];
    const takeBack = () => { for (const row of written) clear(row); };
    for (const { row } of decidable) {
      if (!record(row, kind)) { takeBack(); return { ok: false }; }
      written.push(row);
    }
    const saved = store.setGroupDecision(captureGroupDecision(jobId, 'fix-this-photo', kind === 'original' ? 'original' : 'omit',
      decidable.map(({ row }) => ({ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: row.recordedHead! }))));
    if (!saved.ok) { takeBack(); return { ok: false }; }
    const read = store.load(jobId);
    return {
      ok: true, skipped,
      decisions: decidable.map(({ row }) => ({ row, kind, record: read.ok ? read.records.get(groupDecisionRowKey(row)) ?? null : null })),
    };
  }, [clear, entries, jobId, record, store]);
  /**
   * Review's Undo for one press's decisions plus the menu's Clear Recorded Fix: those photos need a check again.
   * Only a photo whose saved decision is still the one the press wrote is taken back; a photo decided again since
   * (Review, another tab) keeps both of its records. Returns how many photos were taken back; 0 means none were.
   */
  const undo = useCallback((decisions: readonly CatalogueCheckDecision[]): number => {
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
    for (const decision of current) clear(decision.row);
    return current.length;
  }, [clear, jobId, store]);
  /** The menu's Ask on This Photo: the fix is recorded only once the photo has a new saved head. */
  const beginAsk = useCallback((entry: CatalogueCheckEntry) => begin(entry.row, 'ask'), [begin]);

  return {
    /** Null while the rows are being read. */
    entries,
    unavailable: Boolean(current && 'failed' in current) || !job || !scope || fixes.unreadable || !decisions.read.ok,
    live: Boolean(job) && !terminal,
    decide, decideGroup, undo, beginAsk,
  };
}
