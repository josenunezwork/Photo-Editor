import { createServer } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageRegionResult } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageModelRequest,
  type GeneralImageModelTurnResult,
  type GeneralImageProposal,
} from '@/lib/automation/generalImage/types';
import { SAM31_CHECKPOINT_SHA256, SAM31_MODEL_ID, SAM31_VERSION, type Sam31Request, type Sam31Response } from '@/lib/segmentation/sam31Protocol';
import {
  createGeneralImageWorkerService,
  extractChromaStrokeMask,
  extendBadgeTaglineMask,
  parseTextOrBadgePrompt,
  type GeneralImageComputeRunner,
  type GeneralImageWorkerBackend,
  type GeneralImageWorkerService,
  type Sam31WorkerRunner,
} from './service';

const origin = 'http://127.0.0.1:38481';
const token = 'c'.repeat(64);
const policy = {
  policyId: 'd'.repeat(64),
  plannerProvider: 'openai' as const,
  plannerAdapterRevision: 'openai-responses-v1' as const,
  routine: { model: 'routine', maxCostMicrosPerCall: 21000 },
  repair: { model: 'repair', maxCostMicrosPerCall: 210000 },
  critic: { model: 'critic', maxCostMicrosPerCall: 21000 },
  'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 },
  maxRepairCallsPerTask: 8,
  maxConcurrentModelCalls: 4,
  maxInputTokens: 64000,
  maxOutputTokens: 8192,
} as const;

let service: GeneralImageWorkerService | null = null;
afterEach(async () => {
  await service?.close();
  service = null;
});

function freePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') return reject(new Error('port'));
      server.close(() => resolve(address.port));
    });
  });
}

function fillRectRgba(
  rgba: Uint8Array,
  width: number,
  x0: number,
  y0: number,
  bw: number,
  bh: number,
  color: readonly [number, number, number, number],
): void {
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      rgba.set(color, (y * width + x) * 4);
    }
  }
}

