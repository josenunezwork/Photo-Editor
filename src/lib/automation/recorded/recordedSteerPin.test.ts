/**
 * rec-steerpin: steering pins only what they can place, rules with nothing to act on and removed rules stay visible,
 * hold sentences name the real part, and pinned or framed text lands where the person sees it. Synthetic pixels only.
 */
import { describe, expect, it } from 'vitest';

import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { ignoredSteerRulesV1 } from '@/ui/panels/recorded-lazy/recordedHeldBox';
import { recordedAutomationFromDraftV1, recordedIgnoredChipKeysV1, recordedSteerViewV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';
import { describeRecordedSteerChipV1, recordedHoldSentenceV1, recordedTextHoldSentenceV1 } from './recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';
import { bindRecordedToPhotoV1, compileRecordedV1, type RecordedPhotoBindingV1 } from './recordedCompile';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { recordedRoleAtlasFromMasksV1 } from './recordedRoleAtlas';
import { parseRecordedSteerV1 } from './recordedSteer';
import { buildRecordedStepContextV1, type RecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1 } from './useRecordedReplayDraft';

type Roles = RecordedStepContextV1['roles'];

function automationOf(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = [], steerText = ''): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'a1', name: 'Steer pin', createdAt: '2026-12-13T00:00:00.000Z',
    steer: steerText ? { text: steerText, history: [] } : null, constraints, steps } as unknown as RecordedAutomationV1;
}

function ctx(width: number, height: number, roles: Roles = []): RecordedStepContextV1 {
  return { size: { width, height }, layers: [], moreLayers: 0, selection: null, roles, backdrop: 'none', person: false, brandMarkCorners: [] };
}

function wholeAtlas(width: number, height: number) {
  return recordedRoleAtlasFromMasksV1(width, height, [{ id: 'whole-photo', alpha: new Uint8Array(width * height).fill(255), reliable: true }]);
}

function bindOn(plan: ReturnType<typeof compileRecordedV1>, context: RecordedStepContextV1, atlas = wholeAtlas(context.size.width, context.size.height)): RecordedPhotoBindingV1 {
  return bindRecordedToPhotoV1(plan, { sourceSha256: 'a'.repeat(64), atlas, context });
}

type BoundText = Extract<AutomationRecipeStep, { type: 'add-text-layer' }>;
const textsOf = (binding: RecordedPhotoBindingV1) => (binding.recipe?.steps ?? []).filter((step): step is BoundText => step.type === 'add-text-layer');

const textStep = (id: string, binding: RecordedStepV1['binding'], fontSize = 48): RecordedStepV1 => ({
  id, say: 'Add text "SALE"', from: { historyIndex: 1, producer: 'operator-add-text' }, kind: 'document',
  literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize } }, binding, status: 'decided',
} as unknown as RecordedStepV1);

const resizeStep = (): RecordedStepV1 => ({
  id: 'r1', say: 'Resize the canvas', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'document',
  literal: { type: 'resize-canvas', width: 1500, height: 1000, anchor: 'left' },
  binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1.5, y1: 1 }, status: 'decided',
} as unknown as RecordedStepV1);

const brighten = (where: object = { role: 'full-frame' }, type = 'brightness-contrast'): RecordedStepV1 => ({
  id: 'b1', say: 'Brighten', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where, node: { type, params: { brightness: 0.2 } } },
  binding: { kind: 'role', where }, status: 'decided',
} as unknown as RecordedStepV1);

function plainPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4).fill(245);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

