import { describe, expect, it } from 'vitest';

import type { PartAtlas, PartAtlasPartMeta } from '@/lib/automation/generalImage/layerProgramTypes';
import { parseRoleProgram } from '@/lib/automation/generalImage/roleProgram';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { sampleRecordedAutomation, sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import { applyConstraintsV1, bindRecordedToPhotoV1, compileRecordedV1, storedCompiledV1 } from './recordedCompile';
import { estimateTextBoxV1, ruleTextAnchorV1 } from './recordedGeneralize';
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


function syntheticDocument(size: number): RecordedContextDocumentV1 {
  return { width: size, height: size, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] };
}


const SHA = 'b'.repeat(64);

function photo(size: number, parts: Readonly<Record<string, readonly Rect[]>>, kinds: Readonly<Record<string, string>> = {}) {
  const atlas: PartAtlas = syntheticAtlas(size, parts, kinds);
  return { sourceSha256: SHA, atlas, context: buildRecordedStepContextV1(syntheticDocument(size), null, atlas) };
}

const brightenProduct: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
};

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps };
}

describe('compileRecordedV1', () => {
  it('puts role-bound steps into one valid RoleProgram', () => {
    const plan = compileRecordedV1(automationOf([brightenProduct]));
    expect(plan.roleProgram?.pre).toEqual([brightenProduct.literal]);
    expect(parseRoleProgram(plan.roleProgram)).toEqual(plan.roleProgram);
    expect(plan.layerSteps).toEqual([{ stepId: 's1', layerId: 's1' }]);
  });

  it('compiles and binds an automation stored in rec-model\'s shape, and the stored result still reads', () => {
    const stored = parseStoredRecordedAutomationV1(sampleRecordedAutomationJson());
    expect(stored.ok).toBe(true);
    const plan = applyConstraintsV1(compileRecordedV1(sampleRecordedAutomation()), sampleRecordedAutomation().constraints);
    expect(plan.roleProgram?.reframe).toMatchObject({ kind: 'frame', width: 2000, maxEnlargement: 1, whenTooSmall: 'keep-size' });
    expect(plan.documentSteps.map((entry) => entry.stepId)).toEqual(['text', 'fade']);
    const reread = parseStoredRecordedAutomationV1({ ...sampleRecordedAutomationJson(), compiled: JSON.parse(JSON.stringify(storedCompiledV1(plan))) });
    expect(reread.ok).toBe(true);

    // The text under the product is placed on the frame's output (rec-steerpin): a 1000 px square product framed to
    // 2000 px with 8% fills 160..1840, leaving no room below it for the 60 px text; a wider-than-tall product leaves room.
    const bound = bindRecordedToPhotoV1(plan, photo(2000, { subject: [[500, 400, 1500, 1200]] }));
    expect(bound.layerProgram?.pre).toHaveLength(1);
    expect(bound.recipe && validateAutomationRecipe(bound.recipe).ok).toBe(true);
    expect(bound.preconditions.filter((entry) => !entry.ok)).toEqual([]);
  });
});

