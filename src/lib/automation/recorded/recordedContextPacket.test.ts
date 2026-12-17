import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { RecordedStepV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import {
  SECRET_FONT,
  SECRET_LAYER_NAME,
  syntheticRecordedAutomation,
  syntheticRecordingContexts,
  syntheticRecordingSteps,
} from './recordedCompileTestRecording';
import {
  packRecordedCompileRequestV1,
  recordedCanonicalTextV1,
  recordedCompilePromptV1,
  RECORDED_COMPILE_PACKET_LIMITS,
  RECORDED_COMPILE_PREFIX_V1,
  RECORDED_COMPILE_PREFIX_VERSION_V1,
  type RecordedCompilePacketV1,
} from './recordedContextPacket';

/** Any change to the prefix text must come with a new RECORDED_COMPILE_PREFIX_VERSION_V1 and a new pin here. */
const PREFIX_SHA256 = '646a81c46d3d6661af348df8122542ccaaddb32359598f6fe51e85cc04dafb00';

async function pack(steps = syntheticRecordingSteps(), options: Parameters<typeof packRecordedCompileRequestV1>[2] = {}): Promise<RecordedCompilePacketV1> {
  const result = await packRecordedCompileRequestV1(steps, syntheticRecordingContexts(), options);
  if (!result.ok) throw new Error('pack refused: ' + result.reason);
  return result.packet;
}

describe('the compile packet (decision 6)', () => {
  it('the static prefix fits its budget and its digest is pinned to the prefix version', () => {
    const digest = createHash('sha256').update(RECORDED_COMPILE_PREFIX_V1).digest('hex');
    console.info(`[rec-compile] prefix chars=${RECORDED_COMPILE_PREFIX_V1.length} sha256=${digest}`);
    expect(RECORDED_COMPILE_PREFIX_V1.length).toBeLessThanOrEqual(RECORDED_COMPILE_PACKET_LIMITS.maxPrefixChars);
    expect(RECORDED_COMPILE_PREFIX_VERSION_V1).toBe('recorded-compile-prefix-v1');
    expect(digest).toBe(PREFIX_SHA256);
  });

  it('an 8-step synthetic recording packs to at most 2,600 body characters', async () => {
    const packet = await pack();
    console.info(`[rec-compile] 8-step body chars=${packet.body.length} prompt chars=${recordedCompilePromptV1(packet).length}`);
    expect(packet.body.length).toBeLessThanOrEqual(2_600);
    expect(packet.steps.map((ref) => ref.packetId)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
  });

  it('keys are sorted and numbers rounded to 3 decimals', async () => {
    expect(recordedCanonicalTextV1({ b: 1.23456, a: [0.0004, -0.0001], c: undefined })).toBe('{"a":[0,0],"b":1.235}');
    const packet = await pack();
    expect(packet.body).toContain('"y1":0.333');
    expect(packet.body).not.toContain('0.333333');
  });

  it('layer names, fonts, local step ids and intents never reach the packet', async () => {
    const packet = await pack(syntheticRecordingSteps(true));
    const prompt = recordedCompilePromptV1(packet);
    for (const secret of [SECRET_LAYER_NAME, SECRET_FONT, 'layerName', 'fontFamily', 'backdrop-curve', 'cap-hue', 'sale-text', 'Shift hue', '"intent"']) {
      expect(prompt).not.toContain(secret);
    }
    expect(prompt).toContain('"h":"L4"');
  });

  it('only undecided steps carry candidates; a cannot-repeat step carries no values', async () => {
    const body = JSON.parse((await pack()).body) as { steps: { id: string; cand?: unknown[]; bind?: unknown; lit?: unknown }[] };
    const withCandidates = body.steps.filter((step) => step.cand !== undefined).map((step) => step.id);
    expect(withCandidates).toEqual(['s2', 's3', 's7']);
    expect(body.steps.find((step) => step.id === 's1')!.bind).toEqual({ kind: 'role', where: { role: 'subject' } });
    const paint = body.steps.find((step) => step.id === 's6')!;
    expect(paint.lit).toBeUndefined();
    expect(paint.bind).toBeUndefined();
  });

  it('identical inputs give identical bytes and cache key; steer and image change the key', async () => {
    const a = await pack();
    const b = await pack();
    expect(b.body).toBe(a.body);
    expect(b.cacheKey).toBe(a.cacheKey);
    expect(a.cacheKey).toMatch(/^[0-9a-f]{64}$/u);
    const steered = await pack(undefined, { steer: 'skip photos with people' });
    expect(steered.body).toBe(a.body);
    expect(steered.cacheKey).not.toBe(a.cacheKey);
    const imaged = await pack(undefined, { image: { digest: 'd'.repeat(64), bytesDigest: 'b'.repeat(64), legend: 'markers: 1=s1 selection' } });
    expect(imaged.cacheKey).not.toBe(a.cacheKey);
    expect(imaged.imageDigest).toBe('d'.repeat(64));
  });

  it('steering text sits in its own section with mapped constraints and numbered choices for unmapped phrases', async () => {
    const packet = await pack(undefined, { steer: 'Skip photos with people. Frame it nicely' });
    const steer = JSON.parse(packet.steer) as { text: string; mapped: unknown[]; unmapped: { i: number; text: string; choices: { n: number; template: string; values: Record<string, string> }[] }[] };
    console.info(`[rec-compile] steer section chars=${packet.steer.length}`);
    expect(steer.text).toBe('Skip photos with people. Frame it nicely');
    expect(steer.mapped).toEqual([{ kind: 'hold-if', role: 'person', present: true }]);
    expect(steer.unmapped).toEqual([{ i: 0, text: 'Frame it nicely', choices: [{ n: 0, template: 'frame', values: { height: 'int 16..16384', margin: '0..0.45', width: 'int 16..16384' } }] }]);
    expect(packet.unmapped).toEqual([{ text: 'Frame it nicely', templates: ['frame'] }]);
    expect(packet.body).not.toContain('Skip photos');
    expect(recordedCompilePromptV1(packet)).toContain('GUIDANCE:');
  });

  it('a cleared steering text leaves no steering section', async () => {
    for (const steer of [null, '', '   ']) {
      const packet = await pack(undefined, { steer });
      expect(packet.steer).toBe('');
      expect(recordedCompilePromptV1(packet)).not.toContain('GUIDANCE:');
    }
  });

  it('a body over 6,000 characters is refused as too-large, never truncated', async () => {
    const many: RecordedStepV1[] = Array.from({ length: 40 }, (_, index) => ({
      ...syntheticRecordingSteps()[1]!,
      id: `step-${index}`,
      from: { historyIndex: 2, producer: 'operator-add-adjustment' },
    }) as RecordedStepV1);
    const result = await packRecordedCompileRequestV1(many, syntheticRecordingContexts());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('too-large');
      expect(result.chars).toBeGreaterThan(RECORDED_COMPILE_PACKET_LIMITS.maxBodyChars);
    }
  });
});

describe('review round 1: what the packet must not carry', () => {
  it('D: typed text of a text step stays out of the packet', async () => {
    const steps = syntheticRecordingSteps().map((step) => (step.id === 'mark' ? { ...step, say: 'Add text "Acme Outlet 555 0100"' } : step)) as RecordedStepV1[];
    const prompt = recordedCompilePromptV1(await pack(steps));
    expect(prompt).not.toContain('Acme Outlet');
    expect(prompt).not.toContain('555 0100');
  });

  it('E: an object key inside a recorded literal cannot carry a name into the packet', async () => {
    const steps = syntheticRecordingSteps().map((step) => (step.id === 'backdrop-curve'
      ? { ...step, literal: { ...(step.literal as object), node: { type: 'levels', params: { 'Acme Winter Promo': 1, gamma: 1.1 } } } }
      : step)) as RecordedStepV1[];
    expect(parseStoredRecordedAutomationV1({ ...syntheticRecordedAutomation(), steps }).ok).toBe(true);
    const prompt = recordedCompilePromptV1(await pack(steps));
    expect(prompt).not.toContain('Acme Winter Promo');
    expect(prompt).toContain('gamma');
  });
});

describe('review round 2: quote marks inside typed text', () => {
  it.each([
    ['nested quotes', 'Add text "Call "Acme Outlet" now"'],
    ['inch mark', 'Add text "24" Acme Outlet"'],
    ['lone quote', 'Add text 24" Acme Outlet'],
  ])('%s: typed text stays out of the packet', async (_name, say) => {
    const steps = syntheticRecordingSteps().map((step) => (step.id === 'mark' ? { ...step, say } : step)) as RecordedStepV1[];
    const prompt = recordedCompilePromptV1(await pack(steps));
    expect(prompt).not.toContain('Acme');
    expect(prompt).not.toContain('Outlet');
  });
});
