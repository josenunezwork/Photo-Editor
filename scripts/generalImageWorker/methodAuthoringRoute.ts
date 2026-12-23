import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { isProjectMethodAuthoringRecipient, isProjectMethodAuthoringRunId, parseProjectMethodAuthoringRequest, PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringReceipt, type ProjectMethodAuthoringResult } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { recordAuthoringCall } from '../spendTotal/record';
import { ensureDurableJournalDirectory } from './durableJournalDirectory';
import { createMethodAuthoringRun, installedMethodAuthoringCatalog, MethodAuthoringBeforePaidDispatch, MethodAuthoringCapExceeded, MethodAuthoringProposalRejected, type MethodAuthorLedger, type MethodAuthoringAdmission, type MethodAuthorTransport } from './methodAuthoring';

const EMPTY_SPEND = Object.freeze({ calls: 0, actualMicros: 0, unsettledMicros: 0 });
interface StoredReceipt { readonly calls: number; readonly ledger: MethodAuthorLedger }

function summarize(calls: number, ledger?: MethodAuthorLedger) {
  return { calls,
    actualMicros: ledger?.calls.reduce((sum, call) => sum + (call.status === 'actual' ? call.chargedMicros : 0), 0) ?? 0,
    unsettledMicros: ledger?.calls.reduce((sum, call) => sum + (call.status !== 'actual' && call.ordinal <= calls ? call.reservedMicros : 0), 0) ?? 0 };
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function persistReceipt(directory: string, receipt: StoredReceipt) {
  const pending = join(directory, 'receipt.pending');
  const file = await open(pending, 'w', 0o600);
  try {
    await file.writeFile(JSON.stringify(receipt) + '\n');
    await file.sync();
  } finally { await file.close(); }
  await rename(pending, join(directory, 'receipt.json'));
  await syncDirectory(directory);
}

export function createMethodAuthoringRoute(author: MethodAuthorTransport | undefined, stateDirectory: string | undefined, spendLog: string | null = null) {
  const active = new Set<string>();
  const recipient = isProjectMethodAuthoringRecipient(author?.recipient) ? author.recipient : null;
  const ready = stateDirectory !== undefined && recipient !== null;
  return {
    // The OpenAI status keeps its two fields, so an editor that knows no other recipient still reads it.
    status: () => ({ version: PROJECT_METHOD_AUTHORING.version, ready, ...(ready && recipient !== PROJECT_METHOD_AUTHORING.recipient ? { recipient } : {}) }),
    async receipt(runId: string): Promise<ProjectMethodAuthoringReceipt | null> {
      if (!stateDirectory || !isProjectMethodAuthoringRunId(runId)) return null;
      const wasActive = active.has(runId);
      try {
        const { calls, ledger } = JSON.parse(await readFile(join(stateDirectory, runId, 'receipt.json'), 'utf8')) as StoredReceipt;
        return { active: wasActive || active.has(runId), spend: summarize(calls, ledger) };
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
          return active.has(runId) ? { active: true, spend: EMPTY_SPEND } : null;
        }
        throw error;
      }
    },
    async run(raw: unknown, signal: AbortSignal, acquireModel: () => Promise<() => void>, onCall: (call: number) => void): Promise<ProjectMethodAuthoringResult> {
      const sent = parseProjectMethodAuthoringRequest(raw);
      if (!sent) return { status: 'invalid', spend: EMPTY_SPEND };
      if (!author || !ready || !stateDirectory) return { status: 'unavailable', spend: EMPTY_SPEND };
      // Consent names one recipient. A grant for another is refused before the run is claimed or anything is read.
      if (sent.recipient !== author.recipient) return { status: 'unavailable', spend: EMPTY_SPEND };
      const admission: MethodAuthoringAdmission = { runId: sent.runId, request: sent.request, references: '', samples: sent.samples,
        recipient: sent.recipient, capMicros: sent.capMicros, expiresAt: Date.now() + PROJECT_METHOD_AUTHORING.milliseconds,
        catalog: await installedMethodAuthoringCatalog().then(catalog => ({ ...catalog, proofMode: 'browser',
          helpers: catalog.helpers.filter(helper => helper.op !== 'cutout-subject' && helper.op !== 'reference-tone') })) };
      let ledger: MethodAuthorLedger | undefined;
      let calls = 0;
      const spend = () => summarize(calls, ledger);
      const directory = join(stateDirectory, sent.runId);
      let run: ReturnType<typeof createMethodAuthoringRun>;
      try {
        run = createMethodAuthoringRun(admission, { persist: async receipt => {
          try { await persistReceipt(directory, { calls, ledger: receipt }); }
          // Recorded even when the receipt could not be written: the shared record is then the only trace of the call.
          finally { await recordAuthoringCall(spendLog, 'method-authoring', sent.runId, receipt.calls.at(-1), calls); }
          ledger = receipt;
        } });
      } catch { return { status: 'invalid', spend: EMPTY_SPEND }; }
      try {
        signal.throwIfAborted();
        await ensureDurableJournalDirectory(stateDirectory);
        // An exclusive directory claim keeps the same confirmation single-use even across restarts.
        await mkdir(directory, { mode: 0o700 });
      } catch (error) {
        return { status: error instanceof Error && 'code' in error && error.code === 'EEXIST' ? 'already-started' : 'unavailable', spend: EMPTY_SPEND };
      }
      active.add(sent.runId);
      try {
        try { await syncDirectory(stateDirectory); }
        catch { return { status: 'unavailable', spend: EMPTY_SPEND }; }
        // Only a settled response rejected by the parser is eligible for another attempt.
        for (let attempt = 0; attempt < PROJECT_METHOD_AUTHORING.calls; attempt++) {
          try {
            const release = await acquireModel();
            try {
              const method = await run.call(author, admission.samples, signal, async () => {
                // A crash after dispatch can leave usage unknown, so retain the committed call count before sending.
                await persistReceipt(directory, { calls: calls + 1, ledger: ledger! });
                onCall(++calls);
              });
              return { status: 'authored', method, model: ledger!.calls.at(-1)!.model, spend: spend() };
            } finally { release(); }
          } catch (error) {
            if (error instanceof MethodAuthoringCapExceeded || error instanceof MethodAuthoringBeforePaidDispatch && error.capExceeded) return { status: 'cap-exceeded', spend: spend() };
            if (!(error instanceof MethodAuthoringProposalRejected) || signal.aborted) return { status: 'provider-failed', spend: spend() };
          }
        }
        return { status: 'proposal-rejected', spend: spend() };
      } finally { active.delete(sent.runId); }
    },
  };
}
