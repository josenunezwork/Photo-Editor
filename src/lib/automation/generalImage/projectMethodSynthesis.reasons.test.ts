import { describe, expect, it } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto } from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import { prepareProjectRoleSample, runProjectRoleMethodPhoto, synthesizeProjectRoleMethod } from './projectMethodSynthesis';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from './roleProgramTypes';
import { RECORDED_HOLD_REASON_COPY } from '@/lib/automation/recorded/recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { toProjectRoleMethodProgram } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';
import { PROJECT_ROLE_METHOD_COPY } from '@/ui/projects/project-methods-lazy/projectRoleMethodCopy';

type Px = readonly [number, number, number];

function canvas(width: number, height: number, rects: readonly Readonly<[number, number, number, number, Px]>[], bg: Px = [244, 244, 244]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([...bg, 255], i * 4);
  for (const [x0, y0, x1, y1, color] of rects) {
    for (let y = Math.max(0, Math.round(y0 * height)); y < Math.min(height, Math.round(y1 * height)); y++) {
      for (let x = Math.max(0, Math.round(x0 * width)); x < Math.min(width, Math.round(x1 * width)); x++) {
        data.set([...color, 255], (y * width + x) * 4);
      }
    }
  }
  return { width, height, data };
}

function thumb(src: Raster, edge = 160): Raster {
  const scale = Math.min(1, edge / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * src.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * src.width) / w));
      const y0 = Math.floor((y * src.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * src.height) / h));
      const sum = [0, 0, 0, 0];
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) for (let c = 0; c < 4; c++) sum[c]! += src.data[(yy * src.width + xx) * 4 + c]!;
      const n = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / n);
    }
  }
  return { width: w, height: h, data: out };
}

const PRODUCT: Px = [40, 70, 130];
const brighten: RecordedStepV1 = {
  id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
  literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
  binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
} as unknown as RecordedStepV1;
const ONE_PRODUCT: RecordedConstraintV1 = { kind: 'hold-if', role: 'subject', count: 'more-than-one' };
const automation = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): RecordedAutomationV1 => ({
  schema: 'recorded-automation-v1', id: 'a', name: 'T', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps,
});
const boxStep = (id: string, of: unknown, x0: number, y0: number, x1: number, y1: number) => ({
  ...brighten, id, literal: { ...brighten.literal, id }, binding: { kind: 'relative-box', of, x0, y0, x1, y1 },
}) as unknown as RecordedStepV1;

function programWithWhere(where: RoleMatteExpr, protect?: RoleMatteExpr): RoleProgram {
  const base = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation([brighten])))!;
  const layer: RoleLayer = {
    id: 'l1', kind: 'adjust', intent: 'Brighten.', where, ...(protect ? { protect } : {}),
    node: { type: 'brightness-contrast', params: { brightness: 0.4 } },
  };
  return { ...base, pre: [layer], post: [] };
}

