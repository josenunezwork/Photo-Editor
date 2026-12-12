import { describe, expect, it } from 'vitest';
import { sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import {
  canonicalRecordedAutomationJsonV1,
  importRecordedAutomationFileV1,
  normalizeRecordedSteerTextV1,
  parseStoredRecordedAutomationV1,
  recordedAutomationFileTextV1,
  RECORDED_MINTED_STEP_REFUSAL_CODE,
} from './recordedAutomationValidation';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';

type Json = Record<string, unknown>;

function steps(value: Json): Json[] {
  return value.steps as Json[];
}

function refused(value: unknown): string {
  const result = parseStoredRecordedAutomationV1(value);
  expect(result.ok).toBe(false);
  return result.ok ? '' : result.errors.join(' ');
}

describe('parseStoredRecordedAutomationV1', () => {
  it('reads a valid automation covering every step kind', () => {
    const result = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.automation.steps.map((step) => step.kind)).toEqual(['role-layer', 'document', 'document', 'reframe']);
    expect(result.automation.compiled?.documentSteps).toHaveLength(1);
  });

  it('round-trips to byte-stable canonical JSON', () => {
    const first = canonicalRecordedAutomationJsonV1(sampleRecordedAutomationJson() as unknown as RecordedAutomationV1);
    expect(first).not.toBeNull();
    const reparsed = parseStoredRecordedAutomationV1(JSON.parse(first!));
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    const second = canonicalRecordedAutomationJsonV1(reparsed.automation);
    expect(second).toBe(first);
    // Key order of the input does not change the bytes.
    const shuffled = Object.fromEntries(Object.entries(sampleRecordedAutomationJson()).reverse());
    const textStep = (shuffled.steps as Json[])[1]!;
    textStep.literal = Object.fromEntries(Object.entries(textStep.literal as Json).reverse());
    expect(canonicalRecordedAutomationJsonV1(shuffled as unknown as RecordedAutomationV1)).toBe(first);
  });

  it('refuses more than 40 steps', () => {
    const value = sampleRecordedAutomationJson();
    const template = steps(value)[0]!;
    value.steps = Array.from({ length: 41 }, (_, index) => ({ ...(JSON.parse(JSON.stringify(template)) as Json), id: 'step-' + index.toString() }));
    value.constraints = [];
    delete value.compiled;
    expect(refused(value)).toMatch(/more than 40/);
    value.steps = (value.steps as Json[]).slice(0, 40);
    expect(parseStoredRecordedAutomationV1(value).ok).toBe(true);
  });

  it('refuses more than 16 constraints', () => {
    const value = sampleRecordedAutomationJson();
    value.constraints = Array.from({ length: 17 }, () => ({ kind: 'tone', toneSync: 'set-median' }));
    expect(refused(value)).toMatch(/more than 16/);
  });

  it('refuses steering text over 500 characters and control characters', () => {
    const value = sampleRecordedAutomationJson();
    value.steer = { text: 'a'.repeat(501), history: [] };
    expect(refused(value)).toMatch(/longer than 500/);
    value.steer = { text: 'a'.repeat(500), history: [] };
    expect(parseStoredRecordedAutomationV1(value).ok).toBe(true);
    value.steer = { text: 'skip\u0007 people', history: [] };
    expect(refused(value)).toMatch(/control characters/);
    value.steer = { text: 'ok', history: ['1', '2', '3', '4', '5', '6'] };
    expect(refused(value)).toMatch(/more than 5/);
    expect(normalizeRecordedSteerTextV1('skip\u0007 photos\nwith people\u009b')).toBe('skip photos with people');
  });

  it('refuses an automation over 200 KB of canonical JSON', () => {
    const value = sampleRecordedAutomationJson();
    value.constraints = Array.from({ length: 16 }, () => ({ kind: 'unmapped', text: 'x'.repeat(500) }));
    expect(parseStoredRecordedAutomationV1(value).ok).toBe(true);
    const big = sampleRecordedAutomationJson();
    const literal = (steps(big)[1]!.literal as Json);
    // A long text step in each of 40 steps pushes the canonical JSON past 200 KB.
    const textStep = steps(big)[1]!;
    const bigSteps = (content: string): Json[] => Array.from({ length: 40 }, (_, index) => ({
      ...(JSON.parse(JSON.stringify(textStep)) as Json),
      id: 'text-' + index.toString(),
      literal: { ...literal, text: { content } },
    }));
    big.constraints = [];
    delete big.compiled;
    // Just under the budget reads; just over is refused for its size alone.
    big.steps = bigSteps('y'.repeat(4_500));
    expect(parseStoredRecordedAutomationV1(big).ok).toBe(true);
    big.steps = bigSteps('y'.repeat(6_000));
    expect(refused(big)).toMatch(/larger than 200 KB/);
  });

  it('refuses fractions outside [-0.5, 1.5] and empty boxes', () => {
    const value = sampleRecordedAutomationJson();
    steps(value)[0]!.candidates = [{ kind: 'relative-box', of: 'canvas', x0: 0.1, y0: 0.1, x1: 1.6, y1: 0.9 }];
    expect(refused(value)).toMatch(/x1/);
    steps(value)[0]!.candidates = [{ kind: 'relative-box', of: 'canvas', x0: -0.5, y0: -0.5, x1: 1.5, y1: 1.5 }];
    expect(parseStoredRecordedAutomationV1(value).ok).toBe(true);
    steps(value)[0]!.candidates = [{ kind: 'relative-box', of: 'canvas', x0: 0.5, y0: 0.1, x1: 0.5, y1: 0.9 }];
    expect(refused(value)).toMatch(/positive width/);
    steps(value)[1]!.binding = { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.6, size: 0.5 };
    steps(value)[0]!.candidates = undefined;
    delete steps(value)[0]!.candidates;
    expect(refused(value)).toMatch(/offsetY/);
  });

  it('refuses an unknown binding kind, a binding the step kind cannot use, and unknown fields', () => {
    const value = sampleRecordedAutomationJson();
    steps(value)[0]!.binding = { kind: 'pixels', x: 10, y: 20 };
    expect(refused(value)).toMatch(/kind/);
    const frameOnLayer = sampleRecordedAutomationJson();
    steps(frameOnLayer)[0]!.binding = JSON.parse(JSON.stringify(steps(frameOnLayer)[3]!.binding)) as Json;
    expect(refused(frameOnLayer)).toMatch(/cannot place a role-layer step/);
    const extra = sampleRecordedAutomationJson();
    steps(extra)[0]!.binding = { kind: 'literal', script: 'alert(1)' };
    expect(refused(extra)).toMatch(/unknown field "script"/);
    const author = sampleRecordedAutomationJson();
    author.author = 'Someone';
    expect(refused(author)).toMatch(/unknown field "author"/);
    const path = sampleRecordedAutomationJson();
    (steps(path)[0]!.from as Json).path = '/somewhere/photo.jpg';
    expect(refused(path)).toMatch(/unknown field "path"/);
  });

  it('refuses nouns outside the noun pattern and unknown parts of a photo', () => {
    const value = sampleRecordedAutomationJson();
    steps(value)[0]!.binding = { kind: 'role', where: { kind: 'find', noun: 'Shoe; rm -rf', count: 'one' } };
    expect(refused(value)).toMatch(/noun/);
    steps(value)[0]!.binding = { kind: 'role', where: { kind: 'find', noun: 'a big red shoe', count: 'one' } };
    expect(refused(value)).toMatch(/three words/);
    steps(value)[0]!.binding = { kind: 'role', where: { role: 'spaceship' } };
    expect(refused(value)).toMatch(/not a valid area/);
    steps(value)[0]!.binding = { kind: 'role', where: { not: { role: 'subject' } } };
    expect(parseStoredRecordedAutomationV1(value).ok).toBe(true);
  });

  it('refuses out-of-range constraint numbers and pins to missing steps', () => {
    const value = sampleRecordedAutomationJson();
    value.constraints = [{ kind: 'frame', width: 2000, height: 2000, margin: 0.6 }];
    expect(refused(value)).toMatch(/margin/);
    value.constraints = [{ kind: 'policy', maxEnlargement: 9 }];
    expect(refused(value)).toMatch(/maxEnlargement/);
    value.constraints = [{ kind: 'pin', stepId: 'brighten', color: { kind: 'explicit', rgb: [255, 255, 256] } }];
    expect(refused(value)).toMatch(/rgb/);
    value.constraints = [{ kind: 'pin', stepId: 'nope', binding: { kind: 'literal' } }];
    expect(refused(value)).toMatch(/not in this automation/);
    value.constraints = [{ kind: 'policy' }];
    expect(refused(value)).toMatch(/at least one rule/);
  });

  it('refuses a stored minted step whose producer the local mint never pairs with that step type', () => {
    const value = sampleRecordedAutomationJson();
    (steps(value)[2]!.from as Json).producer = 'operator-add-text';
    expect(refused(value)).toContain(RECORDED_MINTED_STEP_REFUSAL_CODE);
  });

  it('refuses a model answer choice out of range', () => {
    const value = sampleRecordedAutomationJson();
    (value.compiled as Json).answer = { answers: [{ stepId: 'brighten', choice: 8 }] };
    expect(refused(value)).toMatch(/choice/);
  });
});

