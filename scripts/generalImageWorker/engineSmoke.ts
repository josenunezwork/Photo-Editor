import { createGeneralImageReplayService, REPLAY_ENGINE_ID } from './replayService';
import { candidateFixtureService } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { parseGeneralImageModelTurnResult, parseGeneralImageWorkerStatus } from '@/lib/automation/generalImage/protocol';
import { parseGeneralImageImageVariantOutcome, parseGeneralImageImageVariantsResult } from '@/lib/automation/generalImage/imageVariantProtocol';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

/** Exercises the replay HTTP peer on its own port; saved settings and real providers are never loaded. */
export async function runEngineSmoke(): Promise<void> {
  const origin = 'http://127.0.0.1:5173';
  const service = createGeneralImageReplayService({ port: 0, origin });
  const port = await service.listen();
  let stage = 'discovery';
  const signal = AbortSignal.timeout(10_000);
  const call = (path: string, token = '', body?: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
    method: body === undefined ? 'GET' : 'POST', signal, redirect: 'error',
    headers: { Origin: origin, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = async (path: string, token = '', body?: unknown): Promise<unknown> => {
    const response = await call(path, token, body);
    if (!response.ok) throw new Error();
    return response.json() as Promise<unknown>;
  };
  const connect = async () => {
    const discovery = await json('discover') as { version?: unknown; challenge?: unknown };
    if (discovery.version !== 'engine-connect-v1' || typeof discovery.challenge !== 'string' || !/^[a-f0-9]{64}$/.test(discovery.challenge)) throw new Error();
    const connection = await json('connect', '', { challenge: discovery.challenge }) as { version?: unknown; token?: unknown };
    if (connection.version !== 'engine-connect-v1' || typeof connection.token !== 'string' || !/^[a-f0-9]{64}$/.test(connection.token)) throw new Error();
    return connection.token;
  };
  try {
    const token = await connect();
    stage = 'status';
    const status = parseGeneralImageWorkerStatus(await json('status', token));
    if (status?.workerId !== REPLAY_ENGINE_ID || !status.providerReady) throw new Error();
    const source = { id: 'source', name: 'Smoke photo', role: 'source' as const, width: 1, height: 1, rgbaBase64: 'ChQe/w==' };
    const planner: GeneralImageModelRequest = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'smoke-task', intentEpoch: 0, role: 'planner', routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId,
      routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 2_000_000, planAllowed: false, goal: 'Warm the photo',
      assets: [{ id: source.id, name: source.name, role: source.role, width: 1, height: 1 }], journal: [], previews: [], feedback: '',
      shareEvidence: true, remainingInspections: 4, observations: [], userDirections: [], previousProgram: null, remainingExperiments: 8,
      imageServicesAllowed: true, imageService: candidateFixtureService, maxImageCostMicros: 1_000_000,
      requirements: [{ id: 'req-1', text: 'Warm the photo', status: 'open' }], step: 1,
    };
    stage = 'planning';
    const turn = parseGeneralImageModelTurnResult(await json('turn', token, planner));
    if (turn?.proposal.kind !== 'image-edit' || turn.receipt?.taskId !== planner.taskId) throw new Error();
    await json('edit-scope/whole-photo', token, { version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, turnId: 0 });
    const variants = {
      version: GENERAL_IMAGE_PROTOCOL, taskId: planner.taskId, intentEpoch: 0, requestId: 'smoke-request', humanSelection: true, source, mask: null,
      variants: Array.from({ length: 3 }, () => ({ prompt: 'Warm it', explanation: 'Smoke replay' })), imageService: candidateFixtureService,
      maxCostMicrosPerCall: 100_000, reviewCeilingMicros: 210_000, selectorCeilingMicros: 21_000,
    };
    stage = 'result delivery';
    const response = await call('image-variants', token, variants);
    if (!response.ok || response.headers.get('content-type') !== 'application/x-ndjson') throw new Error();
    const lines = (await response.text()).trim().split('\n').map(line => JSON.parse(line) as { outcome?: unknown; result?: unknown });
    const result = parseGeneralImageImageVariantsResult(lines.at(-1)?.result);
    if (lines.length !== 4 || !result || result.taskId !== planner.taskId || result.requestId !== variants.requestId || result.outcomes.length !== 3) throw new Error();
    for (let index = 0; index < 3; index++) {
      const streamed = parseGeneralImageImageVariantOutcome(lines[index]?.outcome), final = result.outcomes[index];
      if (streamed?.kind !== 'candidate' || final?.kind !== 'candidate' || JSON.stringify(streamed) !== JSON.stringify(final)) throw new Error();
      const pixels = decodeGeneralImagePixels(final.result.pixels);
      if (!pixels || pixels[0] !== 10 + (index + 1) * 25 || pixels[1] !== 20 || pixels[2] !== 30 || pixels[3] !== 255) throw new Error();
    }
    stage = 'cancellation';
    const cancelled = await json('cancel', token, { taskId: planner.taskId }) as { cancelled?: unknown };
    if (cancelled.cancelled !== true || (await call('image-variants', token, variants)).status !== 409) throw new Error();
    stage = 'reconnection';
    const next = await connect();
    if (next === token || parseGeneralImageWorkerStatus(await json('status', next))?.workerId !== REPLAY_ENGINE_ID) throw new Error();
  } catch {
    // Errors from HTTP bodies or credentials never become terminal output.
    throw new Error(`Engine smoke failed during ${stage}.`);
  } finally {
    await service.close();
  }
}