function makeAlphaRect(width: number, height: number, x0: number, y0: number, bw: number, bh: number): Uint8Array {
  const alpha = new Uint8Array(width * height);
  for (let y = y0; y < y0 + bh; y += 1) {
    for (let x = x0; x < x0 + bw; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return alpha;
}

function samAnswer(
  request: Sam31Request,
  masks: readonly Readonly<{ alpha: Uint8Array; score: number }>[],
  detectedCount = masks.length,
): Sam31Response {
  return {
    version: SAM31_VERSION,
    requestId: request.requestId,
    sourceSha256: request.source.sha256,
    width: request.source.width,
    height: request.source.height,
    modelId: SAM31_MODEL_ID,
    checkpointSha256: SAM31_CHECKPOINT_SHA256,
    backend: 'mps',
    mode: request.mode,
    masks: masks.map(item => ({
      alpha8Base64: Buffer.from(item.alpha).toString('base64'),
      score: item.score,
      scoreKind: request.mode === 'text' ? 'detector-confidence' : 'predicted-iou',
    })),
    detectedCount,
    hasMore: detectedCount > masks.length,
    elapsedMs: { encode: 1, decode: 1 },
  };
}

describe('parseTextOrBadgePrompt, chroma/stroke helper, and badge tagline extension', () => {
  it('strips colour/modifier adjectives for text/badge prompts and ignores hardware prompts', () => {
    expect(parseTextOrBadgePrompt('red promotional text')).toMatchObject({
      colour: 'red',
      plainNoun: 'text',
      isText: true,
      isBadge: false,
      isPromo: true,
    });
    expect(parseTextOrBadgePrompt('old badge')).toMatchObject({
      colour: null,
      plainNoun: 'badge',
      isBadge: true,
    });
    expect(parseTextOrBadgePrompt('gold seal on locker')).toMatchObject({
      colour: 'yellow',
      plainNoun: 'seal',
      isBadge: true,
      hostHints: ['locker'],
    });
    for (const hw of ['keypad', 'handle', 'hinge', 'lock', 'nameplate']) {
      expect(parseTextOrBadgePrompt(hw)).toBeNull();
    }
  });

  it('extracts CIE Lab red text strokes inside padded/chained product bounds while ignoring black text and neutral doors', () => {
    const w = 220;
    const h = 220;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Grey mailbox body in center (x=60..160, y=40..180)
    fillRectRgba(rgba, w, 60, 40, 100, 140, [210, 210, 210, 255]);
    // Black door number plate inside mailbox (must stay unmasked)
    fillRectRgba(rgba, w, 100, 60, 18, 18, [25, 25, 25, 255]);
    // Grey disclaimer text on left margin (must stay unmasked)
    fillRectRgba(rgba, w, 10, 100, 35, 10, [150, 150, 150, 255]);
    // Red promotional text crossing mailbox and extending onto right white margin
    fillRectRgba(rgba, w, 75, 95, 70, 16, [225, 72, 62, 255]);
    fillRectRgba(rgba, w, 155, 95, 28, 16, [225, 72, 62, 255]); // chained extension outside mailbox bbox
    // Distant unrelated red mark far away in bottom-left corner (outside chain gap)
    fillRectRgba(rgba, w, 2, 200, 10, 10, [225, 45, 45, 255]);

    const res = extractChromaStrokeMask(rgba, w, h, 'red', { x: 60, y: 40, width: 100, height: 140 });
    expect(res).not.toBeNull();
    expect(res!.componentCount).toBe(2);
    // Red text inside mailbox and chained outside right edge are both covered.
    expect(res!.alpha[102 * w + 100]).toBe(255);
    expect(res!.alpha[102 * w + 168]).toBe(255);
    // Black door number, grey disclaimer, and distant corner mark are excluded.
    expect(res!.alpha[68 * w + 108]).toBe(0);
    expect(res!.alpha[105 * w + 25]).toBe(0);
    expect(res!.alpha[205 * w + 6]).toBe(0);
  });

  it('extends a corner badge mask to cover isolated tagline text beneath it without touching dark product edges', () => {
    const w = 160;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Dark blue locker body on the left (x=10..80)
    fillRectRgba(rgba, w, 10, 10, 70, 140, [30, 80, 160, 255]);
    // Corner badge pill (x=100..150, y=125..143)
    fillRectRgba(rgba, w, 100, 125, 50, 18, [120, 150, 180, 255]);
    // Isolated tagline strokes directly beneath the badge, including one stroke touching the bottom badge border (y=143).
    fillRectRgba(rgba, w, 105, 143, 16, 4, [40, 40, 40, 255]);
    fillRectRgba(rgba, w, 126, 147, 18, 3, [40, 40, 40, 255]);

    const badgeAlpha = makeAlphaRect(w, h, 100, 125, 50, 18);
    const extended = extendBadgeTaglineMask(badgeAlpha, rgba, w, h);
    expect(extended[145 * w + 112]).toBe(255);
    expect(extended[148 * w + 134]).toBe(255);
    // Locker pixels stay untouched.
    expect(extended[130 * w + 50]).toBe(0);
  });
});

describe('/v1/region text/badge chroma union and logo fallback', () => {
  it('strips colour adjectives for SAM, unions red Lab strokes with 5 px dilation, and subtracts people', async () => {
    const w = 96;
    const h = 96;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    fillRectRgba(rgba, w, 18, 12, 60, 72, [210, 210, 210, 255]);
    // Red promo text bar at y=40..52, x=24..72
    fillRectRgba(rgba, w, 24, 40, 48, 12, [225, 65, 58, 255]);
    const source = { id: 'source', name: 'Mailbox', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    const mailboxMask = makeAlphaRect(w, h, 18, 12, 60, 72);
    const personMask = makeAlphaRect(w, h, 64, 34, 20, 24); // overlaps right tip of red text

    const queries: string[] = [];
    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'text') queries.push(request.text);
        if (request.mode === 'text' && request.text === 'person') return samAnswer(request, [{ alpha: personMask, score: 0.97 }]);
        if (request.mode === 'text' && request.text === 'mailbox') return samAnswer(request, [{ alpha: mailboxMask, score: 0.91 }]);
        // SAM 'text' finds nothing on red promotional overlays (matching real SAM 3.1 behaviour).
        return samAnswer(request, []);
      }),
      close: vi.fn(async () => undefined),
    };

    const port = await freePort();
    const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({
      proposal,
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    });
    const backend: GeneralImageWorkerBackend = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null })),
      propose: vi.fn(async request => turn(request, { kind: 'question', question: 'Proceed?', options: [] })),
      imageEdit: vi.fn(async () => { throw new Error('No image service'); }),
    };
    const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token });
    await service.listen();

    const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'promo-task', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove red promotional text', assets: [{ id: 'source', name: 'Mailbox', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove red text', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    const res = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'promo-task',
      intentEpoch: 1,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'red promotional text', exemplarBox: null } },
    });
    expect(res.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await res.json());
    expect(parsed).not.toBeNull();
    expect(parsed!.regions).toHaveLength(1);
    // Colour adjective was stripped before SAM query.
    expect(queries[0]).toBe('text');

    const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');
    // Center of red text is masked, plus 5 px dilation margin above (y=36).
    expect(alpha[45 * w + 40]).toBe(255);
    expect(alpha[36 * w + 40]).toBe(255);
    // Person pixels overlapping right tip of red text remain strictly excluded (ADR 0163).
    expect(alpha[45 * w + 70]).toBe(0);
  });

  it('falls back from badge to logo, extends tagline below the badge, and dilates 5 px', async () => {
    const w = 96;
    const h = 96;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    fillRectRgba(rgba, w, 6, 6, 42, 82, [40, 90, 150, 255]); // locker
    fillRectRgba(rgba, w, 58, 70, 32, 12, [110, 145, 175, 255]); // corner badge
    fillRectRgba(rgba, w, 62, 85, 24, 3, [35, 35, 35, 255]); // tagline beneath badge
    const source = { id: 'source', name: 'Locker', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    const logoMask = makeAlphaRect(w, h, 58, 70, 32, 12);

    const queries: string[] = [];
    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'text') queries.push(request.text);
        if (request.mode === 'text' && request.text === 'logo') return samAnswer(request, [{ alpha: logoMask, score: 0.92 }]);
        return samAnswer(request, []);
      }),
      close: vi.fn(async () => undefined),
    };

    const port = await freePort();
    const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({
      proposal,
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    });
    const backend: GeneralImageWorkerBackend = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null })),
      propose: vi.fn(async request => turn(request, { kind: 'question', question: 'Proceed?', options: [] })),
      imageEdit: vi.fn(async () => { throw new Error('No image service'); }),
    };
    const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token });
    await service.listen();

    const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'badge-task', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove old badge', assets: [{ id: 'source', name: 'Locker', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove badge', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    const res = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'badge-task',
      intentEpoch: 1,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'old badge', exemplarBox: null } },
    });
    expect(res.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await res.json());
    expect(parsed).not.toBeNull();
    expect(parsed!.regions).toHaveLength(1);
    expect(queries.slice(0, 2)).toEqual(['badge', 'logo']);

    const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');
    // Badge pill + tagline + 5 px dilation above pill (y=66) are covered, locker body is untouched.
    expect(alpha[75 * w + 70]).toBe(255);
    expect(alpha[86 * w + 70]).toBe(255);
    expect(alpha[66 * w + 70]).toBe(255);
    expect(alpha[40 * w + 25]).toBe(0);
  });

  it('grows deterministic text masks to cover measured drop shadows and at least 8 px at 1000 px scale', async () => {
    const w = 600;
    const h = 600;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [245, 245, 245, 255]);
    fillRectRgba(rgba, w, 120, 80, 360, 440, [205, 205, 205, 255]); // grey mailbox
    // Dark drop shadow offset 11 px below and right of red promotional lettering
    fillRectRgba(rgba, w, 184, 274, 247, 47, [48, 48, 48, 255]);
    fillRectRgba(rgba, w, 180, 270, 240, 40, [225, 62, 55, 255]);
    const source = { id: 'source', name: 'MailboxShadow', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    const mailboxMask = makeAlphaRect(w, h, 120, 80, 360, 440);

    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'text' && request.text === 'mailbox') return samAnswer(request, [{ alpha: mailboxMask, score: 0.92 }]);
        return samAnswer(request, []);
      }),
      close: vi.fn(async () => undefined),
    };

    const port = await freePort();
    const turn = (request: GeneralImageModelRequest, proposal: GeneralImageProposal): GeneralImageModelTurnResult => ({
      proposal,
      receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: policy.policyId, route: request.routing.route, model: 'routine', reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 1 } },
    });
    const backend: GeneralImageWorkerBackend = {
      status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai', model: 'routine', providerReady: true, modelRouting: policy, imageService: null })),
      propose: vi.fn(async request => turn(request, { kind: 'question', question: 'Proceed?', options: [] })),
      imageEdit: vi.fn(async () => { throw new Error('No image service'); }),
    };
    const runner: GeneralImageComputeRunner = { available: vi.fn(async () => true), experiment: vi.fn(), cancel: vi.fn(async () => undefined) };
    service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token });
    await service.listen();

    const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'promo-shadow-task', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.', assets: [{ id: 'source', name: 'MailboxShadow', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove red text', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    const res = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'promo-shadow-task',
      intentEpoch: 1,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'red promotional text', exemplarBox: null } },
    });
    expect(res.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await res.json());
    expect(parsed!.regions).toHaveLength(1);
    const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');
    // Both the red stroke (y=290) and the full dark drop shadow 11 px below (y=320) are covered.
    expect(alpha[290 * w + 300]).toBe(255);
    expect(alpha[320 * w + 300]).toBe(255);
    expect(alpha[320 * w + 430]).toBe(255);
  });
});