describe('projectMethodSynthesis recorded hold reasons (audit F8)', () => {
  it('words a two-product photo under "Only photos with one product" as more than one product, not missing outline', async () => {
    const two = canvas(960, 960, [
      [0.08, 0.18, 0.44, 0.82, PRODUCT],
      [0.64, 0.44, 0.88, 0.78, [150, 40, 40]],
    ]);
    const auto = automation([brighten], [ONE_PRODUCT]);
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
    const tryOn = await recordedReplayDraftPhotoV1(auto, { photoId: 'p', name: 'p', pixels: thumb(two) });
    expect(tryOn.steps[0]!.reason).toBe('Has more than one product');
    const run = await runRoleProgramPhoto({ photoId: 'p', source: two, template: program, strictProjectMethod: true, peopleChecked: 'clear' });
    expect(run.verdict.doubts.map(d => d.note)).toContain('Required role "subject" could not be grounded on this photo.');
    const role = await prepareProjectRoleSample(program, { photoId: 'p', source: two, peopleChecked: 'clear' });
    expect(role.raster).toBeNull();
    expect(role.confidence.tier).toBe('escalate');
    expect(role.confidence.reasons).toEqual(['more-than-one-product']);
    const sentence = PROJECT_ROLE_METHOD_COPY.reasons(role.confidence.reasons);
    expect(sentence).toBe(`${RECORDED_HOLD_REASON_COPY['more-than-one-product']}.`);
    expect(sentence).toMatch(/more than one product/i);
    expect(sentence).not.toMatch(/outline/i);
  });

  it('words a two-product photo on a backdrop-only edit under "Only photos with one product" as more than one product', async () => {
    const two = canvas(240, 240, [
      [0.08, 0.3, 0.4, 0.7, PRODUCT],
      [0.6, 0.3, 0.92, 0.7, [150, 40, 40]],
    ]);
    const base = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation([brighten], [ONE_PRODUCT])))!;
    const backdropOnly: RoleProgram = {
      ...base,
      pre: [{ ...base.pre[0]!, where: { role: 'full-frame' } }],
    };
    const role = await prepareProjectRoleSample(backdropOnly, { photoId: 'two-bg', source: two, peopleChecked: 'clear' });
    expect(role.raster).toBeNull();
    expect(role.confidence.reasons).toEqual(['more-than-one-product']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(role.confidence.reasons)).toBe(`${RECORDED_HOLD_REASON_COPY['more-than-one-product']}.`);
  });

  it('words a box falling outside the canvas as place-outside, not missing outline', async () => {
    const edgeProduct = canvas(128, 128, [[0.72, 0.25, 0.96, 0.75, PRODUCT]]);
    const auto = automation([boxStep('b1', { role: 'subject' }, 0.5, 0.25, 1.5, 0.75)]);
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(auto))!;
    const role = await prepareProjectRoleSample(program, { photoId: 'outside', source: edgeProduct, peopleChecked: 'clear' });
    expect(role.raster).toBeNull();
    expect(role.confidence.tier).toBe('escalate');
    expect(role.confidence.reasons).toEqual(['place-outside']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(role.confidence.reasons)).toBe(`${RECORDED_HOLD_REASON_COPY['box-outside']}.`);
  });

  it('words a box too small to cover a pixel as place-too-small, not missing outline', async () => {
    const one = canvas(128, 128, [[0.25, 0.25, 0.75, 0.75, PRODUCT]]);
    const program = programWithWhere({ box: { x0: 0.5, y0: 0.1, x1: 0.5 + 0.3 / 128, y1: 0.9 } });
    const role = await prepareProjectRoleSample(program, { photoId: 'thin', source: one, peopleChecked: 'clear' });
    expect(role.raster).toBeNull();
    expect(role.confidence.tier).toBe('escalate');
    expect(role.confidence.reasons).toEqual(['place-too-small']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(role.confidence.reasons)).toBe(`${RECORDED_HOLD_REASON_COPY['box-too-thin']}.`);
  });

  it('keeps missing outline on blank photos and unplaceable part-box holds', async () => {
    const blank = canvas(128, 128, []);
    const program = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation([brighten], [ONE_PRODUCT])))!;
    const missing = await prepareProjectRoleSample(program, { photoId: 'blank', source: blank, peopleChecked: 'clear' });
    expect(missing.raster).toBeNull();
    expect(missing.confidence.reasons).toContain('required-role-missing');
    expect(missing.confidence.reasons).not.toContain('more-than-one-product');
    expect(PROJECT_ROLE_METHOD_COPY.reasons(missing.confidence.reasons)).toBe("Couldn't find the product's outline.");

    const one = canvas(128, 128, [[0.25, 0.25, 0.75, 0.75, PRODUCT]]);
    const unplaceableProtect = programWithWhere({ role: 'subject' }, { box: { x0: 0, y0: 0, x1: 1, y1: 0.5 }, of: { role: 'corner-marks' } });
    const heldProtect = await prepareProjectRoleSample(unplaceableProtect, { photoId: 'protect-box', source: one, peopleChecked: 'clear' });
    expect(heldProtect.raster).toBeNull();
    expect(heldProtect.confidence.reasons).toEqual(['required-role-missing']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(heldProtect.confidence.reasons)).toBe("Couldn't find the product's outline.");
  });

  it('keeps ambiguous non-subject roles (corner-marks) on required-role-missing, not more-than-one-product', async () => {
    const photo = canvas(200, 200, [
      [0.25, 0.2, 0.72, 0.78, PRODUCT],
      [0.03, 0.03, 0.18, 0.1, [24, 40, 125]],
      [0.78, 0.88, 0.96, 0.96, [24, 40, 125]],
    ]);
    const framing = buildCatalogueFramingRoleProgram({ name: 'Square', width: 240, height: 240, margin: 0.08, removeCornerMarks: true });
    const singleMark: RoleProgram = {
      ...framing,
      pre: [{ ...framing.pre[0]!, where: { union: [{ role: 'corner-marks', selection: 'one' }, { role: 'learned-brand-marks' }] } }],
      post: [],
    };
    const defaults = createFallbackCataloguePorts();
    const held = await prepareProjectRoleSample(singleMark, { photoId: 'two-marks', source: photo, peopleChecked: 'clear', ports: defaults });
    expect(held.raster).toBeNull();
    expect(held.confidence.reasons).toEqual(['required-role-missing']);
    expect(held.confidence.reasons).not.toContain('more-than-one-product');
  });

  it('keeps both distinct reasons when a two-product photo also has a box outside the canvas', async () => {
    const two = canvas(240, 240, [
      [0.08, 0.3, 0.4, 0.7, PRODUCT],
      [0.6, 0.3, 0.92, 0.7, [150, 40, 40]],
    ]);
    const base = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation([brighten], [ONE_PRODUCT])))!;
    const combined: RoleProgram = {
      ...base,
      pre: [
        base.pre[0]!,
        { id: 'b1', kind: 'adjust', intent: 'Outside box.', where: { box: { x0: 0.8, y0: 0.2, x1: 1.4, y1: 0.8 } },
          node: { type: 'brightness-contrast', params: { brightness: 0.2 } } },
      ],
    };
    const held = await prepareProjectRoleSample(combined, { photoId: 'two-and-outside', source: two, peopleChecked: 'clear' });
    expect(held.raster).toBeNull();
    expect(held.confidence.reasons).toEqual(['more-than-one-product', 'place-outside']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(held.confidence.reasons)).toBe(
      `${RECORDED_HOLD_REASON_COPY['more-than-one-product']}. ${RECORDED_HOLD_REASON_COPY['box-outside']}.`,
    );
  });

  it('words a two-product photo on a framed automation and through runProjectRoleMethodPhoto as more than one product', async () => {
    const one = canvas(240, 240, [[0.25, 0.2, 0.75, 0.8, PRODUCT]]);
    const two = canvas(240, 240, [
      [0.08, 0.3, 0.4, 0.7, PRODUCT],
      [0.6, 0.3, 0.92, 0.7, [150, 40, 40]],
    ]);
    const base = toProjectRoleMethodProgram(compileRecordedForReplayV1(automation([brighten], [ONE_PRODUCT])))!;
    const framed: RoleProgram = {
      ...base,
      reframe: { kind: 'frame', width: 240, height: 240, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255], subject: { role: 'subject' } },
    };
    const sample = await prepareProjectRoleSample(framed, { photoId: 's1', source: one, peopleChecked: 'clear' });
    expect(sample.raster).not.toBeNull();
    const method = (await synthesizeProjectRoleMethod(framed, [sample]))!;
    expect(method).not.toBeNull();
    const held = await runProjectRoleMethodPhoto(method, { photoId: 'two-framed', source: two, peopleChecked: 'clear' });
    expect(held.raster).toBeNull();
    expect(held.confidence.reasons).toEqual(['more-than-one-product']);
    expect(PROJECT_ROLE_METHOD_COPY.reasons(held.confidence.reasons)).toBe(`${RECORDED_HOLD_REASON_COPY['more-than-one-product']}.`);
  });
});
