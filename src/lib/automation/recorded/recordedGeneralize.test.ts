import { describe, expect, it } from 'vitest';

import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram, PartAtlas, PartAtlasPartMeta } from '@/lib/automation/generalImage/layerProgramTypes';
import { generalizeLayerProgramToRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import type { RoleLayer } from '@/lib/automation/generalImage/roleProgramTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { bindRecordedToPhotoV1, compileRecordedV1 } from './recordedCompile';
import {
  generalizeKeptLayerProgramStepsV1,
  generalizeRecordedV1,
  generalizeSelectionV1,
  ruleCanvasFrameV1,
  ruleSelectionCanvasBoxV1,
  ruleSelectionInsideSubjectV1,
  ruleSelectionMatchesInverseV1,
  ruleSelectionMatchesRoleV1,
  ruleSelectionOneOfSeveralV1,
  ruleTextAnchorV1,
} from './recordedGeneralize';
import { buildRecordedStepContextV1, type RecordedContextDocumentV1, type RecordedStepContextV1 } from './recordedStepContext';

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


const SHA = 'a'.repeat(64);

function contextFor(size: number, parts: Readonly<Record<string, readonly Rect[]>>, selection: readonly Rect[] | null, kinds: Readonly<Record<string, string>> = {}): RecordedStepContextV1 {
  return buildRecordedStepContextV1(syntheticDocument(size), selection ? syntheticSelection(size, selection) : null, syntheticAtlas(size, parts, kinds));
}

function adjustStep(id: string, historyIndex: number): RecordedStepV1 {
  const literal: RoleLayer = { id, kind: 'adjust', intent: 'Recorded brightness contrast', where: { role: 'full-frame' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } };
  return { id, say: 'Brightness', from: { historyIndex, producer: 'operator-add-adjustment' }, kind: 'role-layer', literal, binding: { kind: 'role', where: { role: 'full-frame' } }, status: 'decided' };
}

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps };
}

function photo(size: number, parts: Readonly<Record<string, readonly Rect[]>>, kinds: Readonly<Record<string, string>> = {}) {
  const atlas: PartAtlas = syntheticAtlas(size, parts, kinds);
  return { sourceSha256: SHA, atlas, context: buildRecordedStepContextV1(syntheticDocument(size), null, atlas) };
}

const SUBJECT_128 = { subject: [[32, 32, 96, 96]] as Rect[] };

describe('decision 4 selection rules (synthetic atlases)', () => {
  it('selection == subject → role subject', () => {
    const context = contextFor(128, SUBJECT_128, [[32, 32, 96, 96]]);
    expect(ruleSelectionMatchesRoleV1(context.selection!)).toEqual({ binding: { kind: 'role', where: { role: 'subject' } }, candidates: [], status: 'decided' });
    expect(generalizeSelectionV1(context.selection, context).binding).toEqual({ kind: 'role', where: { role: 'subject' } });
  });

  it('inverse selection → not subject', () => {
    const data = syntheticSelection(128, [[32, 32, 96, 96]], true);
    const context = buildRecordedStepContextV1(syntheticDocument(128), data, syntheticAtlas(128, SUBJECT_128));
    expect(ruleSelectionMatchesRoleV1(context.selection!)).toBeNull();
    expect(ruleSelectionMatchesInverseV1(context.selection!)?.binding).toEqual({ kind: 'role', where: { not: { role: 'subject' } } });
    expect(generalizeSelectionV1(context.selection, context).binding).toEqual({ kind: 'role', where: { not: { role: 'subject' } } });
  });

  it('a box inside the subject → relative-box of subject, rebound at the scaled place on a half-size subject', () => {
    const context = contextFor(128, SUBJECT_128, [[48, 48, 64, 64]]);
    expect(ruleSelectionMatchesRoleV1(context.selection!)).toBeNull();
    const rule = ruleSelectionInsideSubjectV1(context.selection!, context);
    expect(rule?.binding).toEqual({ kind: 'relative-box', of: { role: 'subject' }, x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.5 });

    const [step] = generalizeRecordedV1([adjustStep('s1', 3)], new Map([[3, context]]));
    const plan = compileRecordedV1(automationOf([step!]));
    expect(plan.boxLayers).toHaveLength(1);
    // Next photo: the subject is half the size (32 px instead of 64) and starts at 48.
    const bound = bindRecordedToPhotoV1(plan, photo(128, { subject: [[48, 48, 80, 80]] }));
    expect(bound.placements[0]?.box).toEqual({ x: 56, y: 56, width: 8, height: 8 });
    expect(bound.preconditions).toEqual([{ stepId: 's1', ok: true, reason: null }]);
  });

  it('a box outside every role → relative-box of the canvas', () => {
    const context = contextFor(128, SUBJECT_128, [[0, 0, 16, 16]]);
    expect(ruleSelectionInsideSubjectV1(context.selection!, context)).toBeNull();
    expect(ruleSelectionCanvasBoxV1(context.selection!).binding).toEqual({ kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.125, y1: 0.125 });
  });

  it('one of two products → needs a decision with 2 candidates', () => {
    const parts = { 'product:1': [[0, 32, 48, 96]] as Rect[], 'product:2': [[80, 32, 128, 96]] as Rect[] };
    const kinds = { 'product:1': 'product', 'product:2': 'product' };
    const context = contextFor(128, parts, [[0, 32, 48, 96]], kinds);
    expect(context.roles.find((role) => role.role === 'subject')?.instances).toBe(2);
    const rule = ruleSelectionOneOfSeveralV1(context.selection!, context);
    expect(rule?.status).toBe('needs-decision');
    expect(rule?.candidates).toEqual([
      { kind: 'role', where: { role: 'subject', selection: 'one' } },
      { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0.25, x1: 0.375, y1: 0.75 },
    ]);
    const [step] = generalizeRecordedV1([adjustStep('s1', 0)], new Map([[0, context]]));
    expect(step?.status).toBe('needs-decision');
    expect(step?.candidates).toHaveLength(2);
  });

  it('a step with no context stays as recorded instead of a dead-end decision', () => {
    const [step] = generalizeRecordedV1([adjustStep('s1', 9)], new Map());
    expect(step).toMatchObject({ status: 'decided', binding: { kind: 'literal' } });
  });
});