describe('importRecordedAutomationFileV1 (Open File)', () => {
  it('refuses a forged minted step in an imported file', () => {
    const forged = sampleRecordedAutomationJson();
    delete forged.compiled;
    const result = importRecordedAutomationFileV1(JSON.stringify(forged));
    expect(result.status).toBe('refused');
    if (result.status !== 'refused') return;
    expect(result.errors.join(' ')).toContain(RECORDED_MINTED_STEP_REFUSAL_CODE);
  });

  it('refuses a forged minted step hidden in the compiled document steps', () => {
    const forged = sampleRecordedAutomationJson();
    steps(forged).splice(2, 1);
    (forged.compiled as Json).documentSteps = [{ stepId: 'text', step: { type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 3 } }, binding: { kind: 'literal' } }];
    const result = importRecordedAutomationFileV1(JSON.stringify(forged));
    expect(result.status).toBe('refused');
  });

  it('refuses a captured look snapshot in an imported file', () => {
    const forged = sampleRecordedAutomationJson();
    steps(forged)[2] = { ...steps(forged)[2]!, from: { historyIndex: 4, producer: 'agent-portable-look' }, literal: { type: 'apply-look-preset', presetId: 'x', snapshot: {}, snapshotDigest: 'b'.repeat(64) } };
    delete forged.compiled;
    expect(importRecordedAutomationFileV1(JSON.stringify(forged)).status).toBe('refused');
  });

  it('opens a file without reserved steps, drops the compiled result and asks for a trial before Save', () => {
    const clean = sampleRecordedAutomationJson();
    steps(clean).splice(2, 1);
    (clean.compiled as Json).documentSteps = [];
    const result = importRecordedAutomationFileV1(JSON.stringify(clean));
    expect(result.status).toBe('imported');
    if (result.status !== 'imported') return;
    expect(result.requiresTrialBeforeSave).toBe(true);
    expect(result.automation.compiled).toBeUndefined();
    expect(result.automation.steps.map((step) => step.id)).toEqual(['brighten', 'text', 'square']);
  });

  it('refuses duplicate JSON keys and broken JSON', () => {
    expect(importRecordedAutomationFileV1('{"schema":"recorded-automation-v1","schema":"x"}').status).toBe('refused');
    expect(importRecordedAutomationFileV1('{').status).toBe('refused');
  });

  it('Save to File writes only schema fields and opens again to the same bytes', () => {
    const clean = sampleRecordedAutomationJson();
    steps(clean).splice(2, 1);
    delete clean.compiled;
    const file = recordedAutomationFileTextV1(clean as unknown as RecordedAutomationV1);
    expect(file).not.toBeNull();
    expect(Object.keys(JSON.parse(file!)).sort()).toEqual(['constraints', 'createdAt', 'id', 'name', 'schema', 'steer', 'steps']);
    const opened = importRecordedAutomationFileV1(file!);
    expect(opened.status).toBe('imported');
    if (opened.status !== 'imported') return;
    // Opening mints a fresh local id (a file's id never replaces a stored automation); everything else is the same bytes.
    expect(opened.automation.id).not.toBe(clean.id);
    expect(recordedAutomationFileTextV1({ ...opened.automation, id: clean.id as string })).toBe(file);
  });
});