describe('bindRecordedToPhotoV1 preconditions (decision 9)', () => {
  it('a missing role on replay fails the step with a reason', () => {
    const plan = compileRecordedV1(automationOf([brightenProduct]));
    const bound = bindRecordedToPhotoV1(plan, photo(64, { backdrop: [[0, 0, 64, 64]] }));
    expect(bound.preconditions).toEqual([{ stepId: 's1', ok: false, reason: 'part-missing' }]);
    expect(bound.held).toBe(true);
    const ok = bindRecordedToPhotoV1(plan, photo(64, { subject: [[16, 16, 48, 48]] }));
    expect(ok.preconditions).toEqual([{ stepId: 's1', ok: true, reason: null }]);
  });

  it('one product of several is ambiguous on a photo with two products', () => {
    const one: RecordedStepV1 = { ...brightenProduct, binding: { kind: 'role', where: { role: 'subject', selection: 'one' } } } as RecordedStepV1;
    const plan = compileRecordedV1(automationOf([one]));
    const kinds = { subject: 'product', 'product:2': 'product' };
    const bound = bindRecordedToPhotoV1(plan, photo(64, { subject: [[0, 0, 20, 20]], 'product:2': [[40, 40, 60, 60]] }, kinds));
    expect(bound.preconditions).toEqual([{ stepId: 's1', ok: false, reason: 'part-ambiguous' }]);
  });

  it('a box that lands outside the canvas is held', () => {
    const boxed: RecordedStepV1 = { ...brightenProduct, binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0.5, y0: 0.5, x1: 1.5, y1: 1.5 } } as RecordedStepV1;
    const plan = compileRecordedV1(automationOf([boxed]));
    const bound = bindRecordedToPhotoV1(plan, photo(64, { subject: [[32, 32, 64, 64]] }));
    expect(bound.preconditions).toEqual([{ stepId: 's1', ok: false, reason: 'box-outside' }]);
  });

  it('a box-placed step is carried by the RoleProgram as a box leaf and binds to a rect', () => {
    const boxed: RecordedStepV1 = { ...brightenProduct, binding: { kind: 'relative-box', of: 'canvas', x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.75 } } as RecordedStepV1;
    const plan = compileRecordedV1(automationOf([boxed]));
    expect(plan.roleProgram?.pre).toEqual([{ ...brightenProduct.literal, where: { box: { x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.75 } } }]);
    expect(plan.unrepeatable).toEqual([]);
    const reread = parseStoredRecordedAutomationV1({ ...sampleRecordedAutomationJson(), compiled: JSON.parse(JSON.stringify(storedCompiledV1(plan))) });
    expect(reread.ok).toBe(true);
    const bound = bindRecordedToPhotoV1(plan, photo(64, { subject: [[16, 16, 48, 48]] }));
    expect(bound.preconditions).toEqual([{ stepId: 's1', ok: true, reason: null }]);
    expect(bound.layerProgram?.pre[0]?.where).toEqual({ rect: { left: 2500, top: 2500, right: 5000, bottom: 7500 } });

    const ofSubject: RecordedStepV1 = { ...brightenProduct, binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 0.5, y1: 1 } } as RecordedStepV1;
    expect(compileRecordedV1(automationOf([ofSubject])).roleProgram?.pre[0]?.where)
      .toEqual({ box: { x0: 0, y0: 0, x1: 0.5, y1: 1 }, of: { role: 'subject' } });
  });

  it('a pinned box moves the program layer too', () => {
    const boxed: RecordedStepV1 = { ...brightenProduct, binding: { kind: 'relative-box', of: 'canvas', x0: 0.25, y0: 0.25, x1: 0.5, y1: 0.75 } } as RecordedStepV1;
    const pinned = applyConstraintsV1(compileRecordedV1(automationOf([boxed])),
      [{ kind: 'pin', stepId: 's1', binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 0.5 } }]);
    expect(pinned.roleProgram?.pre[0]?.where).toEqual({ box: { x0: 0, y0: 0, x1: 0.5, y1: 0.5 } });
    expect(pinned.boxLayers[0]?.binding).toMatchObject({ x0: 0, y0: 0, x1: 0.5, y1: 0.5 });
  });

  it('text that cannot fit is held with the text reason', () => {
    const text: RecordedStepV1 = {
      id: 't', say: 'Add text', from: { historyIndex: 2, producer: 'operator-add-text' }, kind: 'document',
      literal: { type: 'add-text-layer', text: { content: 'A long caption here', fontSize: 40 } },
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, status: 'decided',
    };
    const plan = compileRecordedV1(automationOf([text]));
    const bound = bindRecordedToPhotoV1(plan, photo(128, { subject: [[32, 32, 96, 96]] }));
    expect(bound.preconditions).toEqual([{ stepId: 't', ok: false, reason: 'text-does-not-fit' }]);
    expect(bound.recipe).toBeNull();
  });

  it('a frame that would enlarge past maxEnlargement is held', () => {
    const frame = { kind: 'frame' as const, width: 2000, height: 2000, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const, maxEnlargement: 1 };
    const step: RecordedStepV1 = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame: { ...frame, subject: { role: 'subject' } } }, status: 'decided' };
    const plan = compileRecordedV1(automationOf([step]));
    expect(bindRecordedToPhotoV1(plan, photo(128, { subject: [[32, 32, 96, 96]] })).preconditions).toEqual([{ stepId: 'f', ok: false, reason: 'frame-enlarges' }]);
  });

  describe('text on photos of other shapes', () => {
    const shaped = (width: number, height: number, product: Rect) => {
      const atlas = syntheticAtlas(100, { subject: [product] });
      const layers = syntheticDocument(1).layers.map((layer) => ({ ...layer, size: { width, height } }));
      return { sourceSha256: SHA, atlas, context: buildRecordedStepContextV1({ width, height, layers }, null, atlas) };
    };
    const repeated = (on: ReturnType<typeof shaped>, position: { x: number; y: number }, to: ReturnType<typeof shaped>) => {
      const text = { content: 'SHOP', fontSize: 70, position };
      const rule = ruleTextAnchorV1(estimateTextBoxV1(text)!, on.context)!;
      const step: RecordedStepV1 = {
        id: 't', say: 'Add text', from: { historyIndex: 0, producer: 'operator-add-text' }, kind: 'document',
        literal: { type: 'add-text-layer', text }, binding: rule.binding, status: 'decided',
      };
      const placed = bindRecordedToPhotoV1(compileRecordedV1(automationOf([step])), to).recipe?.steps[0];
      return placed?.type === 'add-text-layer' ? placed.text : null;
    };

    it('stays as far from its corner, however near the product is to it', () => {
      const on = shaped(1000, 1000, [30, 25, 88, 86]);
      for (const [width, height] of [[1000, 1000], [1800, 2250], [1500, 1000]] as const) {
        const text = repeated(on, { x: 780, y: 860 }, shaped(width, height, [10, 5, 95, 95]))!;
        const short = Math.min(width, height);
        expect([(width - text.position!.x) / short, (height - text.position!.y) / short, text.fontSize! / short].map((share) => share.toFixed(2))).toEqual(['0.22', '0.14', '0.07']);
      }
    });

    it('stays beside the product, on its other side where the frame ends too soon', () => {
      const on = shaped(1500, 1000, [30, 10, 68, 90]);
      const position = { x: 1040, y: 480 };
      expect(repeated(on, position, on)).toMatchObject({ fontSize: 70, position });
      const other = repeated(on, position, shaped(1000, 1000, [40, 25, 90, 80]))!;
      expect(other.align).toBe('right');
      expect(other.position!.x).toBeGreaterThan(350);
      expect(other.position!.x).toBeLessThan(400);
    });
  });

  it('a step that cannot be repeated is held on every photo', () => {
    const note: RecordedStepV1 = { id: 'p', say: 'x', from: { historyIndex: 0, producer: 'operator-paint-trace' }, kind: 'document', literal: { type: 'operator-note', note: 'x' }, binding: { kind: 'literal' }, status: 'cannot-repeat' };
    const plan = compileRecordedV1(automationOf([note]));
    expect(bindRecordedToPhotoV1(plan, photo(32, {})).preconditions).toEqual([{ stepId: 'p', ok: false, reason: 'cannot-repeat' }]);
  });
});
