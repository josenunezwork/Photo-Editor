import { describe, expect, it, vi } from 'vitest';
import { parseGeneralImageDeliveryGateEvaluateRequest } from '@/lib/automation/generalImage/deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version, GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 as version2, type GeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateTypes';
import type { GeneralImageAsset, GeneralImageCandidate, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { checkedGeneralImageDeliveryGateResult, createGeneralImageWorkerDeliveryGate, isGeneralImagePersonSegmentationClass, readGeneralImageDeliveryGateNotes, readGeneralImageDeliveryGatePeopleMeta, type GeneralImageDeliveryGateContext } from './generalImageWorkerDeliveryGate';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const candidate = { id: 'candidate-1', pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } } as GeneralImageCandidate;
const preparation = { version, sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), instances: [] };
const result: GeneralImageDeliveryGateEvaluateResult = { version, gateVersion: 1, pass: true, failures: [], measured: [], unmeasured: {}, targetInstanceIds: [], products: null, people: null };
const context = (): GeneralImageDeliveryGateContext => ({ taskId: 'task', intentEpoch: 0, source, target: null, signal: new AbortController().signal });
function fixture() {
  const worker = { prepareDeliveryGate: vi.fn<NonNullable<GeneralImageWorkerPort['prepareDeliveryGate']>>(async () => preparation), evaluateDeliveryGate: vi.fn<NonNullable<GeneralImageWorkerPort['evaluateDeliveryGate']>>(async () => result) };
  return { worker, gate: createGeneralImageWorkerDeliveryGate(worker) };
}

