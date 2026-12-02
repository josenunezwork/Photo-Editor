import { createServer } from 'node:net';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL as version } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY as policy, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createOpenAIImageService, OPENAI_IMAGE_EXECUTION_REVISION } from './openAIImageService';
import { createGeneralImageWorkerService } from './service';

const origin = 'http://127.0.0.1:38481';
const proof = 'a'.repeat(64);
const model = 'gpt-image-2.5-sunburst';
const imageService = { provider: 'openai', model, executionRevision: OPENAI_IMAGE_EXECUTION_REVISION, maxCostMicrosPerCall: 500_000 };
const source = { id: 'source', name: 'Private client invoice.tiff', role: 'source', ...encodeGeneralImagePixels(2, 1, Uint8Array.of(10, 20, 30, 255, 40, 50, 60, 255))! };
const mask = { id: 'mask', name: 'Private client mask.tiff', role: 'mask', ...encodeGeneralImagePixels(2, 1, Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0))! };

async function reservePort(): Promise<number> {
  const probe = createServer();
  return await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => address && typeof address !== 'string' ? resolve(address.port) : reject(new Error('No fixture port')));
    });
  });
}

it.each(['success', 'failure', 'wrong-model', 'no-consent'] as const)('binds the outbound image disclosure before dispatch and records %s', async outcome => {
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(join('.tmp', 'image-escalation-test-'));
  const reservationLedgerPath = join(directory, 'ledger.json');
  const port = await reservePort();
  const url = `http://127.0.0.1:${port}/v1`;
  const readLedger = async () => JSON.parse(await readFile(reservationLedgerPath, 'utf8')) as {
    imageEscalations?: { reservationId: string; requestBytes: number; outcome?: string }[];
    records: unknown[];
  };
  let requests = 0;
  let requestBytes = 0;
  let beforeSend: Awaited<ReturnType<typeof readLedger>> | null = null;
  let filenames: string[] = [];
  const adapter = createOpenAIImageService({
    apiKey: 'synthetic-fixture', maxCostMicrosPerCall: imageService.maxCostMicrosPerCall,
    model: outcome === 'wrong-model' ? 'gpt-image-2.6-sunburst' : model,
    fetcher: async (destination, init) => {
      requests += 1;
      beforeSend = await readLedger();
      const outbound = new Request(destination, init);
      requestBytes = (await outbound.clone().arrayBuffer()).byteLength;
      const form = await outbound.formData();
      filenames = [...form.values()].flatMap(value => typeof value === 'string' ? [] : [value.name]);
      if (outcome === 'failure') return Response.json({ error: { code: 'moderation_blocked' } }, { status: 400 });
      const [width, height] = String(form.get('size')).split('x').map(Number) as [number, number];
      const data = new Uint8Array(width * height * 4).fill(255);
      return Response.json({ data: [{ b64_json: Buffer.from(encodeRgba8Png({ width, height, data })).toString('base64') }] });
    },
  });
  const unexpected = async () => { throw new Error('Unexpected compute'); };
  const worker = createGeneralImageWorkerService({
    port, origin, token: proof, reservationLedgerPath,
    backend: {
      status: async () => ({ version, workerId: 'synthetic', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService }),
      imageEdit: (request, signal, partial) => adapter.imageEdit(request, signal, partial),
      propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] }),
    },
    runner: { available: async () => true, experiment: unexpected, cancel: async () => undefined },
  });
  const post = (route: string, body: unknown) => fetch(`${url}/${route}`, {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${proof}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const taskId = 'synthetic-escalation';
  try {
    await worker.listen();
    expect((await post('turn', {
      version, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
      goal: 'Add a red balloon', maxModelCostMicros: 500_000, maxImageCostMicros: outcome === 'no-consent' ? 0 : imageService.maxCostMicrosPerCall,
      assets: [source, mask].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
      journal: [], previews: [], planAllowed: true, feedback: '', previousProgram: null, shareEvidence: false,
      remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
      ...(outcome === 'no-consent' ? { imageServicesAllowed: false } : { imageServicesAllowed: true, imageService }),
      requirements: [{ id: 'req-1', text: 'Add a red balloon', status: 'open' }], step: 1,
    })).status).toBe(200);
    const response = await post('image-edit', {
      version, taskId, intentEpoch: 0, source, mask, maskOrigin: 'person', prompt: 'Add a red balloon', imageService,
      maxCostMicros: imageService.maxCostMicrosPerCall,
    });
    const ledger = await readLedger();
    if (outcome === 'no-consent') {
      expect(response.status).toBe(409);
      expect(requests).toBe(0);
      expect(ledger.imageEscalations).toBeUndefined();
      return;
    }
    expect(response.status).toBe(outcome === 'success' ? 200 : 422);
    if (outcome === 'wrong-model') {
      expect(requests).toBe(0);
      expect(ledger.imageEscalations).toBeUndefined();
      expect(ledger.records).toContainEqual(expect.objectContaining({ taskId, status: 'released' }));
      return;
    }
    expect(requests).toBe(1);
    expect(filenames).toEqual(['source.png', 'mask.png']);
    const pending = (beforeSend as Awaited<ReturnType<typeof readLedger>> | null)?.imageEscalations;
    expect(pending).toEqual([expect.objectContaining({
      recipient: 'https://api.openai.com/v1/images/edits', model, requestBytes,
      crop: { x: 0, y: 0, width: 2, height: 1 },
      consent: { intentEpoch: 0, editArea: 'person-mask', originalReference: false, approvedReferences: 0 },
      quotedMicros: expect.any(Number),
    })]);
    expect(pending?.[0]?.outcome).toBeUndefined();
    expect(ledger.imageEscalations).toEqual([{ ...pending?.[0], outcome }]);
    expect(ledger.records).toContainEqual(expect.objectContaining({
      reservationId: pending?.[0]?.reservationId, taskId, status: 'settled', chargedMicros: expect.any(Number),
    }));
  } finally {
    await worker.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('forwards surgicalCheckpoint pixels as outbound.source while keeping grant source pinned', async () => {
  await mkdir('.tmp', { recursive: true });
  const directory = await mkdtemp(join('.tmp', 'image-surgical-checkpoint-test-'));
  const reservationLedgerPath = join(directory, 'ledger.json');
  const port = await reservePort();
  const url = `http://127.0.0.1:${port}/v1`;
  const w = 16, h = 16;
  const origBytes = new Uint8Array(w * h * 4);
  const checkpointBytes = new Uint8Array(w * h * 4);
  const maskBytes = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    origBytes.set([210, 40, 30, 255], p * 4);
    checkpointBytes.set([135, 138, 142, 255], p * 4);
  }
  maskBytes.set([0, 0, 0, 255], 0);
  const origSource = { id: 'source', name: 'Source', role: 'source' as const, ...encodeGeneralImagePixels(w, h, origBytes)! };
  const editMask = { id: 'mask', name: 'Mask', role: 'mask' as const, ...encodeGeneralImagePixels(w, h, maskBytes)! };
  const checkpointPixels = encodeGeneralImagePixels(w, h, checkpointBytes)!;

  let seenOutbound: { sourceBase64: string; hasCheckpointField: boolean } | null = null;
  const unexpected = async () => { throw new Error('Unexpected compute'); };
  const worker = createGeneralImageWorkerService({
    port, origin, token: proof, reservationLedgerPath,
    backend: {
      status: async () => ({ version, workerId: 'synthetic', runtime: 'ready', provider: 'openai', model: policy.routine.model, providerReady: true, modelRouting: policy, imageService }),
      imageEdit: async req => {
        seenOutbound = { sourceBase64: req.source.rgbaBase64, hasCheckpointField: 'surgicalCheckpoint' in req };
        const edited = decodeGeneralImagePixels(req.source)!.slice();
        edited.set([42, 44, 46, 255], 0);
        return {
          pixels: encodeGeneralImagePixels(w, h, edited)!,
          summary: 'Repaired.',
          measurements: {},
          chargedMicros: 40_000,
          costStatus: 'upper-bound' as const,
        };
      },
      propose: async request => generalImageTestTurn(request, { kind: 'question', question: 'Which color?', options: [] }),
    },
    runner: { available: async () => true, experiment: unexpected, cancel: async () => undefined },
  });
  const post = (route: string, body: unknown) => fetch(`${url}/${route}`, {
    method: 'POST',
    headers: { Origin: origin, Authorization: `Bearer ${proof}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const taskId = 'surgical-checkpoint-task';
  try {
    await worker.listen();
    expect((await post('turn', {
      version, taskId, intentEpoch: 0, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' },
      goal: 'Remove the mark', maxModelCostMicros: 500_000, maxImageCostMicros: imageService.maxCostMicrosPerCall,
      assets: [origSource, editMask].map(({ id, name, role, width, height }) => ({ id, name, role, width, height })),
      journal: [], previews: [], planAllowed: true, feedback: '', previousProgram: null, shareEvidence: false,
      remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [],
      imageServicesAllowed: true, imageService,
      requirements: [{ id: 'req-1', text: 'Remove the mark', status: 'open' }], step: 1,
    })).status).toBe(200);
    const response = await post('image-edit', {
      version, taskId, intentEpoch: 0, source: origSource, mask: editMask, maskOrigin: 'person',
      prompt: 'Repair the measured damage.', imageService, cropOnly: true, quality: 'low',
      patchKind: 'surgical-repair', surgicalCheckpoint: checkpointPixels, maxCostMicros: 150_000,
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { pixels: { width: number; height: number; rgbaBase64: string } };
    expect(seenOutbound).toEqual({ sourceBase64: checkpointPixels.rgbaBase64, hasCheckpointField: false });
    const returned = decodeGeneralImagePixels(body.pixels)!;
    expect(Array.from(returned.subarray(0, 4))).toEqual([42, 44, 46, 255]);
    // Outside the mask, pixels must keep surgicalCheckpoint [135,138,142], not repaint origSource [210,40,30].
    expect(Array.from(returned.subarray(4, 8))).toEqual([135, 138, 142, 255]);
  } finally {
    await worker.close();
    await rm(directory, { recursive: true, force: true });
  }
});