describe('decision 4 text and framing rules', () => {
  const size = 1280;
  const subjectA = { subject: [[320, 320, 960, 800]] as Rect[] };

  it('text under the product → anchor on the product, rebound under a moved product', () => {
    const context = contextFor(size, subjectA, null);
    const textStep: RecordedStepV1 = {
      id: 's1', say: 'Add text "SALE"', from: { historyIndex: 4, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 32, position: { x: 544, y: 840 } } },
      binding: { kind: 'literal' }, status: 'decided',
    };
    const [step] = generalizeRecordedV1([textStep], new Map([[4, context]]));
    expect(step?.binding).toEqual({ kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: -0.09, offsetY: 0.083, size: 0.12 });
    expect(ruleTextAnchorV1({ x: 544, y: 840, width: 76.8, height: 40 }, context)?.binding).toEqual(step?.binding);

    const plan = compileRecordedV1(automationOf([step!]));
    // The product moved 160 px left and 160 px up; the text keeps its place under it.
    const bound = bindRecordedToPhotoV1(plan, photo(size, { subject: [[160, 160, 800, 640]] }));
    expect(bound.recipe?.steps).toEqual([{ type: 'add-text-layer', text: { content: 'SALE', fontSize: 32, position: { x: 384, y: 680 } } }]);
    expect(bound.held).toBe(false);
  });

  it('text far from every role → anchored on the canvas', () => {
    const context = contextFor(size, subjectA, null);
    const result = ruleTextAnchorV1({ x: 32, y: 32, width: 100, height: 40 }, context);
    expect(result?.binding).toMatchObject({ kind: 'anchor', of: 'canvas', anchor: 'top-left' });
  });

  it('a canvas resize with a uniform margin around the subject → frame with that margin', () => {
    const context = contextFor(size, { subject: [[320, 320, 960, 960]] }, null);
    const result = ruleCanvasFrameV1({ width: 1600, height: 1600, anchor: 'center' }, context);
    expect(result).toEqual({ kind: 'frame', frame: { kind: 'frame', width: 1600, height: 1600, square: true, margin: 0.3, marginPixels: null, subject: { role: 'subject' }, padding: 'auto' } });
    const resize: RecordedStepV1 = {
      id: 's1', say: 'Resize the canvas', from: { historyIndex: 1, producer: 'operator-resize-canvas' }, kind: 'document',
      literal: { type: 'resize-canvas', width: 1600, height: 1600, anchor: 'center' }, binding: { kind: 'literal' }, status: 'decided',
    };
    const [step] = generalizeRecordedV1([resize], new Map([[1, context]]));
    expect(step).toMatchObject({ kind: 'reframe', binding: { kind: 'frame', frame: { margin: 0.3 } }, status: 'decided' });
    expect(parseStoredRecordedAutomationV1(automationOf([step!])).ok).toBe(true);
  });

  it('a resize that leaves uneven margins → relative-box of the canvas', () => {
    const context = contextFor(size, { subject: [[320, 320, 960, 960]] }, null);
    const result = ruleCanvasFrameV1({ width: 1600, height: 1600, anchor: 'top-left' }, context);
    expect(result).toEqual({ kind: 'box', result: { binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1.25, y1: 1.25 }, candidates: [], status: 'decided' } });
  });
});

