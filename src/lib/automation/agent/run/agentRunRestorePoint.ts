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
 * stale. The Library version history it points into is LOCAL-ONLY by
 * allowlist (`src/lib/library/types.ts`).
 *
 * This module is DOM-free, React-free, store-free, and I/O-free.
 */

export const AGENT_RUN_RESTORE_POINT_VERSION = 'agent-run-restore-point-v1' as const;

export type AgentRunRestorePointFidelityV1 = 'editable' | 'flattened';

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
