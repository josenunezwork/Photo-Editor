import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import jpeg from 'jpeg-js';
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
  growBadgeOverlayMask,
  inferRequestedTextBadgeColour,
  parseTextOrBadgePrompt,
  type GeneralImageComputeRunner,
  type GeneralImageWorkerBackend,
  type GeneralImageWorkerService,
  type Sam31WorkerRunner,
} from './service';

const SMB_ROOT = [
  resolve(process.cwd(), 'tests/fixtures/photos/smb'),
  '/Users/josenunez/Projects/Photo Editor/tests/fixtures/photos/smb',
].find(p => existsSync(join(p, 'lockers')) && existsSync(join(p, 'mailboxes')));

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

  it('infers a requested text/badge colour from the task goal without matching product colours', () => {
    expect(inferRequestedTextBadgeColour(['Remove the red promotional text. Keep the mailbox exactly as it is.'], { isText: true, isBadge: false })).toBe('red');
    expect(inferRequestedTextBadgeColour(['Remove the gold seal from the locker.'], { isText: false, isBadge: true })).toBe('yellow');
    expect(inferRequestedTextBadgeColour(['Remove the old logo badge on the blue locker.'], { isText: false, isBadge: true })).toBeNull();
    expect(inferRequestedTextBadgeColour(['Make this locker dark blue. Keep everything else the same.'], { isText: true, isBadge: false })).toBeNull();
  });

  it('excludes grey captions and black logos when a coloured text prompt or task goal names red, even if SAM returns a giant all-text mask', async () => {
    const w = 240;
    const h = 240;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    fillRectRgba(rgba, w, 75, 20, 90, 180, [75, 58, 48, 255]); // dark bronze mailbox
    // Red promotional text across mailbox (y=90..112, x=50..190)
    fillRectRgba(rgba, w, 50, 90, 140, 22, [215, 65, 58, 255]);
    // Grey caption on left margin (y=115..135, x=5..40)
    fillRectRgba(rgba, w, 5, 115, 35, 20, [135, 135, 135, 255]);
    // Grey bottom caption (y=215..228, x=40..135) and black MAILBOXES logo (y=215..232, x=155..232)
    fillRectRgba(rgba, w, 40, 215, 95, 13, [145, 145, 145, 255]);
    fillRectRgba(rgba, w, 155, 215, 77, 17, [25, 25, 25, 255]);

    const source = { id: 'source', name: 'BronzeMailbox', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    const mailboxMask = makeAlphaRect(w, h, 75, 20, 90, 180);
    // Simulate SAM returning one combined mask covering red text + grey captions + black logo (exact T4 failure mode).
    const giantAllTextMask = new Uint8Array(w * h);
    for (const [bx, by, bw, bh] of [[50, 90, 140, 22], [5, 115, 35, 20], [40, 215, 95, 13], [155, 215, 77, 17]] as const) {
      for (let y = by; y < by + bh; y += 1) for (let x = bx; x < bx + bw; x += 1) giantAllTextMask[y * w + x] = 255;
    }

    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'text' && request.text === 'mailbox') return samAnswer(request, [{ alpha: mailboxMask, score: 0.93 }]);
        if (request.mode === 'text' && request.text === 'text') return samAnswer(request, [{ alpha: giantAllTextMask, score: 0.88 }]);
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
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 't4-colour-only', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.', assets: [{ id: 'source', name: 'BronzeMailbox', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove red text', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    // Test both explicit colour prompt ('red promotional text') and omitted-colour planner prompt ('watermark' as in T4).
    for (const samText of ['red promotional text', 'watermark']) {
      const res = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId: 't4-colour-only',
        intentEpoch: 1,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: samText, exemplarBox: null } },
      });
      expect(res.status).toBe(200);
      const parsed = parseGeneralImageRegionResult(await res.json());
      expect(parsed!.regions).toHaveLength(1);
      const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');
      // Red text is covered.
      expect(alpha[100 * w + 120]).toBe(255);
      // Left grey caption, bottom grey caption, and black MAILBOXES logo are strictly excluded (0%).
      expect(alpha[125 * w + 20]).toBe(0);
      expect(alpha[220 * w + 85]).toBe(0);
      expect(alpha[222 * w + 190]).toBe(0);
    }

    // Requesting a colour that is absent ('blue promotional text') never falls back to uncoloured grey/black text.
    const absentRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 't4-colour-only',
      intentEpoch: 1,
      assets: [source],
      operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: 'blue promotional text', exemplarBox: null } },
    });
    expect(absentRes.status).toBe(200);
    const absentParsed = parseGeneralImageRegionResult(await absentRes.json());
    expect(absentParsed!.regions).toHaveLength(0);
  });

  it.skipIf(!SMB_ROOT)('real T3/T4/T5 photos: named-colour mask covers >= 98% of red strokes and 0% of grey/black text and MAILBOXES logo', async () => {
    const photos = [
      { id: 'T3', file: 'mailboxes/02-recessed-mounted-4c-horizontal-mailbox-6-door-high-unit-23-7.jpg', promptText: 'promotional text' },
      { id: 'T4', file: 'mailboxes/04-free-standing-4c-horizontal-mailbox-unit-includes-3716s-czfu.jpg', promptText: 'watermark' },
      { id: 'T5', file: 'mailboxes/39-custom-maximum-height-recessed-mounted-4c-horizontal-mailbox.jpg', promptText: 'red promotional text' },
    ] as const;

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

    const allTextUnionByPhoto = new Map<string, Uint8Array>();
    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        // Simulate SAM returning a noisy all-text mask that covers red text + grey captions + bottom MAILBOXES logo.
        if (request.mode === 'text' && request.text === 'text') {
          const full = allTextUnionByPhoto.get(request.source.sha256);
          if (full) return samAnswer(request, [{ alpha: full, score: 0.72 }]);
        }
        return samAnswer(request, []);
      }),
      close: vi.fn(async () => undefined),
    };
    service = createGeneralImageWorkerService({ backend, runner, sam31: sam, port, origin, token });
    await service.listen();
    const call = (path: string, body: unknown) => fetch(`http://127.0.0.1:${port}/v1/${path}`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    for (const item of photos) {
      const dec = jpeg.decode(new Uint8Array(readFileSync(join(SMB_ROOT!, item.file))), { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
      const w = dec.width;
      const h = dec.height;
      const rgba = new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength);
      const source = { id: 'source', name: item.id, role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
      // Build a worst-case SAM 'text' mask covering both the red strokes and all neutral captions/logo.
      const noisySamMask = new Uint8Array(w * h);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const o = (y * w + x) * 4;
          const r = rgba[o]!, g = rgba[o + 1]!, b = rgba[o + 2]!;
          if ((r - Math.max(g, b) > 35 && r > 100) || y >= 920 || (x < 260 && y >= 390 && y <= 550 && Math.max(r, g, b) < 230)) {
            noisySamMask[y * w + x] = 255;
          }
        }
      }
      const { createHash } = await import('node:crypto');
      allTextUnionByPhoto.set(createHash('sha256').update(rgba).digest('hex'), noisySamMask);

      const taskId = `real-${item.id}`;
      const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId, intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove the red promotional text. Keep the mailbox exactly as it is.', assets: [{ id: 'source', name: item.id, role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove red text', status: 'open' }], step: 1 };
      expect((await call('turn', turnBody)).status).toBe(200);

      const res = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId,
        intentEpoch: 1,
        assets: [source],
        operation: { kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: { kind: 'text', text: item.promptText, exemplarBox: null } },
      });
      expect(res.status).toBe(200);
      const parsed = parseGeneralImageRegionResult(await res.json());
      expect(parsed!.regions).toHaveLength(1);
      const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');

      let redTotal = 0;
      let redCovered = 0;
      let neutralTextAndLogoMasked = 0;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          const i = y * w + x;
          const o = i * 4;
          const r = rgba[o]!, g = rgba[o + 1]!, b = rgba[o + 2]!;
          if (r - Math.max(g, b) > 35 && r > 100) {
            redTotal += 1;
            if (alpha[i]! >= 128) redCovered += 1;
          }
          const isNeutralInk = Math.max(r, g, b) < 230 && (r - Math.max(g, b)) < 15;
          const inBottomCaptionOrLogo = y >= 920;
          const inLeftGreyCaption = x < 260 && y >= 390 && y <= 550;
          if (isNeutralInk && (inBottomCaptionOrLogo || inLeftGreyCaption) && alpha[i]! >= 128) {
            neutralTextAndLogoMasked += 1;
          }
        }
      }
      expect(redTotal).toBeGreaterThan(10_000);
      expect(redCovered / redTotal).toBeGreaterThanOrEqual(0.98);
      expect(neutralTextAndLogoMasked).toBe(0);
      expect(parsed!.regions[0]!.alreadyGrown).toBe(true);

      // Attempting to double-dilate the already-grown deterministic overlay-text mask is refused with reason 'already-grown'.
      const dilateRes = await call('region', {
        version: GENERAL_IMAGE_PROTOCOL,
        taskId,
        intentEpoch: 1,
        assets: [source],
        operation: { kind: 'derive', operation: 'dilate', regionIds: [parsed!.regions[0]!.id], radiusPx: 8 },
      });
      expect(dilateRes.status).toBe(409);
      expect(await dilateRes.json()).toEqual({ code: 'region-unavailable', reason: 'already-grown' });
    }
  });

  it('grows geometric badge masks (T8 scenario) by the measured halo rule without biting into an adjacent dark locker plinth', async () => {
    const w = 160;
    const h = 160;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Dark wood/black locker plinth extending down to y=131 (just 3 px above the badge top-left corner at y=135!)
    fillRectRgba(rgba, w, 20, 10, 108, 122, [20, 20, 22, 255]);
    // Corner badge pill at x=122..156, y=135..149 with a 1-px outer border and a tagline at y=152..154.
    fillRectRgba(rgba, w, 121, 134, 36, 17, [45, 55, 70, 255]);
    fillRectRgba(rgba, w, 123, 136, 32, 13, [140, 165, 195, 255]);
    fillRectRgba(rgba, w, 126, 152, 26, 2, [40, 40, 40, 255]);

    const source = { id: 'source', name: 'WoodLocker', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    // Tight undilated SAM geometric mask (stops 1 px inside the border and misses the tagline, just like T8).
    const tightBadge = makeAlphaRect(w, h, 123, 136, 32, 13);

    const direct = growBadgeOverlayMask(tightBadge, rgba, w, h);
    expect(direct.radiusPx).toBeGreaterThanOrEqual(4);
    // Border (y=134) and tagline (y=153) are covered.
    expect(direct.alpha[134 * w + 140]).toBe(255);
    expect(direct.alpha[153 * w + 135]).toBe(255);
    // Adjacent dark locker plinth (y=131, x=125 — 5 px above tightBadge) stays strictly excluded!
    expect(direct.alpha[131 * w + 125]).toBe(0);
    expect(direct.alpha[128 * w + 100]).toBe(0);

    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps' as const, capabilities: ['interactive', 'text'] as const })),
      segment: vi.fn(async request => {
        if (request.mode === 'interactive') return samAnswer(request, [{ alpha: tightBadge, score: 0.92 }]);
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
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 't8-badge-geom', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Remove the old logo badge. Keep the locker exactly as it is.', assets: [{ id: 'source', name: 'WoodLocker', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Remove badge', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    const res = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 't8-badge-geom',
      intentEpoch: 1,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'geometric', foreground: [[0.85, 0.89]], background: [], box: [[0.74, 0.83], [0.99, 0.99]], label: 'old logo badge' },
      },
    });
    expect(res.status).toBe(200);
    const parsed = parseGeneralImageRegionResult(await res.json());
    expect(parsed!.regions).toHaveLength(1);
    const alpha = Buffer.from(parsed!.regions[0]!.alpha8Base64, 'base64');
    // Outer badge border and tagline are covered by the grown geometric badge mask.
    expect(alpha[134 * w + 140]).toBe(255);
    expect(alpha[153 * w + 135]).toBe(255);
    // Dark locker plinth 3 px above the badge stays untouched.
    expect(alpha[131 * w + 125]).toBe(0);
  });

  it.skipIf(!SMB_ROOT)('real T8 badge photo: growBadgeOverlayMask covers all badge ink and tagline with zero locker plinth pixels touched', () => {
    const dec = jpeg.decode(new Uint8Array(readFileSync(join(SMB_ROOT!, 'lockers/65-18-43361RO_f.jpg'))), { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 100 });
    const w = dec.width;
    const h = dec.height;
    const rgba = new Uint8Array(dec.data.buffer, dec.data.byteOffset, dec.data.byteLength);
    // Tight interior badge mask (stopping 1 px inside the pill border and excluding tagline, matching T8's undilated SAM output).
    const tight = makeAlphaRect(w, h, 252, 297, 64, 16);
    const grown = growBadgeOverlayMask(tight, rgba, w, h);
    expect(grown.radiusPx).toBe(5);
    let missedBadgeInk = 0;
    let lockerPlinthHit = 0;
    for (let y = 285; y < h; y += 1) {
      for (let x = 235; x < w; x += 1) {
        const i = y * w + x;
        const o = i * 4;
        const lum = 0.2126 * rgba[o]! + 0.7152 * rgba[o + 1]! + 0.0722 * rgba[o + 2]!;
        const inside = grown.alpha[i]! >= 128;
        if (x <= 258 && y <= 293 && lum < 235 && inside) lockerPlinthHit += 1;
        if (x >= 249 && y >= 295 && lum < 235 && !inside) missedBadgeInk += 1;
      }
    }
    expect(missedBadgeInk).toBe(0);
    expect(lockerPlinthHit).toBe(0);
  });

  it('refines recolour product masks on /v1/region (excludes white holes + guarded 4 px dilation) while leaving protect-detail masks untouched', async () => {
    const w = 160;
    const h = 120;
    const rgba = new Uint8Array(w * h * 4);
    fillRectRgba(rgba, w, 0, 0, w, h, [255, 255, 255, 255]);
    // Grey locker [30..120) x [20..100) with white perforation hole [85..95) x [40..50)
    fillRectRgba(rgba, w, 30, 20, 90, 80, [176, 174, 171, 255]);
    fillRectRgba(rgba, w, 85, 40, 10, 10, [255, 255, 255, 255]);
    const source = { id: 'source', name: 'Locker', role: 'source' as const, ...encodeGeneralImagePixels(w, h, rgba)! };
    // SAM returns a locker mask 4 px short on top & right that erroneously includes the white hole
    const rawLocker = makeAlphaRect(w, h, 30, 24, 86, 76);
    // And a handle protect mask (silver handle)
    const rawHandle = makeAlphaRect(w, h, 50, 50, 12, 16);

    const sam: Sam31WorkerRunner = {
      status: vi.fn(async () => ({ version: SAM31_VERSION, state: 'ready' as const, backend: 'mps' as const, modelId: SAM31_MODEL_ID, checkpointSha256: SAM31_CHECKPOINT_SHA256, capabilities: ['text', 'interactive'] as const, loaded: true })),
      segment: vi.fn(async request => {
        if (request.mode === 'text' && request.text === 'person') return samAnswer(request, []);
        if (request.mode === 'text' && request.text === 'silver handle') return samAnswer(request, [{ alpha: rawHandle, score: 0.92 }]);
        if (request.mode === 'interactive') return samAnswer(request, [{ alpha: rawLocker, score: 0.90 }]);
        return samAnswer(request, [{ alpha: rawLocker, score: 0.90 }]);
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
    const turnBody: GeneralImageModelRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 't11-recolor-mask', intentEpoch: 1, role: 'planner', routingPolicyId: policy.policyId, routing: { route: 'routine', reason: 'routine' }, maxModelCostMicros: 100_000, planAllowed: true, goal: 'Make this locker dark blue. Keep everything else the same.', assets: [{ id: 'source', name: 'Locker', role: 'source', width: w, height: h }], journal: [], previews: [], feedback: '', previousProgram: null, shareEvidence: false, remainingExperiments: 8, remainingInspections: 4, observations: [], userDirections: [], imageServicesAllowed: false, maxImageCostMicros: 0, requirements: [{ id: 'r1', text: 'Recolor locker dark blue', status: 'open' }], step: 1 };
    expect((await call('turn', turnBody)).status).toBe(200);

    // 1. Product mask ("locker") gets white hole excluded and 4 px guarded edge dilation
    const lockerRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 't11-recolor-mask',
      intentEpoch: 1,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: [[0.18, 0.15], [0.76, 0.85]], label: 'locker' },
      },
    });
    expect(lockerRes.status).toBe(200);
    const parsedLocker = parseGeneralImageRegionResult(await lockerRes.json());
    expect(parsedLocker!.regions).toHaveLength(1);
    const lockerAlpha = Buffer.from(parsedLocker!.regions[0]!.alpha8Base64, 'base64');
    // White hole inside locker is excluded
    expect(lockerAlpha[45 * w + 90]).toBe(0);
    // Missed 4 px steel edge is dilated in
    expect(lockerAlpha[20 * w + 60]).toBe(255);
    expect(lockerAlpha[60 * w + 119]).toBe(255);
    // Exterior white background stays 0
    expect(lockerAlpha[19 * w + 60]).toBe(0);
    expect(lockerAlpha[60 * w + 120]).toBe(0);

    // 2. Hardware protect mask ("silver handle") is NOT dilated into surrounding locker steel
    const handleRes = await call('region', {
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 't11-recolor-mask',
      intentEpoch: 1,
      assets: [source],
      operation: {
        kind: 'segment',
        sourceAssetId: 'source',
        modelId: SAM31_MODEL_ID,
        prompt: { kind: 'text', text: 'silver handle', exemplarBox: null },
      },
    });
    expect(handleRes.status).toBe(200);
    const parsedHandle = parseGeneralImageRegionResult(await handleRes.json());
    const handleAlpha = Buffer.from(parsedHandle!.regions[0]!.alpha8Base64, 'base64');
    expect(handleAlpha[55 * w + 55]).toBe(255);
    expect(handleAlpha[55 * w + 49]).toBe(0);
    expect(handleAlpha[55 * w + 62]).toBe(0);
  });
});
