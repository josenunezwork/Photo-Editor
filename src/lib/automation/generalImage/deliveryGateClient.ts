import { parseGeneralImageDeliveryGateStatus, parseGeneralImageDeliveryGatePrepareRequest, parseGeneralImageDeliveryGatePrepareResult, parseGeneralImageDeliveryGateEvaluateRequest, parseGeneralImageDeliveryGateEvaluateResult } from './deliveryGateProtocol';
import type { GeneralImageDeliveryGatePrepareRequest, GeneralImageDeliveryGateEvaluateRequest } from './deliveryGateTypes';
import { GeneralImageDeliveryGateStatusError, GeneralImageWorkerHttpError } from './errors';

/** Host-only capability probing is independent of the worker's ordered feature negotiation. */
export function createGeneralImageDeliveryGateClient(request: (path: string, body: unknown, signal: AbortSignal, timeoutMs?: number) => Promise<unknown>) {
  return {
    async deliveryGateStatus(signal: AbortSignal) {
      try {
        signal.throwIfAborted();
        const result = parseGeneralImageDeliveryGateStatus(await request('delivery-gate/status', null, signal));
        signal.throwIfAborted();
        if (!result) throw new GeneralImageDeliveryGateStatusError('invalid-response');
        return result;
      } catch (error) {
        signal.throwIfAborted();
        if ((error instanceof Error || error instanceof DOMException) && error.name === 'AbortError') throw error;
        if (error instanceof GeneralImageWorkerHttpError && error.status === 404 && error.code === 'not-found') return null;
        if (error instanceof GeneralImageDeliveryGateStatusError) throw error;
        const reason = error instanceof GeneralImageWorkerHttpError ? 'http'
          : error instanceof SyntaxError ? 'invalid-response'
          : (error instanceof Error || error instanceof DOMException) && error.name === 'TimeoutError' ? 'timeout' : 'transport';
        throw new GeneralImageDeliveryGateStatusError(reason, { cause: error });
      }
    },
    async prepareDeliveryGate(input: GeneralImageDeliveryGatePrepareRequest, signal: AbortSignal) {
      const sent = parseGeneralImageDeliveryGatePrepareRequest(input);
      if (!sent) throw new Error('Invalid identity check preparation.');
      signal.throwIfAborted();
      const { layerProgram, ...originalV1Fields } = sent;
      const wire = await request('delivery-gate/prepare', sent, signal).catch(error => {
        signal.throwIfAborted();
        if (!layerProgram || !(error instanceof GeneralImageWorkerHttpError && error.status === 400 && error.code === 'invalid-request')) throw error;
        // Strict v1 workers reject an added key before doing any work. Keep the photo and prompts identical on retry.
        return request('delivery-gate/prepare', originalV1Fields, signal);
      });
      signal.throwIfAborted();
      const result = parseGeneralImageDeliveryGatePrepareResult(wire);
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
