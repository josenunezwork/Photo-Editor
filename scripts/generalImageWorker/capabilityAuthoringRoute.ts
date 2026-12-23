/**
 * Durable turn-by-turn route for `POST /v1/capability/author`, `GET /v1/capability/author`, and
 * `GET /v1/capability/author/receipt/:runId`.
 *
 * Security & spending contract:
 * - Turn 1 claims `<stateDirectory>/<runId>` exclusively (`mkdir 0o700`), making `runId` single-use
 *   across worker restarts (`EEXIST` returns `'already-started'`).
 * - Every subsequent turn (`2..maxAttempts`) must match the persisted `(runId, taskDigest, recipient,
 *   capMicros, maxAttempts, shareThumbnails)` and advance `attempt === calls.length + 1`.
 * - Before every upstream dispatch, `receipt.json` is durably written (`open`, `writeFile`, `fsync`,
 *   atomic `rename`, parent `fsync`) with the turn's reservation; after dispatch it settles from
 *   reported usage or marks `uncertain` and halts the run.
 * - `receipt.json` never stores sample thumbnails, task text, or credentials.
 */
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import {
  isProjectCapabilityAuthoringRunId,
  parseProjectCapabilityAuthoringTurnRequest,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringReceipt,
  type ProjectCapabilityAuthoringRecipient,
  type ProjectCapabilityAuthoringSpend,
  type ProjectCapabilityAuthoringStatus,
  type ProjectCapabilityAuthoringTurnResult,
} from '@/lib/automation/generalImage/capabilityAuthoringProtocol';
import { recordAuthoringCall } from '../spendTotal/record';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import {
  CapabilityAuthoringBeforePaidDispatch,
  parseCapabilityAuthoringProposal,
  type CapabilityAuthorTransport,
  type CapabilityAuthorUsage,
} from './capabilityAuthoringProvider';

const EMPTY_SPEND: ProjectCapabilityAuthoringSpend = Object.freeze({
  calls: 0,
  actualMicros: 0,
  unsettledMicros: 0,
});

interface CapabilityAuthorLedgerCall {
  readonly ordinal: number;
  model: string;
  readonly reservedMicros: number;
  status: 'reserved' | 'actual' | 'uncertain';
  chargedMicros: number;
  usage?: CapabilityAuthorUsage;
}

interface CapabilityAuthorLedger {
  readonly schema: 'capability-author-ledger-v1';
  readonly runId: string;
  readonly taskDigest: string;
  readonly recipient: ProjectCapabilityAuthoringRecipient;
  readonly capMicros: number;
  readonly maxAttempts: number;
  readonly shareThumbnails: boolean;
  readonly calls: CapabilityAuthorLedgerCall[];
  halted: boolean;
  haltReason?: 'cap-exceeded' | 'provider-failed';
}

interface StoredCapabilityReceipt {
  readonly calls: number;
  readonly ledger: CapabilityAuthorLedger;
}

function summarize(calls: number, ledger?: CapabilityAuthorLedger): ProjectCapabilityAuthoringSpend {
  return {
    calls,
    actualMicros: ledger?.calls.reduce((sum, call) => sum + (call.status === 'actual' ? call.chargedMicros : 0), 0) ?? 0,
    unsettledMicros: ledger?.calls.reduce(
      (sum, call) => sum + (call.status !== 'actual' && call.ordinal <= calls ? call.reservedMicros : 0),
      0,
    ) ?? 0,
  };
}

