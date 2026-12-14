/**
 * rec-textplace: text scales with its anchor, Try on binds at the photo's own size, and document steps bind in order
 * on the canvas the steps before them left (audit findings 2 and 4). Synthetic sizes only, no photos.
 */
import { describe, expect, it } from 'vitest';

import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import { applyConstraintsV1, bindRecordedToPhotoV1, compileRecordedV1, RECORDED_MIN_TEXT_PX } from './recordedCompile';
import { renderRecordedDocumentStepsV1, type RecordedTextPainterV1 } from './recordedDocumentRender';
import { generalizeRecordedV1, placeAnchoredV1 } from './recordedGeneralize';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';
import { parseRecordedSteerV1 } from './recordedSteer';
import { recordedRoleAtlasFromMasksV1 } from './recordedRoleAtlas';
import type { RecordedStepContextV1 } from './recordedStepContext';
import { recordedReplayDraftPhotoV1 } from './useRecordedReplayDraft';

type Roles = RecordedStepContextV1['roles'];
const SUBJECT: Roles = [{ role: 'subject', instances: 1, bbox: { x0: 0.3, y0: 0.2, x1: 0.7, y1: 0.6 }, area: 0.16, confidence: 1 }];

function ctx(width: number, height: number, roles: Roles = []): RecordedStepContextV1 {
  return { size: { width, height }, layers: [], moreLayers: 0, selection: null, roles, backdrop: 'none', person: false, brandMarkCorners: [] };
}

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'a1', name: 'Text place', createdAt: '2026-12-13T00:00:00.000Z', steer: null, constraints: [], steps } as unknown as RecordedAutomationV1;
}

function textStep(id: string, binding: RecordedStepV1['binding'], fontSize: number, position?: { x: number; y: number }, content = 'SALE', historyIndex = 1): RecordedStepV1 {
  return {
    id, say: 'Add text', from: { historyIndex, producer: 'operator-add-text' }, kind: 'document',
    literal: { type: 'add-text-layer', text: { content, fontSize, ...(position ? { position } : {}) } }, binding, status: 'decided',
  } as unknown as RecordedStepV1;
}

function resizeStep(id: string, width: number, height: number, anchor: string, historyIndex = 0): RecordedStepV1 {
  return {
    id, say: 'Resize the canvas', from: { historyIndex, producer: 'operator-resize-canvas' }, kind: 'document',
    literal: { type: 'resize-canvas', width, height, anchor }, binding: { kind: 'literal' }, status: 'decided',
  } as unknown as RecordedStepV1;
}

function bindOn(automation: RecordedAutomationV1, context: RecordedStepContextV1) {
  const { width, height } = context.size;
  const atlas = recordedRoleAtlasFromMasksV1(width, height, [{ id: 'whole-photo', alpha: new Uint8Array(width * height).fill(255), reliable: true }]);
  return bindRecordedToPhotoV1(compileRecordedV1(automation), { sourceSha256: 'a'.repeat(64), atlas, context });
}

type BoundText = Extract<AutomationRecipeStep, { type: 'add-text-layer' }>;
const textsOf = (binding: ReturnType<typeof bindOn>) => (binding.recipe?.steps ?? []).filter((step): step is BoundText => step.type === 'add-text-layer');

/** Records the text the renderer draws; one opaque pixel at its place. */
function recordingPainter() {
  const drawn: { fontSize: number; x: number; y: number }[] = [];
  const painter: RecordedTextPainterV1 = {
    fontReady: () => true,
    inkBounds: (text) => ({ left: text.x, top: text.y, right: text.x + 1, bottom: text.y + 1 }),
    paint: (text, width, height) => {
      drawn.push({ fontSize: text.fontSize, x: text.x, y: text.y });
      const out = new Uint8Array(width * height * 4);
      out.set([0, 0, 0, 255], (Math.round(text.y) * width + Math.round(text.x)) * 4);
      return out;
    },
  };
  return { painter, drawn };
}

function plainPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4).fill(245);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width, height, data };
}

describe('text scales with its anchor (audit F2)', () => {
  const canvasText = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.3 }, 48);

  it('font size follows the photo, as the place does', () => {
    const narrower = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.2 }, 48);
    const small = textsOf(bindOn(automationOf([narrower]), ctx(1000, 1000)))[0]!.text;
    const large = textsOf(bindOn(automationOf([narrower]), ctx(4000, 4000)))[0]!.text;
    expect(large.position!.y / small.position!.y).toBeCloseTo(4, 1);
    expect(large.fontSize! / small.fontSize!).toBeCloseTo(4, 1);
    // 0.2 of the width over four 0.6-em glyphs.
    expect(small.fontSize).toBe(83.33);
    expect(textsOf(bindOn(automationOf([canvasText]), ctx(1000, 1000)))[0]!.text.fontSize).toBe(125);
  });

  it('a text anchored to the product scales with the product', () => {
    const under = textStep('t1', { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom', offsetX: 0, offsetY: 0.06, size: 0.5 }, 48);
    const narrow = textsOf(bindOn(automationOf([under]), ctx(1000, 1000, SUBJECT)))[0]!.text;
    const wide = textsOf(bindOn(automationOf([under]), ctx(1000, 1000, [{ ...SUBJECT[0]!, bbox: { x0: 0.1, y0: 0.2, x1: 0.9, y1: 0.6 } }])))[0]!.text;
    expect(wide.fontSize! / narrow.fontSize!).toBeCloseTo(2, 2);
  });

  it('on the photo it was recorded on, the recorded font and place are kept to the byte', () => {
    for (const [width, content, fontSize, roles] of [[1000, 'SALE', 48, []], [1600, 'New in', 37, []], [3000, 'm', 32, SUBJECT], [1200, 'Two\nlines', 61, SUBJECT]] as const) {
      const context = ctx(width, width, roles);
      const recorded = textStep('t1', { kind: 'literal' }, fontSize, { x: Math.round(width * 0.4), y: Math.round(width * 0.62) }, content);
      const steps = generalizeRecordedV1([recorded], new Map([[1, context]]));
      expect(steps[0]!.binding.kind).toBe('anchor');
      const bound = textsOf(bindOn(automationOf(steps), context))[0]!.text;
      expect(bound.fontSize).toBe(fontSize);
      // Main's place: the anchored box on the same reference, rounded.
      const binding = steps[0]!.binding as Extract<RecordedStepV1['binding'], { kind: 'anchor' }>;
      const reference = binding.of === 'canvas' ? { x: 0, y: 0, width, height: width } : { x: 0.3 * width, y: 0.2 * width, width: 0.4 * width, height: 0.4 * width };
      const placed = placeAnchoredV1(binding, reference);
      expect(bound.position).toEqual({ x: Math.round(placed.x), y: Math.round(placed.y) });
    }
  });

  it('a stored automation in main\'s shape reads and binds with its recorded font', () => {
    const context = ctx(1200, 1200, SUBJECT);
    const steps = generalizeRecordedV1([textStep('t1', { kind: 'literal' }, 48, { x: 520, y: 760 })], new Map([[1, context]]));
    const stored = JSON.parse(JSON.stringify({ ...automationOf(steps),
      compiled: { roleProgram: null, documentSteps: [{ stepId: 't1', step: steps[0]!.literal, binding: steps[0]!.binding }], cacheKey: 'b'.repeat(64) } }));
    const parsed = parseStoredRecordedAutomationV1(stored);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const atlas = recordedRoleAtlasFromMasksV1(1200, 1200, [{ id: 'whole-photo', alpha: new Uint8Array(1200 * 1200).fill(255), reliable: true }]);
    const binding = bindRecordedToPhotoV1(compileRecordedForReplayV1(parsed.automation), { sourceSha256: 'a'.repeat(64), atlas, context });
    expect(binding.held).toBe(false);
    expect(textsOf(binding)[0]!.text).toMatchObject({ fontSize: 48, content: 'SALE' });
  });

  it('a scaled font under the legible minimum holds; one over the editor maximum is capped', () => {
    const tiny = textsOf(bindOn(automationOf([canvasText]), ctx(60, 60)));
    expect(tiny).toEqual([]);
    expect((0.3 * 60) / 2.4).toBeLessThan(RECORDED_MIN_TEXT_PX);
    expect(bindOn(automationOf([canvasText]), ctx(60, 60)).preconditions).toContainEqual({ stepId: 't1', ok: false, reason: 'text-does-not-fit' });
    const huge = bindOn(automationOf([canvasText]), ctx(8000, 8000));
    expect(huge.held).toBe(false);
    expect(textsOf(huge)[0]!.text.fontSize).toBe(400);
  });
});

