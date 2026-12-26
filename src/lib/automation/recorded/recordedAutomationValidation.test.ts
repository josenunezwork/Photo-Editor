import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import {
  readRecordedAutomationInventory,
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  type RecordedAutomationStorageLike,
} from './recordedAutomationStorage';
import { syntheticRecordedAutomation } from './recordedCompileTestRecording';
import { generalizeKeptLayerProgramStepsV1 } from './recordedGeneralize';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import {
  canonicalRecordedAutomationJsonV1,
  importRecordedAutomationFileV1,
  normalizeRecordedSteerTextV1,
  parseStoredRecordedAutomationV1,
  RECORDED_AUTOMATION_JSON_BUDGET,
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
    const text = sampleRecordedAutomationJson();
    steps(text)[1]!.look = { strength: 0.5 };
    expect(refused(text)).toMatch(/belongs to a Look/);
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

describe('Finding 7: find query kind guard and duplicate role-layer literal.id normalization', () => {
  function roleLayerStep(id: string, literalId: string, options: Readonly<{ historyIndex?: number; producer?: string; where?: Json; over?: string }> = {}): Json {
    const isPatch = options.over !== undefined || literalId.startsWith('l-');
    const literalWhere = options.where ? { ...options.where } : { role: isPatch ? 'backdrop' : 'subject' };
    const bindingWhere = options.where ? { ...options.where } : { role: isPatch ? 'backdrop' : 'subject' };
    return {
      id,
      say: 'Layer ' + id,
      from: { historyIndex: options.historyIndex ?? 0, producer: options.producer ?? 'engine-layer-program' },
      kind: 'role-layer',
      literal: isPatch
        ? {
          id: literalId,
          kind: 'patch',
          intent: 'Clean ' + id,
          where: literalWhere,
          ...(options.over !== undefined ? { over: options.over } : {}),
          source: { fill: 'match-ring' },
          detail: 'none',
        }
        : {
          id: literalId,
          kind: 'adjust',
          intent: 'Adjust ' + id,
          where: literalWhere,
          node: { type: 'exposure', params: { exposure: 0.2 } },
        },
      binding: { kind: 'role', where: bindingWhere },
      status: 'decided',
    };
  }

  function minimalAutomation(stepList: Json[], constraints: Json[] = []): Json {
    return {
      schema: 'recorded-automation-v1',
      id: 'f7-automation',
      name: 'F7 check',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: null,
      constraints,
      steps: stepList,
    };
  }

  it('refuses a role binding where.kind that is not "find" in binding, candidates, and pin constraints', () => {
    for (const badKind of ['auto-people', null, 123, '', 'find-v2']) {
      const badBinding = minimalAutomation([
        {
          ...roleLayerStep('s1', 's1'),
          binding: { kind: 'role', where: { kind: badKind, noun: 'price tag', count: 'one' } },
        },
      ]);
      const imported = importRecordedAutomationFileV1(JSON.stringify(badBinding));
      expect(imported.status).toBe('refused');
      if (imported.status === 'refused') {
        expect(imported.errors.join(' ')).toMatch(/automation\.steps\[0\]\.binding\.where\.kind.*must be "find"/);
      }
      expect(refused(badBinding)).toMatch(/automation\.steps\[0\]\.binding\.where\.kind.*must be "find"/);
    }

    const badAutoPeople = minimalAutomation([
      {
        ...roleLayerStep('s1', 's1'),
        binding: { kind: 'role', where: { kind: 'auto-people' } },
      },
    ]);
    expect(refused(badAutoPeople)).toMatch(/automation\.steps\[0\]\.binding\.where\.kind.*must be "find"/);

    const badCandidate = minimalAutomation([
      {
        ...roleLayerStep('s1', 's1'),
        candidates: [{ kind: 'role', where: { kind: 'auto-people', noun: 'price tag', count: 'one' } }],
      },
    ]);
    expect(refused(badCandidate)).toMatch(/automation\.steps\[0\]\.candidates\[0\]\.where\.kind.*must be "find"/);

    const badPin = minimalAutomation(
      [roleLayerStep('s1', 's1')],
      [{ kind: 'pin', stepId: 's1', binding: { kind: 'role', where: { kind: 'auto-people', noun: 'price tag', count: 'one' } } }],
    );
    expect(refused(badPin)).toMatch(/automation\.constraints\[0\]\.binding\.where\.kind.*must be "find"/);
  });

  it('deterministically renames duplicate role-layer literal.id values so existing multi-keep files parse and compile cleanly', () => {
    const dupLiteralId = minimalAutomation([
      roleLayerStep('s1', 'adjust-tone', { historyIndex: 0, where: { role: 'subject' } }),
      roleLayerStep('s2', 'adjust-tone', { historyIndex: 1, where: { role: 'backdrop' } }),
    ]);

    const parsed = parseStoredRecordedAutomationV1(dupLiteralId);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.automation.steps.map((step) => step.kind === 'role-layer' ? step.literal.id : null))
      .toEqual(['adjust-tone', 'adjust-tone-2']);

    const compiled = compileRecordedForReplayV1(parsed.automation);
    expect(compiled.roleProgram).not.toBeNull();
    expect(compiled.unrepeatable).toEqual([]);
    expect(compiled.roleProgram?.pre.map((layer) => layer.id)).toEqual(['adjust-tone', 'adjust-tone-2']);

    // Open File also accepts and deterministically renames the duplicate layer id.
    const opened = importRecordedAutomationFileV1(JSON.stringify(dupLiteralId));
    expect(opened.status).toBe('imported');
    if (opened.status !== 'imported') return;
    expect(opened.automation.steps.map((step) => step.kind === 'role-layer' ? step.literal.id : null))
      .toEqual(['adjust-tone', 'adjust-tone-2']);
    expect(compileRecordedForReplayV1(opened.automation).roleProgram?.pre.map((layer) => layer.id))
      .toEqual(['adjust-tone', 'adjust-tone-2']);

    // Idempotent: re-parsing canonical JSON leaves ids and bytes unchanged.
    const firstBytes = canonicalRecordedAutomationJsonV1(parsed.automation);
    expect(firstBytes).not.toBeNull();
    const reparsed = parseStoredRecordedAutomationV1(JSON.parse(firstBytes!));
    expect(reparsed.ok).toBe(true);
    if (!reparsed.ok) return;
    expect(canonicalRecordedAutomationJsonV1(reparsed.automation)).toBe(firstBytes);
  });

  it('avoids colliding with later existing literal.ids and enforces the 80-character RoleLayer id limit', () => {
    const laterTaken = minimalAutomation([
      roleLayerStep('s1', 'adjust-tone', { historyIndex: 0 }),
      roleLayerStep('s2', 'adjust-tone', { historyIndex: 1 }),
      roleLayerStep('s3', 'adjust-tone-2', { historyIndex: 2 }),
    ]);
    const parsedLater = parseStoredRecordedAutomationV1(laterTaken);
    expect(parsedLater.ok).toBe(true);
    if (!parsedLater.ok) return;
    expect(parsedLater.automation.steps.map((step) => step.kind === 'role-layer' ? step.literal.id : null))
      .toEqual(['adjust-tone', 'adjust-tone-3', 'adjust-tone-2']);
    expect(compileRecordedForReplayV1(parsedLater.automation).roleProgram?.pre.map((layer) => layer.id))
      .toEqual(['adjust-tone', 'adjust-tone-3', 'adjust-tone-2']);

    const maxId = 'a'.repeat(80);
    const maxLenDup = minimalAutomation([
      roleLayerStep('s1', maxId, { historyIndex: 0 }),
      roleLayerStep('s2', maxId, { historyIndex: 1 }),
    ]);
    const parsedMax = parseStoredRecordedAutomationV1(maxLenDup);
    expect(parsedMax.ok).toBe(true);
    if (!parsedMax.ok) return;
    const ids = parsedMax.automation.steps.map((step) => step.kind === 'role-layer' ? step.literal.id : '');
    expect(ids[0]).toBe(maxId);
    expect(ids[1]).not.toBe(maxId);
    expect(ids[1]!.length).toBeLessThanOrEqual(80);
    expect(compileRecordedForReplayV1(parsedMax.automation).roleProgram?.pre.map((layer) => layer.id)).toEqual(ids);
  });

  it('rewrites sibling RolePatchLayer.over within the same kept engine program when its parent literal.id was renamed', () => {
    const twoPrograms = minimalAutomation([
      roleLayerStep('s1', 'l-bg', { historyIndex: 1 }),
      roleLayerStep('s2', 'l-fix', { historyIndex: 1, over: 'l-bg' }),
      roleLayerStep('s3', 'l-bg', { historyIndex: 2 }),
      roleLayerStep('s4', 'l-fix', { historyIndex: 2, over: 'l-bg' }),
      roleLayerStep('s5', 'l-other', { historyIndex: 3, over: 'l-bg' }),
    ]);
    const parsed = parseStoredRecordedAutomationV1(twoPrograms);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const summary = parsed.automation.steps.map((step) => step.kind === 'role-layer'
      ? { id: step.literal.id, over: step.literal.kind === 'patch' ? step.literal.over : undefined }
      : null);
    expect(summary).toEqual([
      { id: 'l-bg', over: undefined },
      { id: 'l-fix', over: 'l-bg' },
      { id: 'l-bg-2', over: undefined },
      { id: 'l-fix-2', over: 'l-bg-2' },
      { id: 'l-other', over: 'l-bg' },
    ]);
    const compiled = compileRecordedForReplayV1(parsed.automation);
    expect(compiled.roleProgram).not.toBeNull();
    expect(compiled.roleProgram?.pre.map((layer) => layer.id)).toEqual(['l-bg', 'l-fix', 'l-bg-2', 'l-fix-2', 'l-other']);
  });

  it('round-trips every existing recorded fixture and an old-shape stored multi-keep automation unchanged or compiled cleanly', () => {
    // 1. Existing repo fixtures parse and stay byte-identical.
    for (const fixture of [sampleRecordedAutomationJson(), syntheticRecordedAutomation('skip photos with people')]) {
      const raw = JSON.parse(JSON.stringify(fixture)) as RecordedAutomationV1;
      const bytes = canonicalRecordedAutomationJsonV1(raw);
      expect(bytes).not.toBeNull();
      const reparsed = parseStoredRecordedAutomationV1(JSON.parse(bytes!));
      expect(reparsed.ok).toBe(true);
      if (!reparsed.ok) return;
      expect(canonicalRecordedAutomationJsonV1(reparsed.automation)).toBe(bytes);
    }

    // 2. Two kept LayerPrograms generalized by generalizeKeptLayerProgramStepsV1 (as main writes them today).
    const scene: LayerProgramWireScene = {
      native: { width: 1000, height: 1000 },
      working: { width: 512, height: 512 },
      backdrop: 'plain',
      subject: { x: 80, y: 60, width: 340, height: 390 },
      tilt: null,
      corners: [],
      logoReference: false,
      upscale: false,
      parts: [
        { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 1562, top: 1172, right: 8203, bottom: 8789 }, reliable: true },
        { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
      ],
    };
    const program: LayerProgram = {
      programId: 'lp-kept',
      sourceSha256: 'a'.repeat(64),
      intent: [{ id: 'i-1', say: 'Clean the background.', layerId: 'l-bg' }],
      queries: [],
      pre: [{ id: 'l-bg', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: null,
      post: [],
      attempts: [],
      steerEpoch: 0,
    };
    let n = 0;
    const nextId = () => 's' + (++n).toString();
    const keep1 = generalizeKeptLayerProgramStepsV1({ program, scene, goal: 'Clean the background.' }, { historyIndex: 1, producer: 'engine-layer-program' }, nextId);
    const keep2 = generalizeKeptLayerProgramStepsV1({ program, scene, goal: 'Clean the background again.' }, { historyIndex: 2, producer: 'engine-layer-program' }, nextId);
    expect(keep1 && keep2).toBeTruthy();

    // Write the old-shape stored row directly into localStorage (exactly as main writes it today with duplicate l-bg).
    const oldSavedRow = {
      schema: 'recorded-automation-v1',
      id: 'old-multi-keep',
      name: 'Two kept engine edits',
      createdAt: '2026-12-12T00:00:00.000Z',
      steer: null,
      constraints: [],
      steps: [...keep1!, ...keep2!],
    };
    const values = new Map<string, string>([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([oldSavedRow])]]);
    const storage: RecordedAutomationStorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    };

    const inventory = readRecordedAutomationInventory(storage);
    expect(inventory.status).toBe('readable');
    if (inventory.status !== 'readable') return;
    expect(inventory.unreadableRows).toEqual([]);
    expect(inventory.automations).toHaveLength(1);
    const compiled = compileRecordedForReplayV1(inventory.automations[0]!);
    expect(compiled.roleProgram).not.toBeNull();
    expect(compiled.unrepeatable).toEqual([]);
    expect(compiled.roleProgram?.pre.map((layer) => layer.id)).toEqual(['l-bg', 'l-bg-2']);
  });

  it('keeps a near-200 KB stored automation with duplicate literal.ids readable instead of pushing it over budget', () => {
    function duplicateAutomationOfSize(targetBytes: number): Json {
      const build = (fill: number): Json => {
        const stepList: Json[] = [];
        for (let i = 0; i < 20; i += 1) {
          stepList.push(roleLayerStep('a' + i.toString(), 'adjust-tone', { historyIndex: i }));
        }
        for (let i = 0; i < 20; i += 1) {
          stepList.push({
            id: 't' + i.toString(),
            say: 'Add text',
            from: { historyIndex: 100 + i, producer: 'operator-add-text' },
            kind: 'document',
            literal: { type: 'add-text-layer', text: { content: 'x'.repeat(i === 0 ? fill : 1), align: 'center', fontSize: 48 } },
            binding: { kind: 'literal' },
            status: 'decided',
          });
        }
        return minimalAutomation(stepList);
      };
      let lo = 1;
      let hi = 200_000;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (JSON.stringify(build(mid)).length <= targetBytes) lo = mid;
        else hi = mid - 1;
      }
      return build(lo);
    }

    // 199,990 bytes: readable before dedupe, but renaming 19 duplicates adds 49 bytes past 200,000.
    const nearLimit = duplicateAutomationOfSize(199_990);
    const rawCanonical = canonicalStableJson(nearLimit, RECORDED_AUTOMATION_JSON_BUDGET);
    expect(rawCanonical.length).toBeLessThanOrEqual(RECORDED_AUTOMATION_JSON_BUDGET.maxUtf8Bytes);

    const parsed = parseStoredRecordedAutomationV1(nearLimit);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.automation.steps.slice(0, 20).map((step) => step.kind === 'role-layer' ? step.literal.id : null))
      .toEqual(Array.from({ length: 20 }, () => 'adjust-tone'));
    expect(canonicalRecordedAutomationJsonV1(parsed.automation)).toBe(rawCanonical);

    // Storage still lists the row as readable rather than dropping it into unreadableRows.
    const values = new Map<string, string>([[RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([nearLimit])]]);
    const storage: RecordedAutomationStorageLike = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
      removeItem: (key) => { values.delete(key); },
    };
    const inventory = readRecordedAutomationInventory(storage);
    expect(inventory.status).toBe('readable');
    if (inventory.status === 'readable') {
      expect(inventory.unreadableRows).toEqual([]);
      expect(inventory.automations).toHaveLength(1);
    }

    // Open File also keeps reading the near-budget file instead of refusing it.
    expect(importRecordedAutomationFileV1(JSON.stringify(nearLimit)).status).toBe('imported');

    // When room exists for the suffixes, deduplication still runs and compiles cleanly.
    const fitsAfterDedupe = duplicateAutomationOfSize(199_900);
    const parsedFits = parseStoredRecordedAutomationV1(fitsAfterDedupe);
    expect(parsedFits.ok).toBe(true);
    if (parsedFits.ok) {
      expect(parsedFits.automation.steps[1]?.kind === 'role-layer' ? parsedFits.automation.steps[1].literal.id : null)
        .toBe('adjust-tone-2');
      expect(compileRecordedForReplayV1(parsedFits.automation).roleProgram).not.toBeNull();
    }

    // An automation already over 200 KB without renaming is still refused.
    const alreadyOver = duplicateAutomationOfSize(200_010);
    expect(refused(alreadyOver)).toMatch(/larger than 200 KB/);
  });
});