describe('F5: "keep the logo at the bottom right" pins only the logo', () => {
  it('pins the lone text step, never a canvas resize, and the chip names the step', () => {
    const text = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'top-left', offsetX: 0.02, offsetY: 0.02, size: 0.2 });
    const steer = 'keep the logo at the bottom right';
    // Only a resize: the logo rule keeps logos and moves nothing.
    expect(parseRecordedSteerV1(steer, [resizeStep()]).constraints).toEqual([{ kind: 'policy', logos: 'keep' }]);
    // A resize and a text: the text is the logo.
    const constraints = parseRecordedSteerV1(steer, [resizeStep(), text]).constraints;
    expect(constraints.filter((constraint) => constraint.kind === 'pin').map((constraint) => (constraint as { stepId: string }).stepId)).toEqual(['t1']);
    const view = recordedSteerViewV1(steer, [resizeStep(), text], new Set());
    expect(view.chips.map((chip) => chip.label)).toEqual(['Keep logos', 'Always: “Add text "SALE"” at the bottom right']);
    // Two text steps: which one is the logo is not known, so none is moved.
    expect(parseRecordedSteerV1(steer, [text, { ...text, id: 't2' } as RecordedStepV1]).constraints).toEqual([{ kind: 'policy', logos: 'keep' }]);
  });

  it('a stored anchor pin on a canvas resize is refused and reported, and the resize keeps its own size', () => {
    const pin: RecordedConstraintV1 = { kind: 'pin', stepId: 'r1', binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom-right', offsetX: -0.04, offsetY: -0.14, size: 0.2 } };
    const plan = compileRecordedForReplayV1(automationOf([resizeStep()], [pin], 'x'));
    expect(plan.ignoredConstraints).toEqual([pin]);
    const width = (bindOn(plan, ctx(500, 500)).recipe!.steps[0] as { width: number }).width;
    expect(width).toBe(750);
  });

  it('names an under-the-product pin by its step', () => {
    const pin: RecordedConstraintV1 = { kind: 'pin', stepId: 't1', binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.3 } };
    expect(describeRecordedSteerChipV1(pin, [textStep('t1', { kind: 'literal' })])).toBe('Always: “Add text "SALE"” under the product');
  });
});

describe('F8a: a rule with nothing to act on is shown as such', () => {
  it('the hold check hands the ignored rule to the sheet, which marks its chip', () => {
    const steps = [brighten({ role: 'full-frame' }, 'hue-saturation')];
    const view = recordedSteerViewV1('match brightness across the set', steps, new Set());
    const ignored = ignoredSteerRulesV1(steps, view.constraints);
    expect(ignored).toEqual([{ kind: 'tone', toneSync: 'set-median' }]);
    expect([...recordedIgnoredChipKeysV1(view.chips, ignored)]).toEqual([view.chips[0]!.key]);
    // A brightness step gives the rule something to act on: no mark.
    const toned = [brighten()];
    const live = recordedSteerViewV1('match brightness across the set', toned, new Set());
    expect(recordedIgnoredChipKeysV1(live.chips, ignoredSteerRulesV1(toned, live.constraints)).size).toBe(0);
  });
});

describe('F8b: a removed rule stays visible and its words are not saved', () => {
  it('retyping a removed phrase shows a struck chip that can be undone; the saved guide text drops it', () => {
    const steps = [brighten()];
    const first = recordedSteerViewV1('skip photos with people', steps, new Set());
    const removed = new Set([first.chips[0]!.key]);
    const again = recordedSteerViewV1('skip photos with people', steps, removed);
    expect(again.chips).toEqual([]);
    expect(again.removedChips?.map((chip) => chip.label)).toEqual(['Skip photos with a person → held for review']);
    // Undo: the key leaves `removed`, the chip is live again.
    expect(recordedSteerViewV1('skip photos with people', steps, new Set()).chips).toHaveLength(1);
    const draft = { id: 'a', name: 'n', createdAt: '2026-12-13T00:00:00.000Z', constraints: again.constraints, steps, removed };
    expect(recordedAutomationFromDraftV1({ ...draft, steerText: 'skip photos with people' })).toMatchObject({ steer: null, constraints: [] });
    // A kept phrase and an unmapped phrase stay as typed around the removed one.
    const mixed = 'skip photos with people. match brightness across the set. make it pop';
    const kept = recordedSteerViewV1(mixed, steps, removed);
    const saved = recordedAutomationFromDraftV1({ ...draft, steerText: mixed, constraints: kept.constraints });
    expect(saved.steer?.text).toBe('match brightness across the set. make it pop.');
    // Nothing removed: the text is saved exactly as typed.
    expect(recordedAutomationFromDraftV1({ ...draft, removed: new Set(), steerText: mixed, constraints: kept.constraints }).steer?.text).toBe(mixed);
  });
});

