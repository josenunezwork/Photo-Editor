import { parseGeneralImageDeliveryGateStatus, parseGeneralImageDeliveryGatePrepareRequest, parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateRequest, parseGeneralImageDeliveryGateEvaluateResult } from './deliveryGateProtocol';
import type { GeneralImageDeliveryGatePrepareRequest, GeneralImageDeliveryGateEvaluateRequest } from './deliveryGateTypes';

/** Host-only capability probing is independent of the worker's ordered feature negotiation. */
export function createGeneralImageDeliveryGateClient(request: (path: string, body: unknown, signal: AbortSignal, timeoutMs?: number) => Promise<unknown>) {
  return {
    async deliveryGateStatus(signal: AbortSignal) {
      try {
        signal.throwIfAborted();
        const result = parseGeneralImageDeliveryGateStatus(await request('delivery-gate/status', null, signal));
        signal.throwIfAborted();
        return result;
      } catch { return null; }
    },
    async prepareDeliveryGate(input: GeneralImageDeliveryGatePrepareRequest, signal: AbortSignal) {
      const sent = parseGeneralImageDeliveryGatePrepareRequest(input);
      if (!sent) throw new Error('Invalid identity check preparation.');
      signal.throwIfAborted();
      const result = parseGeneralImageDeliveryGatePrepareResult(await request('delivery-gate/prepare', sent, signal));
      signal.throwIfAborted();
      if (!result) throw new Error('The image worker returned an invalid identity check preparation.');
      return result;
    },
    async evaluateDeliveryGate(input: GeneralImageDeliveryGateEvaluateRequest, signal: AbortSignal) {
      const sent = parseGeneralImageDeliveryGateEvaluateRequest(input);
      if (!sent) throw new Error('Invalid identity check request.');
      signal.throwIfAborted();
      const result = parseGeneralImageDeliveryGateEvaluateResult(await request('delivery-gate/evaluate', sent, signal));
      signal.throwIfAborted();
      if (!result) throw new Error('The image worker returned an invalid identity check result.');
      return result;
    },
  };
}