describe('Try on binds at the photo\'s own size (audit F2)', () => {
  const canvasText = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.3 }, 48);
  // A short label: 0.04 of the width is a 26.67 px font on a 1600 px photo but 2.67 px on the 160 px thumbnail.
  const smallText = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.04 }, 10);

  it('the thumbnail and the full photo get the same verdict', async () => {
    for (const automation of [automationOf([canvasText]), automationOf([smallText])]) {
      const full = await recordedReplayDraftPhotoV1(automation, { photoId: 'full', name: 'full', pixels: plainPixels(1600, 1600) }, { textPainter: recordingPainter().painter });
      const thumb = await recordedReplayDraftPhotoV1(automation, { photoId: 'thumb', name: 'thumb', pixels: plainPixels(160, 160), photoSize: { width: 1600, height: 1600 } },
        { textPainter: recordingPainter().painter });
      expect(full.steps[0]).toMatchObject({ ok: true });
      expect(thumb.steps[0]).toEqual(full.steps[0]);
    }
  });

  it('the thumbnail picture draws the full photo\'s text scaled down', async () => {
    const { painter, drawn } = recordingPainter();
    const thumb = await recordedReplayDraftPhotoV1(automationOf([canvasText]), { photoId: 'thumb', name: 'thumb', pixels: plainPixels(160, 160), photoSize: { width: 1600, height: 1600 } },
      { textPainter: painter });
    expect(thumb.after).not.toBeNull();
    // 0.3 × 1600 / 2.4 = 200 px on the photo, a tenth of it on the thumbnail; its top at 0.8 of the height.
    expect(drawn).toEqual([{ fontSize: 20, x: 56, y: 128 }]);
  });

  it('without the photo size, a thumbnail binds on its own pixels (the project run path is unchanged)', async () => {
    const { painter, drawn } = recordingPainter();
    await recordedReplayDraftPhotoV1(automationOf([canvasText]), { photoId: 'p', name: 'p', pixels: plainPixels(160, 160) }, { textPainter: painter });
    expect(drawn).toEqual([{ fontSize: 20, x: 56, y: 128 }]);
  });

  it('the renderer draws the same bytes when the photo size is the source size', async () => {
    const recipe = { id: 'r', name: 'r', description: 'r', loop: 'product-cleanup' as const, tags: [],
      steps: [{ type: 'add-text-layer' as const, text: { content: 'SALE', fontSize: 48, position: { x: 30, y: 40 } } }] };
    const source = plainPixels(200, 120);
    const plain = await renderRecordedDocumentStepsV1(source, recipe, ['t1'], { painter: recordingPainter().painter });
    const same = await renderRecordedDocumentStepsV1(source, recipe, ['t1'], { painter: recordingPainter().painter, photoSize: { width: 200, height: 120 } });
    expect(plain.status).toBe('rendered');
    expect(same).toEqual(plain);
  });
});

