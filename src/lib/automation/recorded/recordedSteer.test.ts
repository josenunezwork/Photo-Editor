import { describe, expect, it } from 'vitest';

import type { PartAtlas, PartAtlasPartMeta } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import { applyConstraintsV1, bindRecordedToPhotoV1, compileRecordedV1 } from './recordedCompile';
import { parseRecordedSteerV1, splitRecordedSteerPhrasesV1 } from './recordedSteer';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1 } from './recordedStepContext';

type Rect = readonly [number, number, number, number];

function rectMask(size: number, rects: readonly Rect[]): Uint8Array {
  const mask = new Uint8Array(size * size);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) mask.fill(255, y * size + x0, y * size + x1);
  return mask;
}

function syntheticAtlas(size: number, parts: Readonly<Record<string, readonly Rect[]>>, kinds: Readonly<Record<string, string>> = {}, unreliable: readonly string[] = []): PartAtlas {
  const masks = new Map(Object.entries(parts).map(([id, rects]) => [id, rectMask(size, rects)] as const));
  const ids = [...masks.keys()];
  return {
    workingSize: { width: size, height: size },
    nativeSize: { width: size, height: size },
    getMask: (ref) => ('part' in ref ? masks.get(ref.part) ?? null : null),
    isReliable: (ref) => 'part' in ref && !unreliable.includes(ref.part),
    listPicks: () => ids.map((_, index) => index + 1),
    listParts: () => ids,
    getPartMeta: (ref) => ('part' in ref && kinds[ref.part]
      ? { id: ref.part, kind: kinds[ref.part]!, label: ref.part, box: { left: 0, top: 0, right: 1, bottom: 1 }, coverage: 0, dominantRgb: [0, 0, 0], reliable: true } satisfies PartAtlasPartMeta
      : null),
  };
}

function syntheticSelection(size: number, rects: readonly Rect[], invert = false) {
  const data = new Float32Array(size * size);
  const mask = rectMask(size, rects);
  for (let i = 0; i < data.length; i++) data[i] = (mask[i]! > 0) !== invert ? 1 : 0;
  return { width: size, height: size, data };
}

function syntheticDocument(size: number): RecordedContextDocumentV1 {
  return { width: size, height: size, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
}


const SHA = 'c'.repeat(64);

function photo(size: number, parts: Readonly<Record<string, readonly Rect[]>>, kinds: Readonly<Record<string, string>> = {}) {
  const atlas: PartAtlas = syntheticAtlas(size, parts, kinds);
  return { sourceSha256: SHA, atlas, context: buildRecordedStepContextV1(syntheticDocument(size), null, atlas) };
}

const brighten: RecordedStepV1 = {
  id: 'b', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'exposure', params: { exposure: 0.3 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};
const fillBackground: RecordedStepV1 = {
  id: 'bg', say: 'Fill the background', from: { historyIndex: 0, producer: 'engine-layer-program' }, kind: 'role-layer',
  literal: { id: 'bg', kind: 'patch', intent: 'Fill', where: { role: 'backdrop' }, source: { fill: 'match-ring' }, detail: 'none' },
  binding: { kind: 'role', where: { role: 'backdrop' } }, status: 'decided',
};
const text: RecordedStepV1 = {
  id: 't', say: 'Add text "SALE"', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 10 } },
  binding: { kind: 'anchor', of: 'canvas', anchor: 'top-left', offsetX: 0.05, offsetY: 0.05, size: 0.2 }, status: 'decided',
};
const STEPS = [fillBackground, brighten, text];

function automation(constraints: readonly RecordedConstraintV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'a', name: 'Steered', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps: STEPS };
}

function steer(phrase: string) {
  const parsed = parseRecordedSteerV1(phrase, STEPS);
  // Every constraint the parser emits is one rec-model's validator accepts.
  expect(parseStoredRecordedAutomationV1(automation(parsed.constraints)).ok).toBe(true);
  const plan = applyConstraintsV1(compileRecordedV1(automation([])), parsed.constraints);
  return { parsed, plan };
}

const ONE_PRODUCT = { subject: [[32, 32, 96, 96]] as Rect[], backdrop: [[0, 0, 128, 16]] as Rect[] };