describe('kept LayerPrograms', () => {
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
    sourceSha256: SHA,
    intent: [{ id: 'i-1', say: 'Clean the background.', layerId: 'l-bg' }],
    queries: [],
    pre: [{ id: 'l-bg', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' }],
    reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: 'auto' },
    post: [],
    attempts: [],
    steerEpoch: 0,
  };

  it('a generalized program that does not validate (no output size) cannot be repeated', () => {
    const input = { program, scene, goal: 'Clean the background and square it.' };
    expect(generalizeLayerProgramToRoleProgram(input)?.reframe).toMatchObject({ width: 0 });
    expect(generalizeKeptLayerProgramStepsV1(input, { historyIndex: 0, producer: 'engine-layer-program' }, () => 's1')).toBeNull();
  });

  it('generalizes identically to calling generalizeLayerProgramToRoleProgram directly', () => {
    const input = { program, scene, goal: 'Clean the background and make it 1000 x 1000.' };
    const direct = generalizeLayerProgramToRoleProgram(input);
    expect(direct).not.toBeNull();
    let n = 0;
    const steps = generalizeKeptLayerProgramStepsV1(input, { historyIndex: 0, producer: 'engine-layer-program' }, () => 's' + (++n).toString());
    expect(steps).not.toBeNull();
    const compiled = compileRecordedV1(automationOf(steps!));
    expect(compiled.roleProgram?.pre).toEqual(direct!.pre);
    expect(compiled.roleProgram?.reframe).toEqual(direct!.reframe);
    expect(compiled.roleProgram?.post).toEqual(direct!.post);
    expect(parseStoredRecordedAutomationV1(automationOf(steps!)).ok).toBe(true);
  });
});

describe('decided steps keep their real alternative places (default unchanged)', () => {
  const box = (context: RecordedStepContextV1) => {
    const b = context.selection!.bbox;
    return { kind: 'relative-box', of: 'canvas', x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 };
  };

  it('selection == subject: decided as subject, the selection box offered second', () => {
    const context = contextFor(128, SUBJECT_128, [[32, 32, 96, 96]]);
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.status).toBe('decided');
    expect(result.binding).toEqual({ kind: 'role', where: { role: 'subject' } });
    expect(result.candidates[0]).toEqual(result.binding);
    expect(result.candidates).toContainEqual(box(context));
  });

  it('a box inside the subject: decided relative to the subject, the plain box offered too', () => {
    const context = contextFor(128, SUBJECT_128, [[48, 48, 64, 64]]);
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.binding.kind).toBe('relative-box');
    expect(result.candidates[0]).toEqual(result.binding);
    expect(result.candidates).toContainEqual(box(context));
  });

  it('a loose box around the subject: decided as that box, the subject it mostly covers offered', () => {
    const context = contextFor(128, SUBJECT_128, [[24, 24, 100, 100]]);
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.status).toBe('decided');
    expect(result.binding).toEqual(box(context));
    expect(result.candidates).toContainEqual({ kind: 'role', where: { role: 'subject' } });
  });

  it('a loose box around one of two products: decided as that box, that one product and the whole photo offered', () => {
    const parts = { 'product:1': [[0, 32, 48, 96]] as Rect[], 'product:2': [[80, 32, 128, 96]] as Rect[] };
    const kinds = { 'product:1': 'product', 'product:2': 'product' };
    const context = contextFor(128, parts, [[0, 24, 60, 104]], kinds);
    const result = generalizeSelectionV1(context.selection, context);
    expect(result.status).toBe('decided');
    expect(result.binding).toEqual(box(context));
    expect(result.candidates).toContainEqual({ kind: 'role', where: { role: 'subject', selection: 'one' } });
    expect(result.candidates).toContainEqual({ kind: 'role', where: { role: 'full-frame' } });
  });

  it('no selection: the whole photo, nothing else offered', () => {
    const context = contextFor(128, SUBJECT_128, null);
    expect(generalizeSelectionV1(null, context).candidates).toEqual([]);
  });
});
