import { normalizeHoldReason } from '@/lib/automation/project/context/contextTypes';
import { sameProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodPlan';
import { decodeProjectMethodSourceHead, type ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { useMemo, useSyncExternalStore } from 'react';
import type { ProjectMethodFailureSummary } from './projectMethodFlow';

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
  /**
   * The snapshot's reason (Review's group key). Optional and additive: records written before it existed have none,
   * and an existing record is never rewritten to gain one.
   */
  readonly reason?: string;
}

export type GroupDecisionRecord = Omit<DecisionRecord, 'jobId' | 'reason'>;

/** One stored decision across every run of the project; `reason` is `'unknown'` for records saved without one. */
export interface GroupDecisionHistoryRecord extends GroupDecisionRecord {
  readonly jobId: string;
  readonly reason: string;
}
export type GroupDecisionHistoryRead = { readonly ok: true; readonly records: readonly GroupDecisionHistoryRecord[] }
  | { readonly ok: false };

/** The newest decisions kept by `loadProjectHistory`. */
export const MAX_GROUP_DECISION_HISTORY = 200;
const MAX_REASON_LENGTH = 512;
const storableReason = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_REASON_LENGTH;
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
    // An invalid reason reads as absent rather than failing the envelope: it is context, not a decision.
    const record: DecisionRecord = {
      jobId: row.jobId, ordinal: row.ordinal, documentRefId: row.documentRefId,
      kind: row.kind, recordedHead: head, decidedAt: row.decidedAt,
      ...(storableReason(row.reason) ? { reason: row.reason } : {}),
    };
    const key = recordKey(record);
    if (records.has(key)) throw new Error('Duplicate decision record');
    records.set(key, record);
  }
  return { records, lastDecidedAt: envelope.lastDecidedAt };
}

const updateEvent = 'gimpshop-project-method-group-decisions';

/**
 * A tab still running code from before `reason` existed decodes known fields only and re-serializes every entry, so a
 * reason on the entry is lost on its next write. Reasons are therefore also kept under their own key, which that code
 * never touches, keyed by record and `decidedAt` so a reason never attaches to a later decision of the same photo.
 */
const reasonKey = (record: Pick<DecisionRecord, 'jobId' | 'ordinal' | 'documentRefId' | 'decidedAt'>) =>
  JSON.stringify([record.jobId, record.ordinal, record.documentRefId, record.decidedAt]);

function decodeReasons(raw: string | null): ReadonlyMap<string, string> {
  const reasons = new Map<string, string>();
  try {
    const parsed = raw === null ? null : JSON.parse(raw) as { version?: unknown; reasons?: unknown } | null;
    if (parsed?.version !== 1 || typeof parsed.reasons !== 'object' || parsed.reasons === null) return reasons;
    for (const [key, value] of Object.entries(parsed.reasons)) if (storableReason(value)) reasons.set(key, value);
  } catch {
    // Reasons are context, not decisions: an unreadable side record reads as no reasons.
  }
  return reasons;
}

