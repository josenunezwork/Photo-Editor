import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { parseStoredGeneralImageMethodVersion } from '@/lib/automation/generalImage/methodProtocol';
import { parseStoredMethodSampleProof } from '@/lib/automation/generalImage/methodSampleProof';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useProjectMethodFixes } from '@/ui/projects/project-methods-lazy/ProjectMethodFixMenu';
import { deriveProjectMethodRowFreshness, projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { decideOnePhoto, groupDecisionRowKey, useProjectMethodGroupDecisions, type GroupDecisionRecord } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { groupNeedCheckRows, needCheckCardDetail, splitFixedByYou, splitNeedCheckDecisions, type ProjectMethodNeedCheckGroup } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { projectMethodReviewIsLive, projectMethodReviewItemUnfinished } from '@/ui/projects/projectMethodReviewModel';

export interface CatalogueCheckEntry {
  readonly row: ProjectMethodResultRow;
  /** The reason in plain words (`title`) and what usually fixes it (`fix`), as Review groups it. */
  readonly group: Pick<ProjectMethodNeedCheckGroup, 'kind' | 'title' | 'fix'>;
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
        group: { kind: group.kind, title: group.title, fix: group.fix },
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
  /** Review's Undo for a decision plus the menu's Clear Recorded Fix: the photo needs a check again. */
  const undo = useCallback((decision: CatalogueCheckDecision): boolean => {
    if (decision.record && !store.undo({ jobId, entries: [decision.record] }).ok) return false;
    clear(decision.row);
    return true;
  }, [clear, jobId, store]);
  /** The menu's Ask on This Photo: the fix is recorded only once the photo has a new saved head. */
  const beginAsk = useCallback((entry: CatalogueCheckEntry) => begin(entry.row, 'ask'), [begin]);

  return {
    /** Null while the rows are being read. */
    entries,
    unavailable: Boolean(current && 'failed' in current) || !job || !scope || fixes.unreadable || !decisions.read.ok,
    live: Boolean(job) && !terminal,
    decide, undo, beginAsk,
  };
}
