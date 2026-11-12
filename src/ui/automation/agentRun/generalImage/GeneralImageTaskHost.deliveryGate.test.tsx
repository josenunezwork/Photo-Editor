// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, type GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version } from '@/lib/automation/generalImage/deliveryGateTypes';
import * as taskController from '@/automationRuntime/generalImage/generalImageTaskController';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { GeneralImageTaskPanelProps } from './GeneralImageTaskPanel';
import { GeneralImageTaskHost } from './GeneralImageTaskHost';

const panel = vi.hoisted(() => ({ props: null as GeneralImageTaskPanelProps | null }));
vi.mock('./GeneralImageTaskPanel', () => ({ GeneralImageTaskPanel: (props: GeneralImageTaskPanelProps) => { panel.props = props; return null; } }));
const pairing = `http://127.0.0.1:48732/#${'a'.repeat(64)}`;
const workerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fake', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, modelCallCapacity: { version: GENERAL_IMAGE_MODEL_CALL_CAPACITY_SCHEMA, ready: true } };
const ready = { version, ready: true, segmentation: 'sam3.1-multiplex', gateVersion: 1 };
const controllers: ReturnType<typeof taskController.createGeneralImageTaskController>[] = [];
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
function fixture(probe: (signal: AbortSignal) => Promise<Response>) {
  const construct = vi.spyOn(taskController, 'createGeneralImageTaskController');
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('http://127.0.0.1:48732');
    expect(init?.headers).toMatchObject({ Authorization: `Bearer ${'a'.repeat(64)}` });
    expect(init?.credentials).toBe('omit'); expect(init?.redirect).toBe('error');
    if (url.pathname === '/v1/status') return json(workerStatus);
    if (url.pathname === '/v1/delivery-gate/status') return probe(init!.signal!);
    if (url.pathname === '/v1/delivery-gate/prepare') return json({ version, sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64), instances: [] });
    if (url.pathname === '/v1/delivery-gate/evaluate') return json({ version, gateVersion: 1, pass: false, failures: ['product-hue'], measured: ['product-hue'], unmeasured: {}, targetInstanceIds: [], products: null, people: null });
    throw new Error(`Unexpected path: ${url.pathname}`);
  });
  vi.stubGlobal('fetch', fetcher);
  const actions = { generalImage: { capture: vi.fn(), publish: vi.fn() } } as unknown as CanvasActions;
  render(<GeneralImageTaskHost initialGoal="Edit" projectId={null} projects={[]} actions={actions} onClose={vi.fn()} />);
  const pair = async (signal = new AbortController().signal) => {
    const result = await panel.props!.pairWorker(pairing, signal);
    if (result) controllers.push(result.controller);
    return result;
  };
  return { pair, construct, fetcher };
}
afterEach(() => { controllers.splice(0).forEach(controller => controller.dispose()); cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); panel.props = null; });

describe('product host delivery gate negotiation through the paired transport', () => {
  it.each([
    ['authenticated legacy route', () => json({ code: 'not-found' }, 404)],
    ['explicitly not ready', () => json({ ...ready, ready: false, segmentation: null })],
  ] as const)('preserves compatibility for %s', async (_name, response) => {
    const f = fixture(async () => response());
    expect(await f.pair()).not.toBeNull();
    expect(f.construct).toHaveBeenCalledTimes(1);
    expect(f.construct.mock.calls[0]![2]?.deliveryPolicy).toBeUndefined();
    expect(f.fetcher.mock.calls.at(-1)![0]).toBe('http://127.0.0.1:48732/v1/delivery-gate/status');
  });
  it('installs the real gate for ready workers and reaches prepare and evaluate over the paired transport', async () => {
    const f = fixture(async () => json(ready)); await f.pair();
    const policy = f.construct.mock.calls[0]![2]!.deliveryPolicy!;
    expect(policy.gateVetoesAccept).toBe(true);
    expect(policy.relaxedAccept).toBe(true);
    const source = { id: 'source', name: 'Photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'AQID/w==' };
    const candidate = { pixels: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } } as GeneralImageCandidate;
    expect(await policy.gate!(candidate, { taskId: 'task', intentEpoch: 0, source, target: null, signal: new AbortController().signal })).toMatchObject({ pass: false, failures: ['product-hue'] });
  });
  it.each([
    ['bad shape', async () => json({ ready: true }), 'invalid-response'],
    ['invalid JSON', async () => new Response('{'), 'invalid-response'],
    ['server failure', async () => json({ code: 'worker-failed' }, 503), 'http'],
    ['unauthenticated response', async () => json({ code: 'forbidden' }, 403), 'http'],
    ['unidentified 404', async () => json({ code: 'proxy-not-found' }, 404), 'http'],
    ['malformed legacy refusal', async () => json({ code: 'not-found', extra: true }, 404), 'http'],
    ['disconnect', async () => { throw new TypeError('fetch failed'); }, 'transport'],
    ['timeout', async () => { throw new DOMException('expired', 'TimeoutError'); }, 'timeout'],
  ] as const)('refuses %s without constructing a controller, then retries with a fresh capability probe', async (_name, response, reason) => {
    let recovered = false;
    const f = fixture(async () => recovered ? json(ready) : response());
    await expect(f.pair()).rejects.toMatchObject({ name: 'GeneralImageDeliveryGateStatusError', reason });
    expect(f.construct).not.toHaveBeenCalled();
    recovered = true;
    expect(await f.pair()).not.toBeNull();
    expect(f.construct.mock.calls[0]![2]?.deliveryPolicy?.gateVetoesAccept).toBe(true);
  });
  it('preserves a caller abort during the capability fetch', async () => {
    const abort = new AbortController(), reason = new DOMException('cancelled', 'AbortError');
    const f = fixture(async signal => { abort.abort(reason); signal.throwIfAborted(); return json(ready); });
    await expect(f.pair(abort.signal)).rejects.toBe(reason);
    expect(f.construct).not.toHaveBeenCalled();
  });
  it('refuses a capability fetch when its actual transport deadline expires', async () => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => timeout(20));
    const f = fixture(async signal => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    await expect(f.pair()).rejects.toMatchObject({ name: 'GeneralImageDeliveryGateStatusError', reason: 'timeout' });
    expect(f.construct).not.toHaveBeenCalled();
  });
});