export function createProjectMethodGroupDecisions(
  project: Pick<LibraryProject, 'id' | 'createdAt'>,
  storage = () => window.localStorage,
) {
  const key = `gimpshop.projectMethodGroupDecisions:${JSON.stringify([project.id, project.createdAt])}`;
  const reasonsStorageKey = `gimpshop.projectMethodGroupDecisionReasons:${JSON.stringify([project.id, project.createdAt])}`;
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

  /** Every run's decisions, newest first, capped; `load`, `update` and the storage key are unchanged by it. */
  function loadProjectHistory(): GroupDecisionHistoryRead {
    try {
      const local = storage();
      const kept = decodeReasons(local.getItem(reasonsStorageKey));
      const records = [...decodeRecords(local.getItem(key)).records.values()]
        .map(({ jobId, kind, ordinal, documentRefId, recordedHead, decidedAt, reason }): GroupDecisionHistoryRecord => ({
          jobId, kind, ordinal, documentRefId, recordedHead, decidedAt,
          reason: reason ?? kept.get(reasonKey({ jobId, ordinal, documentRefId, decidedAt })) ?? 'unknown',
        }))
        .sort((a, b) => b.decidedAt - a.decidedAt || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0)
          || a.ordinal - b.ordinal || (a.documentRefId < b.documentRefId ? -1 : a.documentRefId > b.documentRefId ? 1 : 0))
        .slice(0, MAX_GROUP_DECISION_HISTORY);
      return { ok: true, records };
    } catch {
      return { ok: false };
    }
  }

  function update(change: (envelope: DecisionEnvelope) => WriteResult): WriteResult {
    try {
      const local = storage();
      const envelope = decodeRecords(local.getItem(key));
      const kept = decodeReasons(local.getItem(reasonsStorageKey));
      const result = change(envelope);
      if (!result.ok) return result;
      // Written first as a superset: every kept reason plus the ones being saved. Pruning to the saved records waits
      // until the decisions write commits, so a failure between the two writes never drops a surviving record's
      // reason; a reason left for a removed record matches nothing (keyed by `decidedAt`) and the next write prunes it.
      const reasons: Record<string, string> = {};
      const saved: Record<string, string> = {};
      for (const [reasonId, reason] of kept) reasons[reasonId] = reason;
      for (const record of envelope.records.values()) {
        const reasonId = reasonKey(record);
        const reason = record.reason ?? kept.get(reasonId);
        if (reason !== undefined) reasons[reasonId] = saved[reasonId] = reason;
      }
      const writeReasons = (value: Record<string, string>) => {
        try {
          local.setItem(reasonsStorageKey, JSON.stringify({ version: 1, reasons: value }));
        } catch {
          // Best effort: the entry's own reason still carries it for tabs on this code.
        }
      };
      writeReasons(reasons);
      local.setItem(key, JSON.stringify({
        version: 1, lastDecidedAt: envelope.lastDecidedAt, entries: [...envelope.records.values()],
      }));
      writeReasons(saved);
    } catch {
      return { ok: false, reason: 'storage' };
    }
    cache.clear();
    window.dispatchEvent(new CustomEvent(updateEvent, { detail: key }));
    return { ok: true };
  }

  return {
    load,
    loadProjectHistory,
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
          records.set(key, {
            ordinal, documentRefId, recordedHead, jobId: snapshot.jobId, kind: snapshot.kind, decidedAt,
            ...(storableReason(snapshot.reason) ? { reason: snapshot.reason } : {}),
          });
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

type HoldFailure = Pick<ProjectMethodFailureSummary, 'failures' | 'failedCapability'>;

/** The run's own hold reason for a held row: its first recorded failure token, as the run wrote it (not normalised). */
export function holdFailureReason(failure: HoldFailure | undefined): string {
  return failure?.failures[0] ?? failure?.failedCapability?.code ?? '';
}

/**
 * The one-photo delivery decision that Use the original and Leave it out stand for. Review's card menu and the
 * project page's check strip both record it here, so a photo decided in one place reads as decided in the other
 * and is undone the same way.
 */
export function decideOnePhoto(
  store: Pick<GroupDecisionStore, 'setGroupDecision'>,
  jobId: string,
  row: GroupDecisionRow & { readonly failure?: HoldFailure },
  kind: 'original' | 'left-out',
) {
  return store.setGroupDecision(onePhotoDecision(jobId, row, kind));
}

/** What `decideOnePhoto` stores. */
export function onePhotoDecision(
  jobId: string,
  row: GroupDecisionRow & { readonly failure?: HoldFailure },
  kind: 'original' | 'left-out',
): GroupDecisionSnapshot {
  // The photo's own hold reason, as a closed token (never the raw failure text); the group key when there is none.
  const held = row.failure ? normalizeHoldReason(holdFailureReason(row.failure)) : 'unknown';
  const reason = held === 'unknown' ? 'fix-this-photo' : held;
  return captureGroupDecision(jobId, reason, kind === 'original' ? 'original' : 'omit',
    [{ ordinal: row.ordinal, documentRefId: row.documentRefId, recordedHead: row.recordedHead }]);
}

export function useProjectMethodGroupDecisions(project: Pick<LibraryProject, 'id' | 'createdAt'>, jobId: string) {
  const { id, createdAt } = project;
  const store = useMemo(() => createProjectMethodGroupDecisions({ id, createdAt }), [id, createdAt]);
  const read = useSyncExternalStore(store.subscribe, () => store.snapshot(jobId));
  return { store, read };
}
