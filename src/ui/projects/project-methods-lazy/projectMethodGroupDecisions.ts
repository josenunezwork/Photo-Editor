import { sameProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import { decodeProjectMethodSourceHead, type ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { useMemo, useSyncExternalStore } from 'react';

export type ExportReviewedSelection = (
  keptIds: readonly string[], originalIds: readonly string[], lookName: string, hasTransparency: boolean,
) => void;

export type GroupDecisionKind = 'original' | 'omit';

export interface GroupDecisionRow {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly recordedHead: ProjectMethodSourceHead;
}

export interface GroupDecisionSnapshot {
  readonly jobId: string;
  readonly reason: string;
  readonly kind: GroupDecisionKind;
  readonly rows: readonly GroupDecisionRow[];
}

interface DecisionRecord extends GroupDecisionRow {
  readonly jobId: string;
  readonly kind: GroupDecisionKind;
  readonly decidedAt: number;
}

export type GroupDecisionRecord = Omit<DecisionRecord, 'jobId'>;
export type GroupDecisionRead = { readonly ok: true; readonly records: ReadonlyMap<string, GroupDecisionRecord> }
  | { readonly ok: false };
type WriteResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'stale' | 'storage' };

export const groupDecisionRowKey = (row: Pick<GroupDecisionRow, 'ordinal' | 'documentRefId'>) =>
  JSON.stringify([row.ordinal, row.documentRefId]);
const recordKey = (row: Pick<DecisionRecord, 'jobId' | 'ordinal' | 'documentRefId'>) =>
  JSON.stringify([row.jobId, row.ordinal, row.documentRefId]);

interface DecisionEnvelope {
  readonly records: Map<string, DecisionRecord>;
  lastDecidedAt: number;
}

export function captureGroupDecision(
  jobId: string,
  reason: string,
  kind: GroupDecisionKind,
  rows: readonly GroupDecisionRow[],
): GroupDecisionSnapshot {
  return Object.freeze({
    jobId, reason, kind,
    rows: Object.freeze(rows.map(({ ordinal, documentRefId, recordedHead }) => Object.freeze({
      ordinal, documentRefId, recordedHead: Object.freeze({ ...recordedHead }),
    }))),
  });
}

function decodeRecords(raw: string | null): DecisionEnvelope {
  const records = new Map<string, DecisionRecord>();
  if (raw === null) return { records, lastDecidedAt: 0 };
  const envelope = JSON.parse(raw) as { version?: unknown; entries?: unknown; lastDecidedAt?: unknown } | null;
  if (envelope?.version !== 1 || !Array.isArray(envelope.entries)
    || typeof envelope.lastDecidedAt !== 'number' || !Number.isSafeInteger(envelope.lastDecidedAt)
    || envelope.lastDecidedAt < 0) throw new Error('Invalid decision envelope');
  for (const value of envelope.entries as unknown[]) {
    const row = value as Partial<DecisionRecord> | null;
    const head = decodeProjectMethodSourceHead(row?.recordedHead);
    if (!row || typeof row.jobId !== 'string' || !row.jobId || typeof row.documentRefId !== 'string' || !row.documentRefId
      || typeof row.ordinal !== 'number' || !Number.isSafeInteger(row.ordinal) || row.ordinal < 0 || !head
      || (row.kind !== 'original' && row.kind !== 'omit')
      || typeof row.decidedAt !== 'number' || !Number.isSafeInteger(row.decidedAt) || row.decidedAt < 0 || row.decidedAt > envelope.lastDecidedAt) {
      throw new Error('Invalid decision record');
    }
    const record = {
      jobId: row.jobId, ordinal: row.ordinal, documentRefId: row.documentRefId,
      kind: row.kind, recordedHead: head, decidedAt: row.decidedAt,
    };
    const key = recordKey(record);
    if (records.has(key)) throw new Error('Duplicate decision record');
    records.set(key, record);
  }
  return { records, lastDecidedAt: envelope.lastDecidedAt };
}

const updateEvent = 'gimpshop-project-method-group-decisions';

export function createProjectMethodGroupDecisions(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  storage = () => window.localStorage,
) {
  const key = `gimpshop.projectMethodGroupDecisions:${JSON.stringify([project.id, project.createdAt])}`;
  const cache = new Map<string, GroupDecisionRead>();

  function load(jobId: string): GroupDecisionRead {
    try {
      const records = new Map<string, GroupDecisionRecord>();
      for (const entry of decodeRecords(storage().getItem(key)).records.values()) {
        if (entry.jobId !== jobId) continue;
        const { kind, ordinal, documentRefId, recordedHead, decidedAt } = entry;
        records.set(groupDecisionRowKey(entry), { kind, ordinal, documentRefId, recordedHead, decidedAt });
      }
      return { ok: true, records };
    } catch {
      return { ok: false };
    }
  }

  function update(change: (envelope: DecisionEnvelope) => WriteResult): WriteResult {
    try {
      const local = storage();
      const envelope = decodeRecords(local.getItem(key));
      const result = change(envelope);
      if (!result.ok) return result;
      local.setItem(key, JSON.stringify({
        version: 1, lastDecidedAt: envelope.lastDecidedAt, entries: [...envelope.records.values()],
      }));
    } catch {
      return { ok: false, reason: 'storage' };
    }
    cache.clear();
    window.dispatchEvent(new CustomEvent(updateEvent, { detail: key }));
    return { ok: true };
  }

  return {
    load,
    snapshot(jobId: string): GroupDecisionRead {
      const cached = cache.get(jobId);
      if (cached) return cached;
      const result = load(jobId);
      cache.set(jobId, result);
      return result;
    },
    setGroupDecision(snapshot: GroupDecisionSnapshot): WriteResult {
      return update(envelope => {
        const { records } = envelope;
        const keys = new Set(snapshot.rows.map(row => groupDecisionRowKey(row)));
        if (!snapshot.jobId || !snapshot.reason || !keys.size || keys.size !== snapshot.rows.length
          || (snapshot.kind !== 'original' && snapshot.kind !== 'omit')) return { ok: false, reason: 'stale' };
        const decidedAt = Math.max(Date.now(), envelope.lastDecidedAt + 1);
        if (!Number.isSafeInteger(decidedAt)) return { ok: false, reason: 'storage' };
        for (const row of snapshot.rows) {
          const { ordinal, documentRefId } = row;
          const recordedHead = decodeProjectMethodSourceHead(row.recordedHead);
          const key = recordKey({ ordinal, documentRefId, jobId: snapshot.jobId });
          const previous = records.get(key);
          if (!documentRefId || !Number.isSafeInteger(ordinal) || ordinal < 0 || !recordedHead
            || previous && sameProjectMethodSourceHead(previous.recordedHead, recordedHead)) {
            return { ok: false, reason: 'stale' };
          }
          records.set(key, { ordinal, documentRefId, recordedHead, jobId: snapshot.jobId, kind: snapshot.kind, decidedAt });
        }
        envelope.lastDecidedAt = decidedAt;
        return { ok: true };
      });
    },
    undo(snapshot: { readonly jobId: string; readonly entries: readonly GroupDecisionRecord[] }): WriteResult {
      return update(({ records }) => {
        let removed = false;
        for (const entry of snapshot.entries) {
          const key = recordKey({ ...entry, jobId: snapshot.jobId });
          const current = records.get(key);
          if (current && current.kind === entry.kind && current.decidedAt === entry.decidedAt
            && sameProjectMethodSourceHead(current.recordedHead, entry.recordedHead)) {
            records.delete(key);
            removed = true;
          }
        }
        return removed ? { ok: true } : { ok: false, reason: 'stale' };
      });
    },
    subscribe(listener: () => void) {
      const refresh = () => { cache.clear(); listener(); };
      const onUpdate = (event: Event) => {
        if (event instanceof CustomEvent && event.detail === key) refresh();
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) refresh();
      };
      window.addEventListener(updateEvent, onUpdate);
      window.addEventListener('storage', onStorage);
      return () => {
        window.removeEventListener(updateEvent, onUpdate);
        window.removeEventListener('storage', onStorage);
      };
    },
  };
}

export type GroupDecisionStore = ReturnType<typeof createProjectMethodGroupDecisions>;

/**
 * The one-photo delivery decision that Use the original and Leave it out stand for. Review's card menu and the
 * project page's check strip both record it here, so a photo decided in one place reads as decided in the other
 * and is undone the same way.
 */
export function decideOnePhoto(
  store: Pick<GroupDecisionStore, 'setGroupDecision'>,
  jobId: string,
  row: GroupDecisionRow,
  kind: 'original' | 'left-out',
) {
  return store.setGroupDecision(captureGroupDecision(jobId, 'fix-this-photo', kind === 'original' ? 'original' : 'omit',
    [{ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: row.recordedHead }]));
}

export function useProjectMethodGroupDecisions(project: Pick<LibraryProject, 'id' | 'createdAt'>, jobId: string) {
  const { id, createdAt } = project;
  const store = useMemo(() => createProjectMethodGroupDecisions({ id, createdAt }), [id, createdAt]);
  const read = useSyncExternalStore(store.subscribe, () => store.snapshot(jobId));
  return { store, read };
}