describe('document steps bind on the running canvas (audit F4)', () => {
  it('text added after a canvas resize lands where it was recorded', () => {
    // Recorded on a 1000×1000 photo: widen the canvas to 1500×1000 (anchored left), then add text at x=1300.
    const steps = generalizeRecordedV1([resizeStep('r1', 1500, 1000, 'left'), textStep('t1', { kind: 'literal' }, 40, { x: 1300, y: 480 })],
      new Map([[0, ctx(1000, 1000)], [1, ctx(1500, 1000)]]));
    expect(steps[0]!.binding).toMatchObject({ kind: 'relative-box', of: 'canvas', x1: 1.5 });
    expect(steps[1]!.binding).toMatchObject({ kind: 'anchor', of: 'canvas' });
    const binding = bindOn(automationOf(steps), ctx(1000, 1000));
    expect(binding.held).toBe(false);
    const bound = textsOf(binding)[0]!.text;
    expect(bound.fontSize).toBe(40);
    expect(Math.abs(bound.position!.x - 1300)).toBeLessThanOrEqual(1);
    expect(bound.position!.y).toBe(480);
    // On a photo twice the size, both scale together.
    const twice = textsOf(bindOn(automationOf(steps), ctx(2000, 2000)))[0]!.text;
    expect(twice.fontSize).toBe(80);
    expect(Math.abs(twice.position!.x - 2600)).toBeLessThanOrEqual(2);
  });

  it('a text anchored to the product after a resize follows the product onto the new canvas', () => {
    const before = ctx(1000, 1000, SUBJECT);
    // The canvas grows by 600 px on the left (anchored right): the product moves from 300..700 to 900..1300.
    const after = ctx(1600, 1000, [{ ...SUBJECT[0]!, bbox: { x0: 0.5625, y0: 0.2, x1: 0.8125, y1: 0.6 } }]);
    const steps = generalizeRecordedV1([resizeStep('r1', 1600, 1000, 'right'), textStep('t1', { kind: 'literal' }, 30, { x: 1240, y: 640 })],
      new Map([[0, before], [1, after]]));
    expect(steps[1]!.binding).toMatchObject({ kind: 'anchor', of: { role: 'subject' } });
    const bound = textsOf(bindOn(automationOf(steps), before))[0]!.text;
    expect(bound.fontSize).toBe(30);
    expect(Math.abs(bound.position!.x - 1240)).toBeLessThanOrEqual(1);
    expect(Math.abs(bound.position!.y - 640)).toBeLessThanOrEqual(1);
  });

  it('fit is checked on the resized canvas: text past the old edge but on the new canvas is not held', () => {
    // The product sits at the right edge of a 1000 px photo; the canvas widens to 1500 (anchored left) and the
    // label goes just right of the product, past the old edge.
    const before = ctx(1000, 1000, [{ ...SUBJECT[0]!, bbox: { x0: 0.55, y0: 0.2, x1: 0.95, y1: 0.6 } }]);
    const after = ctx(1500, 1000, [{ ...SUBJECT[0]!, bbox: { x0: 550 / 1500, y0: 0.2, x1: 950 / 1500, y1: 0.6 } }]);
    const steps = generalizeRecordedV1([resizeStep('r1', 1500, 1000, 'left'), textStep('t1', { kind: 'literal' }, 30, { x: 1000, y: 380 })],
      new Map([[0, before], [1, after]]));
    expect(steps[1]!.binding).toMatchObject({ kind: 'anchor', of: { role: 'subject' } });
    const binding = bindOn(automationOf(steps), before);
    expect(binding.preconditions).toEqual([{ stepId: 'r1', ok: true, reason: null }, { stepId: 't1', ok: true, reason: null }]);
    expect(Math.abs(textsOf(binding)[0]!.text.position!.x - 1000)).toBeLessThanOrEqual(1);
  });

  it('after the role tier frames the photo, canvas text binds on the frame\'s output', () => {
    const frame = { kind: 'frame', width: 2000, height: 2000, square: true, margin: 0.08, marginPixels: null, subject: { role: 'subject' }, padding: 'auto' };
    const framed = { id: 'f1', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame,
      binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
    const text = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.3 }, 48);
    const atlas = recordedRoleAtlasFromMasksV1(100, 100, [
      { id: 'subject', alpha: Uint8Array.from({ length: 10_000 }, (_, i) => (i % 100 >= 30 && i % 100 < 70 && i >= 2000 && i < 6000 ? 255 : 0)), reliable: true },
    ]);
    const binding = bindRecordedToPhotoV1(compileRecordedV1(automationOf([framed, text])), { sourceSha256: 'a'.repeat(64), atlas, context: ctx(1000, 1000, SUBJECT) });
    expect(binding.layerProgram?.reframe).toMatchObject({ kind: 'frame', width: 2000, height: 2000 });
    // 0.3 of the 2000 px output, not of the 1000 px source; its top at 0.8 of the output's height.
    expect(textsOf(binding)[0]!.text).toEqual({ content: 'SALE', fontSize: 250, position: { x: 700, y: 1600 } });
  });
});