describe('decision 14 steering table (one test per row)', () => {
  it('"skip photos with people" → hold-if person → a photo with a person is held', () => {
    const { parsed, plan } = steer('Skip photos with people');
    expect(parsed.constraints).toEqual([{ kind: 'hold-if', role: 'person', present: true }]);
    const withPerson = bindRecordedToPhotoV1(plan, photo(128, { ...ONE_PRODUCT, person: [[100, 20, 120, 120]] }));
    expect(withPerson.preconditions).toContainEqual({ stepId: '*', ok: false, reason: 'has-person' });
    expect(withPerson.held).toBe(true);
    expect(bindRecordedToPhotoV1(plan, photo(128, ONE_PRODUCT)).held).toBe(false);
  });

  it('"only photos with one product" → hold-if more than one subject → a two-product photo is held', () => {
    const { parsed, plan } = steer('only photos with one product');
    expect(parsed.constraints).toEqual([{ kind: 'hold-if', role: 'subject', count: 'more-than-one' }]);
    const two = photo(128, { subject: [[0, 32, 40, 96]], 'product:2': [[80, 32, 120, 96]], backdrop: [[0, 0, 128, 16]] }, { subject: 'product', 'product:2': 'product' });
    expect(bindRecordedToPhotoV1(plan, two).preconditions).toContainEqual({ stepId: '*', ok: false, reason: 'more-than-one-product' });
  });

  it('"always keep the logo at the bottom right" → keep logos + pin the placed step to the bottom right', () => {
    const { parsed, plan } = steer('always keep the logo at the bottom right');
    expect(parsed.constraints).toEqual([
      { kind: 'policy', logos: 'keep' },
      { kind: 'pin', stepId: 't', binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom-right', offsetX: -0.04, offsetY: -0.14, size: 0.2 } },
    ]);
    expect(plan.roleProgram?.policies.logos).toBe('keep');
    const bound = bindRecordedToPhotoV1(plan, photo(100, { subject: [[30, 30, 70, 70]], backdrop: [[0, 0, 100, 10]] }));
    // Right edge at 96 px (4% in), box 20 px wide → x = 76; top at 100 - 14 = 86.
    expect(bound.recipe?.steps).toEqual([{ type: 'add-text-layer', text: { content: 'SALE', fontSize: 10, position: { x: 76, y: 86 } } }]);
  });

  it('"square, 2000 px, 8% margin" → frame constraint → the program frames at 2000 × 2000 with 8%', () => {
    const { parsed, plan } = steer('square, 2000 px, 8% margin');
    expect(parsed.constraints).toEqual([{ kind: 'frame', width: 2000, height: 2000, margin: 0.08 }]);
    expect(plan.roleProgram?.reframe).toMatchObject({ kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, subject: { role: 'subject' } });
    // Pixel margins go through the shared parsers too.
    expect(parseRecordedSteerV1('1000 x 1000 with 40 px margin', STEPS).constraints).toEqual([{ kind: 'frame', width: 1000, height: 1000, margin: 0.04 }]);
  });

  it('"never make photos bigger" → policy → maxEnlargement 1 and keep-size', () => {
    const { parsed, plan } = steer('never make photos bigger');
    expect(parsed.constraints).toEqual([{ kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' }]);
    expect(plan.roleProgram?.policies).toMatchObject({ maxEnlargement: 1, whenTooSmall: 'keep-size' });
  });

  it('"match brightness across the set" → tone → tone layers sync to the set median', () => {
    const { parsed, plan } = steer('match brightness across the set');
    expect(parsed.constraints).toEqual([{ kind: 'tone', toneSync: 'set-median' }]);
    const layer = plan.roleProgram?.pre.find((entry) => entry.id === 'b');
    expect(layer).toMatchObject({ toneSync: { mode: 'set-median', maxExposureEv: 1, matchWhiteBalance: false } });
    expect(plan.roleProgram?.policies.toneSync).toBe('set-median');
  });

  it('"put the text under the product" → pin the text under the subject → it follows the product', () => {
    const { parsed, plan } = steer('put the text under the product');
    expect(parsed.constraints).toEqual([{ kind: 'pin', stepId: 't', binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.2 } }]);
    const bound = bindRecordedToPhotoV1(plan, photo(200, { subject: [[50, 50, 150, 150]], backdrop: [[0, 0, 200, 10]] }));
    // Centred under the product: 100 - 20/2 = 90; 6% of the product's height below its bottom: 150 + 6 = 156.
    expect(bound.recipe?.steps).toEqual([{ type: 'add-text-layer', text: { content: 'SALE', fontSize: 10, position: { x: 90, y: 156 } } }]);
  });

  it('"white background" → pin an explicit white on the background fill', () => {
    const { parsed, plan } = steer('white background');
    expect(parsed.constraints).toEqual([{ kind: 'pin', stepId: 'bg', color: { kind: 'explicit', rgb: [255, 255, 255] } }]);
    expect(plan.roleProgram?.pre.find((entry) => entry.id === 'bg')).toMatchObject({ colorTarget: { kind: 'explicit', rgb: [255, 255, 255] } });
  });

  it('anything else stays unmapped, is shown, and changes nothing', () => {
    const { parsed, plan } = steer('make it pop');
    expect(parsed.constraints).toEqual([{ kind: 'unmapped', text: 'make it pop' }]);
    expect(parsed.unmapped).toEqual([{ text: 'make it pop', templates: [] }]);
    expect(plan.roleProgram).toEqual(compileRecordedV1(automation([])).roleProgram);
    expect(plan.ignoredConstraints).toEqual([{ kind: 'unmapped', text: 'make it pop' }]);
  });

  it('a phrase that names a known topic but no rule offers that template to the compile turn', () => {
    const parsed = parseRecordedSteerV1('the logo looks odd', STEPS);
    expect(parsed.unmapped).toEqual([{ text: 'the logo looks odd', templates: ['keep-logo'] }]);
  });
});

describe('steering text handling', () => {
  it('splits phrases on sentence ends and lines, never on commas', () => {
    expect(splitRecordedSteerPhrasesV1('Skip photos with people. square, 2000 px, 8% margin\nmake it pop; 1.5 stops')).toEqual([
      'Skip photos with people', 'square, 2000 px, 8% margin', 'make it pop', '1.5 stops',
    ]);
  });

  it('maps several phrases at once and keeps at most 16 constraints', () => {
    const parsed = parseRecordedSteerV1('skip photos with people, never make photos bigger', STEPS);
    expect(parsed.constraints).toEqual([
      { kind: 'hold-if', role: 'person', present: true },
      { kind: 'policy', maxEnlargement: 1, whenTooSmall: 'keep-size' },
    ]);
    const many = parseRecordedSteerV1(Array.from({ length: 20 }, (_, index) => 'phrase ' + index.toString()).join('. '), STEPS);
    expect(many.constraints).toHaveLength(16);
    expect(many.unmapped).toHaveLength(20);
  });

  it('text with control characters never reaches a constraint', () => {
    const parsed = parseRecordedSteerV1('skip photos\u0007 with people', STEPS);
    expect(parsed.constraints).toEqual([{ kind: 'hold-if', role: 'person', present: true }]);
  });
});
