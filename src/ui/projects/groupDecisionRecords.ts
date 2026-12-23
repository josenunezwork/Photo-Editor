import { decodeProjectMethodSourceHead, type ProjectMethodSourceHead } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';

/**
 * How Review's delivery decisions are saved on this device, for readers that must stay small: the project page and the
 * hub's cards load this at start-up. Deciding and undoing are in `projectMethodGroupDecisions.ts`.
 */
export type GroupDecisionKind = 'original' | 'omit';

export interface GroupDecisionRow {
  readonly ordinal: number;
  readonly documentRefId: string;
  readonly recordedHead: ProjectMethodSourceHead;
}

export interface DecisionRecord extends GroupDecisionRow {
  readonly jobId: string;
  readonly kind: GroupDecisionKind;
  readonly decidedAt: number;
  /**
   * The photos' shared hold reason. Optional and additive: records written before it existed have none, some later ones
   * have Review's group key instead, and an existing record is never rewritten.
   */
  readonly reason?: string;
}

export interface DecisionEnvelope {
  readonly records: Map<string, DecisionRecord>;
  lastDecidedAt: number;
}

type ProjectKey = Pick<LibraryProject, 'id' | 'createdAt'>;

const KEY_PREFIX = 'gimpshop.projectMethodGroupDecisions:';
const updateEvent = 'gimpshop-project-method-group-decisions';
const MAX_REASON_LENGTH = 512;

export const groupDecisionsKey = (project: ProjectKey) => `${KEY_PREFIX}${JSON.stringify([project.id, project.createdAt])}`;

export const storableReason = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_REASON_LENGTH;

export const recordKey = (row: Pick<DecisionRecord, 'jobId' | 'ordinal' | 'documentRefId'>) =>
  JSON.stringify([row.jobId, row.ordinal, row.documentRefId]);

/** Validates the whole envelope; throws on anything unexpected so callers fail closed. */
export function decodeRecords(raw: string | null): DecisionEnvelope {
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

/** Every saved decision of the project, whichever run it was made in; null when they cannot be read. */
export function loadGroupDecisions(project: ProjectKey): readonly DecisionRecord[] | null {
  try {
    return [...decodeRecords(window.localStorage.getItem(groupDecisionsKey(project))).records.values()];
  } catch {
    return null;
  }
}

/** Tells this tab's readers that the decisions saved under `key` changed; other tabs hear the storage event. */
export function announceGroupDecisions(key: string): void {
  window.dispatchEvent(new CustomEvent(updateEvent, { detail: key }));
}

/** Reports saved changes from this tab and others: of one project's key, or of every project without one. */
export function subscribeGroupDecisions(listener: () => void, key?: string): () => void {
  const ours = (changed: unknown) => typeof changed === 'string' && (key === undefined ? changed.startsWith(KEY_PREFIX) : changed === key);
  const onUpdate = (event: Event) => {
    if (event instanceof CustomEvent && ours(event.detail)) listener();
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || ours(event.key)) listener();
  };
  window.addEventListener(updateEvent, onUpdate);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(updateEvent, onUpdate);
    window.removeEventListener('storage', onStorage);
  };
}
