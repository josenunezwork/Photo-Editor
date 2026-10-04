import { readExactDataRecord } from '@/lib/automation/core/index';
import { arrowText } from '@/lib/shell/copyFormat';

/**
 * AX21 — the durable Library restore point for one Interactive Agent Run.
 *
 * One record, three ids, no prose. At the operator's own Run press, a
 * Library-tracked document gets one ordinary Library version minted through
 * the existing, already-safe versioning path (`pushProjectDocumentVersion`),
 * and this record — stored on the run-history row — remembers where those
 * pre-run bytes durably live. The pointer that survives head moves is
 * `tileDocumentId`: after the mint the captured bytes are the ref's HEAD, and
 * a later Save Version archives them into `versions[]`, but the tile id keeps
 * resolving either way.
 *
 * ## What this record is NOT
 * It is NOT a byte-exact in-place restore (that is IMP61C Half B, unbuilt and
 * unclaimed). Reopening the pointed-at version opens a NEW document tab under
 * remapped document and layer identities (`useDocumentIO.ts`,
 * `remapImportedProjectIds`); it does not change the document the operator is
 * working in, it does not preserve document identity, and edits made after
 * the snapshot are not in it. Every user-facing surface that offers this
 * record must say so.
 *
 * ## Privacy
 * Ids and integers only: no title, no project name, no run label, no pixels,
 * no paths. The reopen surface resolves display text from the live Library
 * ref at press time; storing a second copy of user text here could only go
 * stale. The run-history database is LOCAL-ONLY (see
 * `agentRunHistoryStore.ts`), and the Library version history it points into
 * is itself LOCAL-ONLY by allowlist (`src/lib/library/types.ts`).
 *
 * This module is DOM-free, React-free, store-free, and I/O-free.
 */

export const AGENT_RUN_RESTORE_POINT_VERSION = 'agent-run-restore-point-v1' as const;

/**
 * Every id this record stores comes from `createId(prefix)`
 * (`src/model/Layer.ts`): `${prefix}-${crypto.randomUUID()}`, or on the
 * non-crypto fallback branch `${prefix}-${Date.now().toString(36)}-` plus a
 * base36 tail. Both branches emit only ASCII alphanumerics and hyphens with
 * an alphanumeric first character, so this grammar admits them exactly, plus
 * `._:` for forward compatibility with other bounded id mints. Bounded on
 * both ends so a hostile stored row cannot grow.
 */
const RESTORE_POINT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

/** ECMAScript maximum Date time value; mirrors the history store's bound. */
const MAX_CAPTURED_AT_MS = 8.64e15;

const FIDELITIES = ['editable', 'flattened'] as const;
export type AgentRunRestorePointFidelityV1 = (typeof FIDELITIES)[number];

export interface AgentRunRestorePointV1 {
  readonly version: typeof AGENT_RUN_RESTORE_POINT_VERSION;
  /** The Library project holding the tracked document ref. */
  readonly projectId: string;
  /** The document ref whose version history holds the pre-run entry. */
  readonly refId: string;
  /** The durable tile copy holding the pre-run bytes. Survives head moves. */
  readonly tileDocumentId: string;
  /** Epoch ms the pre-run capture completed. */
  readonly capturedAt: number;
  /** The live `Document.revision` at capture. */
  readonly revisionAtCapture: number;
  /** The fidelity storage actually recorded — what came back, never what was asked. */
  readonly fidelity: AgentRunRestorePointFidelityV1;
}

/**
 * The closed reasons a mint can refuse. Every refusal degrades to exactly
 * today's behaviour — the run proceeds, visibly not snapshot-protected — and
 * never blocks or fails the run.
 */
export type AgentRunRestorePointRefusalV1 =
  | 'document-not-in-library'
  | 'document-source-not-snapshot'
  | 'version-slots-full'
  | 'snapshot-capacity-unavailable'
  | 'capture-failed'
  | 'library-write-refused';

/**
 * Operator-facing refusal copy. Exhaustive by `Record` over the closed union
 * — no fallback branch, so an added refusal code without copy is a compile
 * error, not a blank notice. Each string completes the sentence
 * "This run is not snapshot-protected — …".
 */
export const AGENT_RUN_RESTORE_POINT_REFUSAL_COPY: Readonly<
  Record<AgentRunRestorePointRefusalV1, string>
> = Object.freeze({
  'document-not-in-library':
    'this document is not tracked in a Library project. Add this document to a Library project to get a restore point.',
  'document-source-not-snapshot':
    'this document’s Library entry is file-backed, not a stored snapshot, so no version can be saved for it.',
  'version-slots-full':
    `all of this document’s Library version slots are in use, so no Library restore point was saved. To save a separate project file, use ${arrowText('File', 'Save Project As…')} and confirm the browser saved it. This does not free a Library version slot.`,
  'snapshot-capacity-unavailable':
    'this document is too large for this device’s Library snapshot storage, so no pre-run version was saved.',
  'capture-failed':
    'the pre-run capture failed, so no version was saved.',
  'library-write-refused':
    'the Library refused the version write, so no restore point was recorded.',
});

function boundedId(value: unknown): value is string {
  return typeof value === 'string' && RESTORE_POINT_ID.test(value);
}

function boundedEpochMs(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= MAX_CAPTURED_AT_MS
  );
}

function boundedRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Exact-record decode: exactly the seven own names, each field bounded, or
 * `null`. Never throws on hostile input.
 */
export function parseAgentRunRestorePointV1(value: unknown): AgentRunRestorePointV1 | null {
  try {
    const record = readExactDataRecord(value, {
      required: [
        'version',
        'projectId',
        'refId',
        'tileDocumentId',
        'capturedAt',
        'revisionAtCapture',
        'fidelity',
      ],
    });
    if (!record || record.version !== AGENT_RUN_RESTORE_POINT_VERSION) return null;
    if (!boundedId(record.projectId)) return null;
    if (!boundedId(record.refId)) return null;
    if (!boundedId(record.tileDocumentId)) return null;
    if (!boundedEpochMs(record.capturedAt)) return null;
    if (!boundedRevision(record.revisionAtCapture)) return null;
    const fidelity = FIDELITIES.find((candidate) => candidate === record.fidelity);
    if (!fidelity) return null;
    return Object.freeze({
      version: AGENT_RUN_RESTORE_POINT_VERSION,
      projectId: record.projectId,
      refId: record.refId,
      tileDocumentId: record.tileDocumentId,
      capturedAt: record.capturedAt,
      revisionAtCapture: record.revisionAtCapture,
      fidelity,
    });
  } catch {
    return null;
  }
}
