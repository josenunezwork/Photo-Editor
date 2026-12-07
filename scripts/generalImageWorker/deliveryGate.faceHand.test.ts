import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA as version, GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS, type GeneralImageDeliveryGateEvaluateResult } from '@/lib/automation/generalImage/deliveryGateTypes';
import { SAM31_VERSION, SAM31_MODEL_ID, SAM31_CHECKPOINT_SHA256, type Sam31Response, type Sam31Mask, type Sam31TextRequest } from '@/lib/segmentation/sam31Protocol';
import { GeneralImageDeliveryGateCache } from './deliveryGate';

const width = 64, height = 64, signal = new AbortController().signal;
const rect = (x: number, y: number, w: number, h = w) => {
  const out = new Uint8Array(width * height);
  for (let row = y; row < y + h; row++) out.fill(255, row * width + x, row * width + x + w);
  return out;
};
const sam = (bytes: Uint8Array, score = 0.94): Sam31Mask => ({ alpha8Base64: Buffer.from(bytes).toString('base64'), score, scoreKind: 'detector-confidence' });
const frame = (support: Uint8Array | null = null) => {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) bytes.set([...(support && support[i] ? [20, 180, 40] : [200, 40, 30]), 255], i * 4);
  return encodeGeneralImagePixels(width, height, bytes)!;
};
const response = (input: Sam31TextRequest, masks: readonly Sam31Mask[]): Sam31Response => ({
  version: SAM31_VERSION, requestId: input.requestId, sourceSha256: input.source.sha256, width, height, modelId: SAM31_MODEL_ID,
  checkpointSha256: SAM31_CHECKPOINT_SHA256, backend: 'mps', mode: input.mode, masks, detectedCount: masks.length, hasMore: false, elapsedMs: { encode: 1, decode: 1 },
});
/** SAM answers keyed by the prompt text; a 'face'/'hand' key answers both the bare and the "human ..." prompt. */
async function run(answers: Record<string, readonly Sam31Mask[]>, edit: Uint8Array) {
  const segmentTextBatch = vi.fn(async (inputs: readonly Sam31TextRequest[]) => inputs.map(input =>
    response(input, answers[input.text.replace(/^human /, '')] ?? [])));
  const cache = new GeneralImageDeliveryGateCache({ segmenter: { segment: vi.fn(), segmentTextBatch } });
  const prepared = await cache.prepare({ version, taskId: 'task', source: frame(), productPrompts: ['cable'], layerProgram: true }, signal);
  const result = cache.evaluate({
    version, taskId: 'task', sourceSha256: prepared.sourceSha256, promptsSha256: prepared.promptsSha256,
    candidate: frame(edit), targetAlpha8Base64: Buffer.from(edit).toString('base64'),
  }) as GeneralImageDeliveryGateEvaluateResult;
  return { prepared, result };
}
const dial = rect(44, 44, 12);
const persons = (prepared: { instances: readonly { kind: string }[] }) => prepared.instances.filter(instance => instance.kind === 'person');

describe('delivery gate face and hand anchoring', () => {
  it('asks for a human face and a human hand, not a bare face or hand', () => {
    expect([...GENERAL_IMAGE_LAYER_PROGRAM_PROTECTED_PROMPTS]).toEqual(['person', 'human face', 'human hand']);
  });
  it('does not hold a watch dial that SAM calls a face when no person is found (negative control)', async () => {
    const { prepared, result } = await run({ face: [sam(dial)] }, dial);
    expect(persons(prepared)).toEqual([]);
    expect(result).toMatchObject({ pass: true, failures: [] });
  });
  it('does not hold a clock hand or badge that SAM calls a hand or face when no person is found (negative control)', async () => {
    const clockHand = rect(40, 10, 4, 14);
    const { prepared, result } = await run({ hand: [sam(clockHand)], face: [sam(rect(10, 44, 10))] }, clockHand);
    expect(persons(prepared)).toEqual([]);
    expect(result).toMatchObject({ pass: true });
  });
  it('drops a face-like dial away from a detected person but keeps the person', async () => {
    const { prepared } = await run({ person: [sam(rect(4, 4, 24, 40))], face: [sam(dial)] }, dial);
    expect(persons(prepared)).toHaveLength(1);
  });
  it('still protects a face on a detected person (positive control)', async () => {
    const face = rect(10, 8, 10);
    const { prepared, result } = await run({ person: [sam(rect(4, 4, 24, 40))], face: [sam(face)] }, face);
    expect(persons(prepared)).toHaveLength(2);
    expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
  });
  it('still protects a hand on a detected person (positive control)', async () => {
    const hand = rect(8, 30, 8);
    const { prepared, result } = await run({ person: [sam(rect(4, 4, 24, 40))], hand: [sam(hand)] }, hand);
    expect(persons(prepared)).toHaveLength(2);
    expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
  });
  it('still protects a large close-up face when SAM finds no person (portrait fallback)', async () => {
    const face = rect(12, 8, 40, 48);
    const { result } = await run({ face: [sam(face)] }, face);
    expect(result).toMatchObject({ pass: false, failures: ['person-identity'] });
  });
});