describe('review round 1', () => {
  it('F1: every recording keeps its font to the byte on its own size (same width product as the generalizer)', () => {
    const changed: string[] = [];
    for (const width of [640, 800, 1000, 1200, 1600, 2000, 3000, 4000]) {
      for (const content of ['m', 'NEW', 'SALE', 'New in', 'Summer sale', 'Free delivery']) {
        for (let fontSize = 10; fontSize <= 120; fontSize += 1) {
          const context = ctx(width, width);
          const recorded = textStep('t1', { kind: 'literal' }, fontSize, { x: Math.round(width * 0.05), y: Math.round(width * 0.6) }, content);
          const steps = generalizeRecordedV1([recorded], new Map([[1, context]]));
          if (steps[0]!.binding.kind !== 'anchor') continue;
          const bound = textsOf(bindOn(automationOf(steps), context))[0]?.text;
          if (bound && bound.fontSize !== fontSize) changed.push(`${String(width)} ${content} ${String(fontSize)} -> ${String(bound.fontSize)}`);
        }
      }
    }
    expect(changed).toEqual([]);
  });

  it('F2: with the photo size, the renderer judges fit on the photo, not on the rounded thumbnail', async () => {
    // Ink is the text's box plus a fringe (the page painter measures a 1 px one).
    const painterWith = (fringe: number): RecordedTextPainterV1 => ({
      fontReady: () => true,
      inkBounds: (text) => ({ left: text.x - fringe, top: text.y - fringe, right: text.x + text.content.length * text.fontSize * 0.6 + fringe, bottom: text.y + text.fontSize + fringe }),
      paint: (text, width, height) => {
        const out = new Uint8Array(width * height * 4);
        out.set([0, 0, 0, 255], (Math.min(height - 1, Math.round(text.y)) * width + Math.min(width - 1, Math.round(text.x))) * 4);
        return out;
      },
    });
    const recipeAt = (x: number, y: number, fontSize: number) => ({ id: 'r', name: 'r', description: 'r', loop: 'product-cleanup' as const, tags: [],
      steps: [{ type: 'add-text-layer' as const, text: { content: 'SALE', fontSize, position: { x, y } } }] });
    const judge = async (recipe: ReturnType<typeof recipeAt>, photo: number, painter: RecordedTextPainterV1) => {
      const full = await renderRecordedDocumentStepsV1(plainPixels(photo, photo), recipe, ['t1'], { painter });
      const thumb = await renderRecordedDocumentStepsV1(plainPixels(160, 160), recipe, ['t1'], { painter, photoSize: { width: photo, height: photo } });
      return [full.status, thumb.status];
    };
    // Fits on the 4000 px photo; on the thumbnail its place rounds to 0 and the fringe falls off the edge.
    expect(await judge(recipeAt(12, 12, 100), 4000, painterWith(1))).toEqual(['rendered', 'rendered']);
    // 397 px wide at x = 1204 overflows the 1600 px photo by 1 px; on the thumbnail x rounds down to 120 and fits.
    expect(await judge(recipeAt(1204, 800, 397 / 2.4), 1600, painterWith(0))).toEqual(['held', 'held']);
  });

  it('F3: a font capped at the editor maximum is placed by its capped width', () => {
    const centred = textStep('t1', { kind: 'anchor', of: 'canvas', anchor: 'bottom', offsetX: 0, offsetY: -0.2, size: 0.3 }, 48);
    const text = textsOf(bindOn(automationOf([centred]), ctx(8000, 8000)))[0]!.text;
    expect(text.fontSize).toBe(400);
    // 4 × 400 × 0.6 = 960 px wide, centred on 4000.
    expect(text.position).toEqual({ x: 3520, y: 6400 });
  });

  it('F4: a stored automation steered to a corner (main wrote it) keeps its recorded font and binds', () => {
    const subject: Roles = [{ role: 'subject', instances: 1, bbox: { x0: 0.35, y0: 0.25, x1: 0.65, y1: 0.65 }, area: 0.12, confidence: 1 }];
    const context = ctx(1000, 1000, subject);
    const steps = generalizeRecordedV1([textStep('t1', { kind: 'literal' }, 48, { x: 442, y: 680 })], new Map([[1, context]]));
    expect(steps[0]!.binding).toMatchObject({ kind: 'anchor', of: { role: 'subject' }, size: 0.384 });
    const steer = 'always keep the logo at the bottom right';
    const constraints = parseRecordedSteerV1(steer, steps).constraints;
    expect(constraints).toContainEqual({ kind: 'pin', stepId: 't1', binding: { kind: 'anchor', of: 'canvas', anchor: 'bottom-right', offsetX: -0.04, offsetY: -0.14, size: 0.384 } });
    const stored = JSON.parse(JSON.stringify({ ...automationOf(steps), steer: { text: steer, history: [] }, constraints }));
    const parsed = parseStoredRecordedAutomationV1(stored);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const atlas = recordedRoleAtlasFromMasksV1(1000, 1000, [{ id: 'whole-photo', alpha: new Uint8Array(1_000_000).fill(255), reliable: true }]);
    const binding = bindRecordedToPhotoV1(compileRecordedForReplayV1(parsed.automation), { sourceSha256: 'a'.repeat(64), atlas, context });
    expect(binding.held).toBe(false);
    expect(textsOf(binding)[0]!.text.fontSize).toBe(48);
    // The pinned plan says which text steps a steering pin placed; the bare compile has none.
    expect(applyConstraintsV1(compileRecordedV1(parsed.automation), constraints).pinnedTextStepIds).toEqual(['t1']);
  });
});