describe('F9: hold sentences name what is missing', () => {
  it('a background step on a photo with no plain backdrop reads "Couldn\'t find the background"', async () => {
    const step = brighten({ role: 'backdrop' });
    const noisy = plainPixels(64, 64);
    for (let i = 0; i < noisy.data.length; i += 4) { noisy.data[i] = (i * 37) % 251; noisy.data[i + 1] = (i * 91) % 241; noisy.data[i + 2] = (i * 53) % 239; }
    const photo = await recordedReplayDraftPhotoV1(automationOf([step]), { photoId: 'p', name: 'p', pixels: noisy });
    expect(photo.steps[0]).toMatchObject({ ok: false, reason: "Couldn't find the background" });
    // The binding carries the part; a missing product keeps the stored sentence and shape.
    const binding = bindOn(compileRecordedV1(automationOf([step])), ctx(64, 64));
    expect(binding.preconditions).toEqual([{ stepId: 'b1', ok: false, reason: 'part-missing', part: 'backdrop' }]);
    const product = bindOn(compileRecordedV1(automationOf([{ ...step, binding: { kind: 'role', where: { role: 'subject' } } } as RecordedStepV1])), ctx(64, 64));
    expect(product.preconditions).toEqual([{ stepId: 'b1', ok: false, reason: 'part-missing' }]);
  });

  it('a text placed on the photo that does not fit says "on the photo", not "under the product"', async () => {
    // 0.3 of a 160 px photo: a 20 px font, 25 px tall, its top 8 px above the bottom edge.
    const text = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.05, size: 0.3 }, 90);
    const photo = await recordedReplayDraftPhotoV1(automationOf([text]), { photoId: 'p', name: 'p', pixels: plainPixels(160, 160) });
    expect(photo.steps[0]).toMatchObject({ ok: false, reason: 'Text would not fit on the photo' });
    // Under the product the stored sentence still reads as before.
    expect(recordedTextHoldSentenceV1({ kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }))
      .toBe('Text would not fit under the product');
  });
});

describe('rec-textplace follow-ups', () => {
  const SUBJECT: Roles = [{ role: 'subject', instances: 1, bbox: { x0: 0.4, y0: 0.2, x1: 0.6, y1: 0.5 }, area: 0.06, confidence: 1 }];

  it('(a) a label pinned under the product keeps its recorded size and is centred under the product', () => {
    // Recorded at the bottom of the canvas, 0.3 of the canvas wide (48 px × 4 × 0.6 = 115.2 px on a 384 px canvas).
    const text = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.3 }, 48);
    const constraints = parseRecordedSteerV1('put the text under the product', [text]).constraints;
    const plan = compileRecordedForReplayV1(automationOf([text], constraints, 'x'));
    const bound = textsOf(bindOn(plan, ctx(1000, 1000, SUBJECT)))[0]!.text;
    expect(bound.fontSize).toBe(48);
    // Product: x 400..600, centre 500; the 115.2 px label is centred on it, its top 6% of the product's height below.
    expect(bound.position).toEqual({ x: Math.round(500 - 115.2 / 2), y: 518 });
  });

  it('(b) text anchored to the product after a frame step is measured on the frame output', () => {
    const frame = { kind: 'frame', width: 500, height: 500, square: true, margin: 0.2, marginPixels: null, subject: { role: 'subject' }, padding: 'auto' };
    const framed = { id: 'f1', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame,
      binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
    const text = textStep('t1', { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.02, size: 0.3 }, 48);
    const roles: Roles = [{ role: 'subject', instances: 1, bbox: { x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 }, area: 0.04, confidence: 1 }];
    const atlas = recordedRoleAtlasFromMasksV1(100, 100, [
      { id: 'subject', alpha: Uint8Array.from({ length: 10_000 }, (_, i) => (i % 100 >= 40 && i % 100 < 60 && i >= 4000 && i < 6000 ? 255 : 0)), reliable: true },
    ]);
    const binding = bindOn(compileRecordedV1(automationOf([framed, text])), ctx(1000, 1000, roles), atlas);
    expect(binding.layerProgram?.reframe).toMatchObject({ kind: 'frame', width: 500, height: 500 });
    // 100 px margin on 500: the 200 px product scales 1.5× to 300 px, centred (100..400). The label is 0.3 of that,
    // 90 px wide (font 37.5), centred at 250 and 2% of 300 px below the product's bottom.
    expect(binding.preconditions.find((entry) => entry.stepId === 't1')).toEqual({ stepId: 't1', ok: true, reason: null });
    expect(textsOf(binding)[0]!.text).toEqual({ content: 'SALE', fontSize: 37.5, position: { x: 205, y: 406 } });
  });
});

