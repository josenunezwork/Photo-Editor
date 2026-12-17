import { runMethodSampleTrial, type MethodProofContext, type MethodSampleTrial, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';

export interface SampleTrialRequest {
  readonly version: GeneralImageMethodVersion;
  readonly witness: MethodSampleWitness;
  readonly source: LocalMethodSource;
  readonly parameters: MethodProofContext['parameters'];
}
export type SampleTrialReply = { readonly trial: MethodSampleTrial | null } | { readonly error: true };

/** Every distinct, transferable pixel buffer in the reply; the worker never reads the trial after posting it. */
export function sampleTrialTransfers(value: unknown, found = new Set<ArrayBuffer>(), seen = new Set<object>()): ArrayBuffer[] {
  if (!value || typeof value !== 'object' || seen.has(value)) return [...found];
  seen.add(value);
  if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer && value.buffer.byteLength > 0) found.add(value.buffer);
  } else for (const child of Object.values(value)) sampleTrialTransfers(child, found, seen);
  return [...found];
}

/** Runs the unchanged in-thread trial; the page admits the reply only after recomputing its digests. */
export async function runSampleTrialRequest(request: SampleTrialRequest): Promise<SampleTrialReply> {
  try {
    return { trial: await runMethodSampleTrial(request.version, request.witness, request.source, request.parameters) };
  } catch { return { error: true }; }
}

const scope = globalThis as unknown as { onmessage: ((event: MessageEvent<SampleTrialRequest>) => void) | null;
  postMessage(message: SampleTrialReply, transfer?: Transferable[]): void };
// Registered only inside a worker, so tests can import the request handler without listening on the page.
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') scope.onmessage = event => {
  void runSampleTrialRequest(event.data).then(reply => {
    const transfer = 'trial' in reply ? sampleTrialTransfers(reply.trial) : [];
    try { scope.postMessage(reply, transfer); } catch { scope.postMessage({ error: true }); }
  });
};