async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function persistReceipt(directory: string, receipt: StoredCapabilityReceipt): Promise<void> {
  const pending = join(directory, 'receipt.pending');
  const file = await open(pending, 'w', 0o600);
  try {
    await file.writeFile(`${JSON.stringify(receipt)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(pending, join(directory, 'receipt.json'));
  await syncDirectory(directory);
}

async function readStoredReceipt(directory: string): Promise<StoredCapabilityReceipt | null> {
  try {
    const parsed = JSON.parse(await readFile(join(directory, 'receipt.json'), 'utf8')) as StoredCapabilityReceipt;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.calls !== 'number' || parsed.ledger?.schema !== 'capability-author-ledger-v1') {
      return null;
    }
    return parsed;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

export function createCapabilityAuthoringRoute(
  author: CapabilityAuthorTransport | undefined,
  stateDirectory: string | undefined,
  spendLog: string | null = null,
) {
  const active = new Set<string>();
  const ready = stateDirectory !== undefined && author !== undefined;

  return {
    status(): ProjectCapabilityAuthoringStatus {
      if (!ready || !author) {
        return { version: PROJECT_CAPABILITY_AUTHORING.version, ready: false };
      }
      return {
        version: PROJECT_CAPABILITY_AUTHORING.version,
        ready: true,
        recipient: author.recipient,
        model: author.model,
      };
    },

    async receipt(runId: string): Promise<ProjectCapabilityAuthoringReceipt | null> {
      if (!stateDirectory || !isProjectCapabilityAuthoringRunId(runId)) return null;
      const wasActive = active.has(runId);
      const stored = await readStoredReceipt(join(stateDirectory, runId));
      if (!stored) {
        return wasActive || active.has(runId) ? { active: true, spend: EMPTY_SPEND } : null;
      }
      return {
        active: wasActive || active.has(runId),
        spend: summarize(stored.calls, stored.ledger),
      };
    },

    async runTurn(
      raw: unknown,
      signal: AbortSignal,
      acquireModel: () => Promise<() => void>,
    ): Promise<ProjectCapabilityAuthoringTurnResult> {
      const sent = parseProjectCapabilityAuthoringTurnRequest(raw);
      if (!sent) return { status: 'invalid', spend: EMPTY_SPEND };
      if (!author || !ready || !stateDirectory) return { status: 'unavailable', spend: EMPTY_SPEND };
      if (sent.recipient !== author.recipient) return { status: 'invalid', spend: EMPTY_SPEND };
      if (active.has(sent.runId)) {
        const existing = await readStoredReceipt(join(stateDirectory, sent.runId)).catch(() => null);
        return { status: 'already-started', spend: existing ? summarize(existing.calls, existing.ledger) : EMPTY_SPEND };
      }

      const directory = join(stateDirectory, sent.runId);
      let ledger: CapabilityAuthorLedger;
      let committedCalls = 0;

      if (sent.attempt === 1) {
        try {
          signal.throwIfAborted();
          await ensureDurableJournalDirectory(stateDirectory);
          // Exclusive directory claim guarantees a confirmed runId is single-use across worker restarts.
          await mkdir(directory, { mode: 0o700 });
        } catch (error) {
          if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
            const existing = await readStoredReceipt(directory).catch(() => null);
            return { status: 'already-started', spend: existing ? summarize(existing.calls, existing.ledger) : EMPTY_SPEND };
          }
          return { status: 'unavailable', spend: EMPTY_SPEND };
        }
        try {
          await syncDirectory(stateDirectory);
        } catch {
          return { status: 'unavailable', spend: EMPTY_SPEND };
        }
        ledger = {
          schema: 'capability-author-ledger-v1',
          runId: sent.runId,
          taskDigest: sent.taskDigest,
          recipient: sent.recipient,
          capMicros: sent.capMicros,
          maxAttempts: sent.maxAttempts,
          shareThumbnails: sent.shareThumbnails,
          calls: [],
          halted: false,
        };
      } else {
        const stored = await readStoredReceipt(directory).catch(() => null);
        if (!stored) return { status: 'invalid', spend: EMPTY_SPEND };
        ledger = stored.ledger;
        committedCalls = stored.calls;
        if (
          ledger.runId !== sent.runId
          || ledger.taskDigest !== sent.taskDigest
          || ledger.recipient !== sent.recipient
          || ledger.capMicros !== sent.capMicros
          || ledger.maxAttempts !== sent.maxAttempts
          || ledger.shareThumbnails !== sent.shareThumbnails
        ) {
          return { status: 'task-mismatch', spend: summarize(committedCalls, ledger) };
        }
        if (ledger.halted) {
          return {
            status: ledger.haltReason ?? 'cap-exceeded',
            spend: summarize(committedCalls, ledger),
          };
        }
        if (sent.attempt <= ledger.calls.length) {
          return { status: 'already-started', spend: summarize(committedCalls, ledger) };
        }
        if (sent.attempt !== ledger.calls.length + 1 || sent.attempt > ledger.maxAttempts || ledger.calls.length >= PROJECT_CAPABILITY_AUTHORING.calls) {
          return { status: 'turn-limit-reached', spend: summarize(committedCalls, ledger) };
        }
      }

      const spend = () => summarize(committedCalls, ledger);
      const reserveMicros = author.reserveMicros;
      const totalReserved = ledger.calls.reduce((sum, item) => sum + item.reservedMicros, 0);
      const totalCharged = ledger.calls.reduce((sum, item) => sum + item.chargedMicros, 0);
      if (
        !Number.isSafeInteger(reserveMicros)
        || reserveMicros < 1
        || reserveMicros > ledger.capMicros
        || totalReserved + reserveMicros > ledger.capMicros
        || totalCharged + reserveMicros > ledger.capMicros
      ) {
        ledger.halted = true;
        ledger.haltReason = 'cap-exceeded';
        await persistReceipt(directory, { calls: committedCalls, ledger }).catch(() => undefined);
        return { status: 'cap-exceeded', spend: spend() };
      }

      active.add(sent.runId);
      const call: CapabilityAuthorLedgerCall = {
        ordinal: sent.attempt,
        model: author.model,
        reservedMicros: reserveMicros,
        chargedMicros: reserveMicros,
        status: 'reserved',
      };
      ledger.calls.push(call);
      const persistCall = async () => {
        try {
          await persistReceipt(directory, { calls: committedCalls, ledger });
        } finally {
          // Recorded even when the receipt could not be written: the shared record is then the only trace of the call.
          await recordAuthoringCall(spendLog, 'capability-authoring', sent.runId, call, committedCalls);
        }
      };

      try {
        try {
          // Persist the reservation BEFORE the first outbound byte so crashes cannot lose accounting.
          await persistCall();
          signal.throwIfAborted();
        } catch {
          call.status = 'actual';
          call.chargedMicros = 0;
          ledger.halted = true;
          ledger.haltReason = 'provider-failed';
          await persistCall().catch(() => undefined);
          return { status: 'provider-failed', spend: spend() };
        }

        const release = await acquireModel();
        try {
          const result = await author.dispatch(sent, signal, async () => {
            committedCalls = ledger.calls.length;
            await persistReceipt(directory, { calls: committedCalls, ledger });
          });
          if (result.model) call.model = result.model;
          if (result.usage) call.usage = { ...result.usage };
          const actual = result.actualMicros;
          if (actual !== null && Number.isSafeInteger(actual) && actual >= 0) {
            call.chargedMicros = actual;
            call.status = 'actual';
          } else {
            call.status = 'uncertain';
            ledger.halted = true;
            ledger.haltReason = 'provider-failed';
          }
          const newTotalCharged = ledger.calls.reduce((sum, item) => sum + item.chargedMicros, 0);
          const overLimit = call.chargedMicros > call.reservedMicros
            || newTotalCharged > ledger.capMicros
            || result.exceededTokenLimits === true;
          if (overLimit) {
            ledger.halted = true;
            ledger.haltReason = 'cap-exceeded';
          }
          await persistCall();

          if (overLimit) return { status: 'cap-exceeded', spend: spend() };
          if (ledger.halted) return { status: 'provider-failed', spend: spend() };

          const proposal = parseCapabilityAuthoringProposal(result.proposal);
          if (!proposal) return { status: 'proposal-rejected', spend: spend() };
          return {
            status: 'proposed',
            source: proposal.source,
            ...(proposal.setReducerSource !== undefined ? { setReducerSource: proposal.setReducerSource } : {}),
            model: call.model,
            spend: spend(),
          };
        } finally {
          release();
        }
      } catch (error) {
        if (call.status === 'reserved') {
          if (error instanceof CapabilityAuthoringBeforePaidDispatch) {
            call.status = 'actual';
            call.chargedMicros = 0;
            ledger.halted = true;
            ledger.haltReason = error.capExceeded ? 'cap-exceeded' : 'provider-failed';
          } else {
            call.status = 'uncertain';
            ledger.halted = true;
            ledger.haltReason = 'provider-failed';
          }
          await persistCall().catch(() => undefined);
        }
        return {
          status: ledger.haltReason ?? 'provider-failed',
          spend: spend(),
        };
      } finally {
        active.delete(sent.runId);
      }
    },
  };
}