describe('review round 1 (agy-neon)', () => {
  const ROLES: Roles = [{ role: 'subject', instances: 1, bbox: { x0: 0.4, y0: 0.4, x1: 0.6, y1: 0.6 }, area: 0.04, confidence: 1 }];
  const subjectAtlas = () => recordedRoleAtlasFromMasksV1(100, 100, [
    { id: 'subject', alpha: Uint8Array.from({ length: 10_000 }, (_, i) => (i % 100 >= 40 && i % 100 < 60 && i >= 4000 && i < 6000 ? 255 : 0)), reliable: true },
  ]);
  const frameStep = (frame: object) => ({ id: 'f1', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe',
    literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1);

  it('1a: a frame with no subject frames the product, as the program compiles it, and the text is measured there', () => {
    const framed = frameStep({ kind: 'frame', width: 500, height: 500, square: true, margin: 0.2, marginPixels: null, padding: 'auto' });
    const text = textStep('t1', { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.02, size: 0.3 }, 48);
    const binding = bindOn(compileRecordedV1(automationOf([framed, text])), ctx(1000, 1000, ROLES), subjectAtlas());
    expect(binding.layerProgram?.reframe).toMatchObject({ kind: 'frame', width: 500, height: 500, subject: { part: 'subject' } });
    expect(binding.preconditions.find((entry) => entry.stepId === 't1')).toEqual({ stepId: 't1', ok: true, reason: null });
    expect(textsOf(binding)[0]!.text).toEqual({ content: 'SALE', fontSize: 37.5, position: { x: 205, y: 406 } });
  });

  it('1b: a frame around the whole photo places text on the product, though the photo lists no whole-photo part', () => {
    const framed = frameStep({ kind: 'frame', width: 500, height: 500, square: true, margin: 0.2, marginPixels: null, subject: { role: 'full-frame' }, padding: 'auto' });
    const text = textStep('t1', { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.02, size: 0.3 }, 24);
    const constraints = parseRecordedSteerV1('put the text under the product', [text]).constraints;
    const binding = bindOn(compileRecordedForReplayV1(automationOf([framed, text], constraints, 'x')), ctx(1000, 1000, ROLES), subjectAtlas());
    expect(binding.preconditions.find((entry) => entry.stepId === 'f1')).toEqual({ stepId: 'f1', ok: true, reason: null });
    expect(binding.preconditions.find((entry) => entry.stepId === 't1')).toEqual({ stepId: 't1', ok: true, reason: null });
    // The 1000 px photo fits 300 px (scale 0.3, shift 100): the product is 220..280; the 57.6 px label is centred at 250,
    // its top 6% (the pin's offset) of the 60 px product below the product.
    expect(textsOf(binding)[0]!.text.position).toEqual({ x: Math.round(250 - 57.6 / 2), y: Math.round(280 + 0.06 * 60) });
  });

  it('3: a box on the background whose rect cannot be placed names the background', () => {
    const step = { id: 'b1', say: 'Brighten part of the background', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer',
      literal: { id: 'b1', kind: 'adjust', intent: 'Recorded brightness', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
      binding: { kind: 'relative-box', of: { role: 'backdrop' }, x0: 0.1, y0: 0.1, x1: 0.101, y1: 0.5 }, status: 'decided' } as unknown as RecordedStepV1;
    const atlas = recordedRoleAtlasFromMasksV1(100, 100, [{ id: 'backdrop', alpha: new Uint8Array(10_000).fill(255), reliable: true }]);
    const doc = { width: 100, height: 100, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: 100, height: 100 } }] };
    const binding = bindOn(compileRecordedV1(automationOf([step])), buildRecordedStepContextV1(doc as never, null, atlas), atlas);
    const pre = binding.preconditions.find((entry) => entry.stepId === 'b1')!;
    // rec-thinbox: the box (0.1 px wide on this 100 px photo) is too thin to cover a pixel, so it reads too thin, and still names the part.
    expect(pre).toMatchObject({ ok: false, reason: 'box-too-thin', part: 'backdrop' });
    expect(recordedHoldSentenceV1({ reason: pre.reason!, ...(pre.part ? { part: pre.part } : {}) })).toBe('The box on the background is too thin to change anything on this photo');
  });

  it('4: text inside the bottom of the product does not say "under the product"', () => {
    expect(recordedTextHoldSentenceV1({ kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: -0.1, size: 0.5 })).toBe('Text would not fit on the photo');
  });
});