describe('browser worker delivery gate', () => {
  it('caches preparation per source object and returns exactly three frozen keys', async () => {
    const f = fixture(), ctx = context(), first = await f.gate(candidate, ctx);
    expect(Object.keys(first).sort()).toEqual(['failures', 'measured', 'pass']);
    expect([first, first.failures, first.measured].every(Object.isFrozen)).toBe(true);
    await f.gate(candidate, ctx); expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(1);
    await f.gate(candidate, { ...ctx, source: { ...source } }); expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2);
    expect(f.worker.prepareDeliveryGate.mock.calls[0]![0].source).toEqual(candidate.pixels);
  });
  it('removes rejected preparation so the next candidate retries', async () => {
    const f = fixture(); f.worker.prepareDeliveryGate.mockRejectedValueOnce(new Error('SAM unavailable'));
    expect((await f.gate(candidate, context())).pass).toBe(false);
    expect((await f.gate(candidate, context())).pass).toBe(true);
    expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2);
  });
  it('reprepares and retries exactly once for an evicted worker entry', async () => {
    const f = fixture(); f.worker.evaluateDeliveryGate.mockRejectedValueOnce(new Error('refused (409 delivery-gate-unprepared).'));
    expect((await f.gate(candidate, context())).pass).toBe(true);
    expect(f.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2); expect(f.worker.evaluateDeliveryGate).toHaveBeenCalledTimes(2);
    const g = fixture(); g.worker.evaluateDeliveryGate.mockRejectedValue(new Error('(409 delivery-gate-unprepared)'));
    expect((await g.gate(candidate, context())).pass).toBe(false);
    expect(g.worker.prepareDeliveryGate).toHaveBeenCalledTimes(2); expect(g.worker.evaluateDeliveryGate).toHaveBeenCalledTimes(2);
  });
  it('fails closed on transport errors and invalid responses', async () => {
    const f = fixture(); f.worker.evaluateDeliveryGate.mockRejectedValue(new Error('connection reset'));
    expect(await f.gate(candidate, context())).toMatchObject({ pass: false, failures: ['gate-error: connection reset'] });
    const g = fixture(); g.worker.evaluateDeliveryGate.mockResolvedValue({ ...result, unexpected: true } as GeneralImageDeliveryGateEvaluateResult);
    expect((await g.gate(candidate, context())).pass).toBe(false);
    const h = fixture(); h.worker.prepareDeliveryGate.mockResolvedValue({ ...preparation, sourceSha256: 'bad' });
    expect((await h.gate(candidate, context())).pass).toBe(false); expect(h.worker.evaluateDeliveryGate).not.toHaveBeenCalled();
  });
  it.each(['prepareDeliveryGate', 'evaluateDeliveryGate'] as const)('fails on the real timeout while awaiting %s', async method => {
    const f = fixture();
    const hang = (_input: unknown, signal: AbortSignal) => new Promise<never>((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason), { once: true }); if (signal.aborted) reject(signal.reason); });
    f.worker[method].mockImplementation(hang);
    const gate = createGeneralImageWorkerDeliveryGate(f.worker, { timeoutMs: 20 });
    expect((await gate(candidate, context())).pass).toBe(false);
    expect(f.worker[method].mock.calls[0]![1].aborted).toBe(true);
  });
  it('extracts the target alpha channel and protects all instances on target-grid mismatch', async () => {
    const f = fixture(), target: GeneralImageAsset = { ...source, id: 'mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 0, 0, 0, 0, 7]))! };
    await f.gate(candidate, { ...context(), target });
    expect(f.worker.evaluateDeliveryGate.mock.calls[0]![0].targetAlpha8Base64).toBe('AAc=');
    await f.gate(candidate, { ...context(), target: { ...target, width: 1, height: 2 } });
    expect(f.worker.evaluateDeliveryGate.mock.calls[1]![0].targetAlpha8Base64).toBeNull();
  });
  it('rejects missing context or worker methods and fails closed on dispose cancellation', async () => {
    await expect(fixture().gate(candidate)).rejects.toThrow('unavailable');
    await expect(createGeneralImageWorkerDeliveryGate({})(candidate, context())).rejects.toThrow('unavailable');
    const f = fixture(), abort = new AbortController(); abort.abort();
    expect((await f.gate(candidate, { ...context(), signal: abort.signal })).pass).toBe(false);
    expect(f.worker.prepareDeliveryGate).not.toHaveBeenCalled();
  });
  it.each([{ pass: true }, { pass: true, failures: ['drift'], measured: [] }, { pass: true, failures: [], measured: [], extra: true }, { pass: true, failures: [], measured: new Array(1) }])('rejects malformed injected gate result %j', value => {
    expect(checkedGeneralImageDeliveryGateResult(value).pass).toBe(false);
  });
  it('propagates plain failureReasons on v2 into failures while preserving the three frozen keys and falls back cleanly to v1 on 400', async () => {
    const f = fixture();
    f.worker.evaluateDeliveryGate.mockResolvedValueOnce({ ...result, version: version2, pass: false, failures: ['person-identity'], measured: ['person-identity'], failureReasons: ['person colour tone shifted', 'edges smeared into the subject'] });
    const out = await f.gate(candidate, context());
    expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
    expect(out).toMatchObject({ pass: false, failures: ['person-identity', 'person colour tone shifted', 'edges smeared into the subject'] });

    const legacy = fixture();
    legacy.worker.evaluateDeliveryGate.mockRejectedValueOnce(new Error('refused (400 invalid-request).'));
    const fallback = await legacy.gate(candidate, context());
    expect(fallback.pass).toBe(true);
    expect(legacy.worker.evaluateDeliveryGate.mock.calls.map(([req]) => req.version)).toEqual([version2, version]);
  });

  it('attaches source-person metadata when source preparation detected a person and flags peopleUnchecked if person-identity was not measured', async () => {
    const f = fixture();
    f.worker.prepareDeliveryGate.mockResolvedValueOnce({
      ...preparation,
      instances: [{ id: 'person-0', kind: 'person', areaFraction: 0.2, score: 0.95 }],
    });
    f.worker.evaluateDeliveryGate.mockResolvedValueOnce({
      ...result,
      version: version2,
      pass: true,
      failures: [],
      measured: [],
      unmeasured: { 'person-identity': 'people could not be checked' },
    });
    const out = await f.gate(candidate, context());
    expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
    expect(readGeneralImageDeliveryGatePeopleMeta(out)).toEqual({ sourceDetectedPerson: true, peopleUnchecked: true });
    expect(readGeneralImageDeliveryGatePeopleMeta(checkedGeneralImageDeliveryGateResult(out))).toEqual({ sourceDetectedPerson: true, peopleUnchecked: true });

    expect(isGeneralImagePersonSegmentationClass('person')).toBe(true);
    expect(isGeneralImagePersonSegmentationClass('the workers')).toBe(true);
    expect(isGeneralImagePersonSegmentationClass('Brighten this model train')).toBe(false);
    expect(isGeneralImagePersonSegmentationClass('Sharpen the watch face')).toBe(false);
  });

  it('carries v2 informational notes through the delivery gate while keeping the persisted three-key result shape', async () => {
    const f = fixture();
    f.worker.evaluateDeliveryGate.mockResolvedValueOnce({
      ...result,
      version: version2,
      pass: true,
      failures: [],
      notes: ['people in the edited area were changed with it'],
      measured: ['person-identity'],
      unmeasured: {},
    });
    const out = await f.gate(candidate, context());
    expect(Object.keys(out).sort()).toEqual(['failures', 'measured', 'pass']);
    expect(readGeneralImageDeliveryGateNotes(out)).toEqual(['people in the edited area were changed with it']);
    expect(readGeneralImageDeliveryGateNotes(checkedGeneralImageDeliveryGateResult(out))).toEqual(['people in the edited area were changed with it']);
  });

  it('omits targetAlpha8Base64 for framed candidates even when reframed output matches source dimensions', async () => {
    const f = fixture();
    const target: GeneralImageAsset = { ...source, id: 'lp-target', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]))! };
    const framedCandidate = {
      ...candidate,
      frame: {
        source: { width: 2, height: 1 },
        output: { width: 2, height: 1 },
        centerX: 1,
        centerY: 0.5,
        scale: 1,
        rotation: 0,
      },
    } as GeneralImageCandidate;
    f.worker.evaluateDeliveryGate.mockResolvedValueOnce({ ...result, version: version2 });
    const out = await f.gate(framedCandidate, { ...context(), target });
    expect(out.pass).toBe(true);
    const sent = f.worker.evaluateDeliveryGate.mock.calls[0]![0];
    expect(sent.targetAlpha8Base64).toBeNull();
    expect(sent.frame).toEqual(framedCandidate.frame);
    expect(parseGeneralImageDeliveryGateEvaluateRequest(sent)).not.toBeNull();
  });
});
