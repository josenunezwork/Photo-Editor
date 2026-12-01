import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageDeliveryGateClient } from './deliveryGateClient';
import { GeneralImageDeliveryGateStatusError, GeneralImageWorkerHttpError } from './errors';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version, type GeneralImageDeliveryGatePrepareRequest, type GeneralImageDeliveryGateEvaluateRequest } from './deliveryGateTypes';

const source = { width: 1, height: 1, rgbaBase64: 'AQID/w==' };
const hashes = { sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64) };
const prep = { version, taskId: 'task', source, productPrompts: [] };
const evaluation = { version, taskId: 'task', ...hashes, candidate: source, targetAlpha8Base64: null };
const prepared = { version, ...hashes, instances: [] };
const result = { version, gateVersion: 1, pass: true, failures: [], measured: [], unmeasured: {}, targetInstanceIds: [], products: null, people: null };
const signal = new AbortController().signal;

describe('delivery gate client', () => {
  it('uses an independent metadata GET and recognizes only an explicit legacy refusal', async () => {
    const request = vi.fn(async () => ({ version, ready: true, segmentation: 'sam3.1-multiplex', gateVersion: 1 }));
    const client = createGeneralImageDeliveryGateClient(request);
    expect(await client.deliveryGateStatus(signal)).toMatchObject({ ready: true });
    expect(request).toHaveBeenCalledWith('delivery-gate/status', null, signal);
    request.mockRejectedValueOnce(new GeneralImageWorkerHttpError(404, 'not-found'));
    expect(await client.deliveryGateStatus(signal)).toBeNull();
    for (const error of [new Error('(404 not-found)'), new Error('network'), new GeneralImageWorkerHttpError(503, 'worker-failed')]) {
      request.mockRejectedValueOnce(error); await expect(client.deliveryGateStatus(signal)).rejects.toBeInstanceOf(GeneralImageDeliveryGateStatusError);
    }
    const aborted = new DOMException('aborted', 'AbortError');
    request.mockRejectedValueOnce(aborted); await expect(client.deliveryGateStatus(signal)).rejects.toBe(aborted);
    await expect(createGeneralImageDeliveryGateClient(async () => ({ ready: true })).deliveryGateStatus(signal)).rejects.toMatchObject({ reason: 'invalid-response' });
  });
  it('sends source and candidate in separate strictly parsed calls', async () => {
    const request = vi.fn(async (path: string) => path.endsWith('prepare') ? prepared : result);
    const client = createGeneralImageDeliveryGateClient(request);
    expect(await client.prepareDeliveryGate(prep, signal)).toEqual(prepared);
    expect(await client.evaluateDeliveryGate(evaluation, signal)).toEqual(result);
    expect(request).toHaveBeenNthCalledWith(1, 'delivery-gate/prepare', prep, signal);
    expect(request).toHaveBeenNthCalledWith(2, 'delivery-gate/evaluate', evaluation, signal);
    await expect(client.prepareDeliveryGate({ ...prep, thresholds: {} } as GeneralImageDeliveryGatePrepareRequest, signal)).rejects.toThrow('Invalid');
    await expect(client.evaluateDeliveryGate({ ...evaluation, source } as GeneralImageDeliveryGateEvaluateRequest, signal)).rejects.toThrow('Invalid');
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('retries a legacy prepare rejection only once and only when the request has an extension', async () => {
    const invalid = new GeneralImageWorkerHttpError(400, 'invalid-request');
    const request = vi.fn(async () => { throw invalid; });
    const client = createGeneralImageDeliveryGateClient(request);
    await expect(client.prepareDeliveryGate({ ...prep, layerProgram: true }, signal)).rejects.toBe(invalid);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith('delivery-gate/prepare', prep, signal);
    request.mockClear();
    await expect(client.prepareDeliveryGate(prep, signal)).rejects.toBe(invalid);
    expect(request).toHaveBeenCalledOnce();
  });
  it.each([
    new GeneralImageWorkerHttpError(400, null),
    new GeneralImageWorkerHttpError(403, 'invalid-request'),
    new GeneralImageWorkerHttpError(503, 'delivery-gate-unavailable'),
    new Error('(400 invalid-request)'),
  ])('does not retry preparation on %s', async error => {
    const request = vi.fn(async () => { throw error; });
    await expect(createGeneralImageDeliveryGateClient(request).prepareDeliveryGate({ ...prep, layerProgram: true }, signal)).rejects.toBe(error);
    expect(request).toHaveBeenCalledOnce();
  });
  it('does not retry after Stop even if the legacy rejection arrives', async () => {
    const abort = new AbortController();
    const request = vi.fn(async () => {
      abort.abort();
      throw new GeneralImageWorkerHttpError(400, 'invalid-request');
    });
    await expect(createGeneralImageDeliveryGateClient(request).prepareDeliveryGate({ ...prep, layerProgram: true }, abort.signal)).rejects.toBe(abort.signal.reason);
    expect(request).toHaveBeenCalledOnce();
  });
  it('rejects malformed responses, propagates transport errors, and observes aborts', async () => {
    const request = vi.fn(async () => ({})); const client = createGeneralImageDeliveryGateClient(request);
    await expect(client.prepareDeliveryGate(prep, signal)).rejects.toThrow('invalid');
    await expect(client.evaluateDeliveryGate(evaluation, signal)).rejects.toThrow('invalid');
    request.mockRejectedValueOnce(new Error('(409 delivery-gate-unprepared)'));
    await expect(client.evaluateDeliveryGate(evaluation, signal)).rejects.toThrow('(409 delivery-gate-unprepared)');
    const abort = new AbortController(); abort.abort();
    await expect(client.prepareDeliveryGate(prep, abort.signal)).rejects.toThrow();
    await expect(client.deliveryGateStatus(abort.signal)).rejects.toBe(abort.signal.reason); expect(request).toHaveBeenCalledTimes(3);
  });
});
