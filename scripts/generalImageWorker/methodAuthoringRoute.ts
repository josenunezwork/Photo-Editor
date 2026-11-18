import { parseProjectMethodAuthoringRequest, PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringResult } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { createMethodAuthoringRun, installedMethodAuthoringCatalog, MethodAuthoringBeforePaidDispatch, MethodAuthoringCapExceeded, MethodAuthoringProposalRejected, type MethodAuthorLedger, type MethodAuthoringAdmission, type MethodAuthorTransport } from './methodAuthoring';

const EMPTY_SPEND = Object.freeze({ calls: 0, actualMicros: 0, unsettledMicros: 0 });
const MAX_RUN_IDS = 4096;

/** Run IDs are single-use for this worker's lifetime. A restart retires its pairing along with its ledger. */
export function createMethodAuthoringRoute(author: MethodAuthorTransport | undefined) {
  const used = new Set<string>();
  const ready = author?.recipient === PROJECT_METHOD_AUTHORING.recipient;
  return {
    status: () => ({ version: PROJECT_METHOD_AUTHORING.version, ready }),
    async run(raw: unknown, signal: AbortSignal, acquireModel: () => Promise<() => void>, onCall: (call: number) => void): Promise<ProjectMethodAuthoringResult> {
      const sent = parseProjectMethodAuthoringRequest(raw);
      if (!sent) return { status: 'invalid', spend: EMPTY_SPEND };
      if (!author || !ready || used.size >= MAX_RUN_IDS) return { status: 'unavailable', spend: EMPTY_SPEND };
      if (used.has(sent.runId)) return { status: 'already-started', spend: EMPTY_SPEND };
      used.add(sent.runId);
      const admission: MethodAuthoringAdmission = { runId: sent.runId, request: sent.request, references: '', samples: sent.samples,
        recipient: sent.recipient, capMicros: sent.capMicros, expiresAt: Date.now() + PROJECT_METHOD_AUTHORING.milliseconds,
        catalog: await installedMethodAuthoringCatalog().then(catalog => ({ ...catalog, proofMode: 'browser',
          helpers: catalog.helpers.filter(helper => helper.op !== 'cutout-subject' && helper.op !== 'reference-tone') })) };
      let ledger: MethodAuthorLedger | undefined;
      let calls = 0;
      const spend = () => ({ calls,
        actualMicros: ledger?.calls.reduce((sum, call) => sum + (call.status === 'actual' ? call.chargedMicros : 0), 0) ?? 0,
        unsettledMicros: ledger?.calls.reduce((sum, call) => sum + (call.status === 'actual' ? 0 : call.reservedMicros), 0) ?? 0 });
      let run: ReturnType<typeof createMethodAuthoringRun>;
      try {
        // There is no browser resume. Keep reservations in the broker before each send and never replay this ID.
        run = createMethodAuthoringRun(admission, { persist: async receipt => { ledger = receipt; } });
      } catch { return { status: 'invalid', spend: EMPTY_SPEND }; }
      // Only a settled response rejected by the parser is eligible for another attempt.
      for (let attempt = 0; attempt < PROJECT_METHOD_AUTHORING.calls; attempt++) {
        try {
          const release = await acquireModel();
          try {
            const method = await run.call(author, admission.samples, signal, () => { calls++; onCall(calls); });
            return { status: 'authored', method, model: ledger!.calls.at(-1)!.model, spend: spend() };
          } finally { release(); }
        } catch (error) {
          if (error instanceof MethodAuthoringCapExceeded || error instanceof MethodAuthoringBeforePaidDispatch && error.capExceeded) return { status: 'cap-exceeded', spend: spend() };
          if (!(error instanceof MethodAuthoringProposalRejected) || signal.aborted) return { status: 'provider-failed', spend: spend() };
        }
      }
      return { status: 'proposal-rejected', spend: spend() };
    },
  };
}
