import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest, type GeneralImageModelRoutingPolicy } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY as policy, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageWorkerService, type GeneralImageWorkerBackend, type GeneralImageWorkerService } from './service';

const origin = 'http://127.0.0.1:38481';
const token = 'a'.repeat(64);
const payload: GeneralImageModelRequest = {
  version: GENERAL_IMAGE_PROTOCOL, taskId: 'task', intentEpoch: 0, role: 'planner',
  routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
  maxModelCostMicros: 500_000, planAllowed: true, goal: 'Restore color',
  assets: [{ id: 'source', name: 'Photo', role: 'source', width: 1, height: 1 }],
  journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: true,
  remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
  imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'req-1', text: 'Restore color', status: 'open' }], step: 1,
};

let service: GeneralImageWorkerService | undefined;
afterEach(async () => { await service?.close(); service = undefined; });

async function fixture(modelRouting: GeneralImageModelRoutingPolicy, propose: GeneralImageWorkerBackend['propose']) {
  const port = await new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject(Error('Port unavailable')));
    });
  });
  const backend: GeneralImageWorkerBackend = {
    status: async () => ({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai',
      model: modelRouting.routine.model, providerReady: true, modelRouting, imageService: null,
    }),
    propose,
    imageEdit: async () => { throw Error('Image dispatch was unexpected'); },
  };
  const runner = { available: async () => true, experiment: async () => { throw Error('Sandbox dispatch was unexpected'); }, cancel: async () => {} };
  service = createGeneralImageWorkerService({ backend, runner, port, origin, token });
  await service.listen();
  return {
    service,
    call: (body: unknown) => fetch(`http://127.0.0.1:${port}/v1/turn`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  };
}

describe('shared assignment model spend', () => {
 it.each(['overage', 'unconfirmed'] as const)('waits for settlement and blocks siblings after %s', async failure => {
  const ceiling = 200_000;
  const cap = 500_000;
  const sharedPolicy = { ...policy, routine: { ...policy.routine, maxCostMicrosPerCall: ceiling } };

  const gates = Array.from({ length: 4 }, () => {
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    return { promise, release };
  });
  let dispatched = 0;
  const propose: GeneralImageWorkerBackend['propose'] = async request => {
   const ordinal = dispatched++;
   expect(request).not.toHaveProperty('assignmentModelAllowanceMicros');
   expect(request).not.toHaveProperty('assignmentTotalAllowanceMicros');
   await gates[ordinal]!.promise;
   if (failure === 'unconfirmed' && ordinal === 2) throw new Error('transport lost');
   const result = generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] });
   return { ...result, receipt: { ...result.receipt, reservedMicros: ceiling, usage: { ...result.receipt.usage!, estimatedCostMicros: ordinal === 2 ? 220_000 : 150_000 } } };
  };
  const { call, service: worker } = await fixture(sharedPolicy, propose);
  const requests = gates.map((_, ordinal) => call({
   ...payload, taskId: 'parallel-' + ordinal, assignmentId: 'shared-photos', maxModelCostMicros: cap,
   assignmentModelAllowanceMicros: cap, assignmentTotalAllowanceMicros: cap,
   assignmentAllowanceMicros: 0, maxImageCostMicros: 0, imageServicesAllowed: false, imageService: undefined,
  }));
  const snapshot = () => worker.spendLedgerSnapshot!('shared-photos');
  try {
   await vi.waitFor(() => expect(dispatched).toBe(2));
   expect(snapshot()).toMatchObject({ allowanceMicros: cap, heldMicros: 400_000, settledMicros: 0 });
   gates[0]!.release();
   await vi.waitFor(() => expect(snapshot().settledMicros).toBe(150_000));
   expect(dispatched).toBe(2);
   gates[1]!.release();
   await vi.waitFor(() => expect(dispatched).toBe(3));
   expect(snapshot()).toMatchObject({ heldMicros: 200_000, settledMicros: 300_000, remainingMicros: 0 });
   gates[2]!.release();
   const responses = await Promise.all(requests);
   expect(responses.map(response => response.status).sort()).toEqual([200, 200, 409, 502]);
   expect(dispatched).toBe(3);
   expect(snapshot()).toMatchObject(failure === 'overage'
    ? { blocked: true, heldMicros: 0, settledMicros: 520_000 }
    : { blocked: true, heldMicros: 0, settledMicros: 300_000, unconfirmedMicros: 200_000 });
  } finally {
   for (const gate of gates) gate.release();
   await Promise.allSettled(requests);
  }
 });
});