describe('review round 2', () => {
  it('R2-1: a small text on a large photo is drawn on the thumbnail, not held as painting nothing', async () => {
    // Paints one pixel at the drawn text's rounded place; ink is its box on whatever size it is measured.
    const painter: RecordedTextPainterV1 = {
      fontReady: () => true,
      inkBounds: (text) => ({ left: text.x, top: text.y, right: text.x + text.content.length * text.fontSize * 0.6, bottom: text.y + text.fontSize }),
      paint: (text, width, height) => {
        const out = new Uint8Array(width * height * 4);
        out.set([0, 0, 0, 255], (Math.min(height - 1, Math.round(text.y)) * width + Math.min(width - 1, Math.round(text.x))) * 4);
        return out;
      },
    };
    const recipe = { id: 'r', name: 'r', description: 'r', loop: 'product-cleanup' as const, tags: [],
      steps: [{ type: 'add-text-layer' as const, text: { content: 'SALE', fontSize: 16, position: { x: 2980, y: 2000 } } }] };
    const thumb = { width: 160, height: 107, data: plainPixels(160, 107).data };
    const full = await renderRecordedDocumentStepsV1(plainPixels(6000, 4000), recipe, ['t1'], { painter });
    const small = await renderRecordedDocumentStepsV1(thumb, recipe, ['t1'], { painter, photoSize: { width: 6000, height: 4000 } });
    expect([full.status, small.status]).toEqual(['rendered', 'rendered']);
  });
});
