import { describe, expect, it } from 'vitest';

import { CUSTOM_PRESET_LIST, type OpPreset } from '@/engine/ops/presets';
import type { PartAtlas, PartAtlasPartMeta } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  digestLookPresetSnapshotV1,
  LOOK_PRESET_OP_ENGINE_VERSION,
  LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION,
  materializeLookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import {
  attachHistoryRecordedWitnessV1,
  bindHistoryRecipeMintWitnessPlanV1,
  consumeHistoryRecipeMintWitnessV1,
  createExactHistoryRecipeMintWitnessV1,
  recordedAddTextPayloadV1,
  recordedPaintTracePayloadV1,
  recordedSelectionPayloadV1,
  type HistoryRecipeMintProducerV1,
  type RecordedWitnessPayloadV1,
} from '@/lib/automation/recipe/historyRecipeMintWitness';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { createBlankDocument } from '@/model/Document';
import type { Command } from '@/state/history';
import { RECORDED_HOLD_REASON_COPY } from './recordedAutomationCopy';
import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { canonicalRecordedAutomationJsonV1, importRecordedAutomationFileV1, parseStoredRecordedAutomationV1 } from './recordedAutomationValidation';
import { isRecordedLookMissing, resolveRecordedLookPreset } from './recordedEffectRender';
import { recordedFromHistoryV1 } from './recordedFromHistory';

const storeLooks = (looks: readonly OpPreset[]) => localStorage.setItem(CUSTOM_PRESET_LIST.key, JSON.stringify(looks));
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


function plain(label: string): Command {
  return { label, do: () => undefined, undo: () => undefined };
}

function minted(label: string, step: AutomationRecipeStep, producer: HistoryRecipeMintProducerV1, supersedesKey: string | null = null): Command {
  const command = plain(label);
  const before = createBlankDocument(2, 2);
  const witness = createExactHistoryRecipeMintWitnessV1(step, { parentRecipeDigest: null, parentRecipeId: null, producer, stepIndex: null, supersedesKey }, before);
  const after = { ...before, revision: before.revision + 1 };
  bindHistoryRecipeMintWitnessPlanV1(witness, before, after);
  command.recipeMintWitness = consumeHistoryRecipeMintWitnessV1(witness, before, after, command) ?? undefined;
  return command;
}

function recorded(label: string, payload: RecordedWitnessPayloadV1 | null): Command {
  const command = plain(label);
  attachHistoryRecordedWitnessV1(command, payload, createBlankDocument(2, 2), createBlankDocument(2, 2));
  return command;
}

function brighten(value: number, key = 'effect-1'): Command {
  return minted('Brightness/Contrast', { type: 'minted-adjustment-add', op: 'brightness-contrast', scope: 'layer', params: { brightness: value } }, 'operator-add-adjustment', key);
}

function automationOf(steps: readonly RecordedStepV1[]): RecordedAutomationV1 {
  return { schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps };
}

const atlas = syntheticAtlas(128, { subject: [[32, 32, 96, 96]] });
const withSubjectSelected: RecordedStepContextV1 = buildRecordedStepContextV1(syntheticDocument(128), syntheticSelection(128, [[32, 32, 96, 96]]), atlas);
const nothingSelected: RecordedStepContextV1 = buildRecordedStepContextV1(syntheticDocument(128), null, atlas);
const all = (stack: readonly Command[]) => ({ startIndex: 0, endIndex: stack.length - 1 });

describe('recordedFromHistoryV1', () => {
  it('folds "select the product, then brighten it" into one role-layer step on the product', () => {
    const stack = [
      recorded('Select subject', recordedSelectionPayloadV1('Select subject', 'replace', { x: 32, y: 32, w: 64, h: 64 }, 128, 128, undefined)),
      brighten(0.4),
    ];
    const result = recordedFromHistoryV1(stack, all(stack), new Map([[0, nothingSelected], [1, withSubjectSelected]]));
    expect(result.unrecorded).toEqual([]);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({
      id: 's1',
      kind: 'role-layer',
      from: { historyIndex: 1, producer: 'operator-add-adjustment' },
      binding: { kind: 'role', where: { role: 'subject' } },
      literal: { kind: 'adjust', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
      status: 'decided',
    });
    expect(result.steps[0]?.say).toBe('Brightness contrast on the product');
    expect(parseStoredRecordedAutomationV1(automationOf(result.steps)).ok).toBe(true);
  });

  it('keeps only the last value of a tuning run, like mintHistoryRecipeV1', () => {
    const stack = [brighten(0.1), brighten(0.2), brighten(0.35)];
    const contexts = new Map([[0, nothingSelected], [1, nothingSelected], [2, nothingSelected]]);
    const result = recordedFromHistoryV1(stack, all(stack), contexts);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0]).toMatchObject({ from: { historyIndex: 2 }, literal: { node: { params: { brightness: 0.35 } } }, binding: { kind: 'role', where: { role: 'full-frame' } } });
    const mint = mintHistoryRecipeV1(stack, all(stack), { name: 'x', description: '' });
    expect(mint.stepCount).toBe(result.steps.length);
  });

  it('names the size of a filter that stays the same number of pixels on every photo', () => {
    const blur = minted('Gaussian Blur', { type: 'minted-effect-add', op: 'gaussian-blur', scope: 'layer', params: { stdDevX: 24, stdDevY: 24 } }, 'operator-add-effect');
    const { steps } = recordedFromHistoryV1([blur, brighten(0.2)], { startIndex: 0, endIndex: 1 }, new Map([[0, nothingSelected], [1, nothingSelected]]));
    expect(steps.map(({ say }) => /\b24 px\b/.test(say))).toEqual([true, false]);
  });

  it('keeps paint strokes as "can\'t be repeated" (D11) and lists commands with no witness', () => {
    const stack = [
      recorded('Brush stroke', recordedPaintTracePayloadV1(null, { x: 0, y: 0, w: 10, h: 10 }, 128, 128)),
      plain('Liquify'),
    ];
    const result = recordedFromHistoryV1(stack, all(stack), new Map());
    expect(result.steps).toEqual([{
      id: 's1', say: RECORDED_HOLD_REASON_COPY['cannot-repeat'], from: { historyIndex: 0, producer: 'operator-paint-trace' }, kind: 'document',
      literal: { type: 'operator-note', note: RECORDED_HOLD_REASON_COPY['cannot-repeat'] }, binding: { kind: 'literal' }, status: 'cannot-repeat',
    }]);
    expect(result.unrecorded).toEqual([{ historyIndex: 1, label: 'Liquify' }]);
  });

  it('records added text as a document step placed relative to the product', () => {
    const stack = [recorded('Add text', recordedAddTextPayloadV1('SALE', { fontSize: 8, align: 'justify', color: '#ffffff' }, { x: 56, y: 100 }, 128, 128))];
    const result = recordedFromHistoryV1(stack, all(stack), new Map([[0, nothingSelected]]));
    expect(result.steps[0]).toMatchObject({
      kind: 'document', say: 'Add text "SALE"',
      literal: { type: 'add-text-layer', text: { content: 'SALE', fontSize: 8, color: '#ffffff', position: { x: 56, y: 100 } } },
      binding: { kind: 'anchor', of: { role: 'subject' }, anchor: 'bottom' },
    });
    expect('align' in (result.steps[0]!.literal as { text: object }).text).toBe(false);
    expect(parseStoredRecordedAutomationV1(automationOf(result.steps)).ok).toBe(true);
  });

  it('records a crop and a canvas size set by hand as steps of their own, saved as they were made', () => {
    const crop = { x: 32, y: 16, width: 64, height: 80, angle: 0.1, of: { width: 128, height: 128 } };
    const canvas = { width: 80, height: 80, of: { width: 64, height: 80 }, anchor: 'left', asked: { width: { share: 1 }, height: { share: 1 }, shape: [1, 1], fill: 'edge' } } as const;
    const stack = [brighten(0.4), recorded('Crop', { kind: 'crop', ...crop }), recorded('Canvas size', { kind: 'resize-canvas', ...canvas })];
    const result = recordedFromHistoryV1(stack, all(stack), new Map([[0, nothingSelected], [1, nothingSelected], [2, nothingSelected]]));
    expect(result.unrecorded).toEqual([]);
    expect(result.steps[1]).toMatchObject({ kind: 'crop', say: 'Straighten and crop to 4:5', literal: crop, status: 'decided' });
    expect(result.steps[2]).toMatchObject({ kind: 'canvas', say: 'Extend the canvas to a square', literal: canvas, status: 'decided' });
    const saved = parseStoredRecordedAutomationV1(JSON.parse(canonicalRecordedAutomationJsonV1(automationOf(result.steps))!));
    expect(saved.ok && saved.automation.steps).toEqual(result.steps);
  });

  it('repeats a canvas size from the canvas before it: a smaller one is a crop, a larger one keeps its room', () => {
    const of = { width: 64, height: 128 }, size = { kind: 'resize-canvas', width: 64, height: 64, anchor: 'bottom', of } as const;
    const stack = [recorded('Canvas size', size), recorded('Canvas size', { ...size, width: 96, height: 128, anchor: 'left' })];
    const seen = buildRecordedStepContextV1(syntheticDocument(128), null, null);
    const { steps } = recordedFromHistoryV1(stack, all(stack), new Map([[0, seen], [1, seen]]));
    expect(steps[0]).toMatchObject({ kind: 'crop', say: 'Crop to a square', literal: { x: 0, y: 64, width: 64, height: 64, of } });
    expect(steps[1]).toMatchObject({ kind: 'document', binding: { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 1.5, y1: 1 } });
  });

  it('refuses a bad range and ignores a forged witness', () => {
    const forged = plain('Forged');
    forged.recipeMintWitness = Object.freeze({}) as never;
    expect(recordedFromHistoryV1([forged], { startIndex: 0, endIndex: 3 }, new Map()).steps).toEqual([]);
    expect(recordedFromHistoryV1([forged], all([forged]), new Map()).unrecorded).toEqual([{ historyIndex: 0, label: 'Forged' }]);
  });

  it('carries a copy of a recorded Look so deleted, edited or imported steps still use it, and uses the stored Look only if unchanged', () => {
    const custom: OpPreset = {
      id: 'custom-warm-studio',
      label: 'Warm Studio',
      nodes: [
        { type: 'exposure', params: { exposure: 0.25, blackLevel: 0 }, opacity: 0.8 },
        { type: 'color-temperature', params: { temperature: 0.2, tint: 0.05 } },
      ],
    };
    storeLooks([custom]);
    try {
      const stack = [minted('Apply Warm Studio', { type: 'apply-look-preset', presetId: custom.id }, 'operator-apply-look')];
      const result = recordedFromHistoryV1(stack, all(stack), new Map([[0, nothingSelected]]));
      expect(result.steps).toHaveLength(1);
      const step = result.steps[0]!;
      expect(step.kind).toBe('document');
      if (step.kind !== 'document' || step.literal.type !== 'apply-look-preset') throw new Error('Expected Look step');
      expect(step.say).toBe('Apply Warm Studio');
      expect(step.look?.preset).toEqual({
        name: 'Warm Studio',
        nodes: [
          { type: 'exposure', params: { exposure: 0.25, blackLevel: 0 }, opacity: 0.8 },
          { type: 'color-temperature', params: { temperature: 0.2, tint: 0.05 } },
        ],
      });
      const json = canonicalRecordedAutomationJsonV1(automationOf(result.steps))!;
      expect(parseStoredRecordedAutomationV1(JSON.parse(json)).ok).toBe(true);
      const imported = importRecordedAutomationFileV1(json);
      expect(imported.status).toBe('imported');

      // Stored Look still matches -> uses the stored Look.
      expect(resolveRecordedLookPreset(custom.id, step.look)).toEqual(custom);
      expect(isRecordedLookMissing(step.literal, step.look)).toBe(false);

      // Stored Look edited under the same id -> uses the carried copy, not the changed stored one.
      storeLooks([{ ...custom, nodes: [{ type: 'exposure', params: { exposure: -0.9, blackLevel: 0 } }] }]);
      expect(resolveRecordedLookPreset(custom.id, step.look)?.nodes).toEqual(custom.nodes);

      // Stored Look deleted (or moved to another device) -> still resolves from the carried copy.
      storeLooks([]);
      expect(isRecordedLookMissing(step.literal, step.look)).toBe(false);
      expect(resolveRecordedLookPreset(custom.id, step.look)).toEqual(custom);
    } finally {
      storeLooks([]);
    }
  });

  it('does not attach look.preset to an agent-portable-look step that already carries a snapshot', async () => {
    const custom: OpPreset = {
      id: 'custom-portable-look',
      label: 'Portable Studio',
      nodes: [{ type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } }],
    };
    storeLooks([custom]);
    try {
      const snapshot = materializeLookPresetSnapshotV1({
        schemaVersion: LOOK_PRESET_SNAPSHOT_SCHEMA_VERSION,
        opEngineVersion: LOOK_PRESET_OP_ENGINE_VERSION,
        id: custom.id,
        label: custom.label,
        nodes: [{ type: 'exposure', params: { exposure: 0.2, blackLevel: 0 }, opacity: 1, enabled: true }],
      });
      const snapshotDigest = await digestLookPresetSnapshotV1(snapshot);
      const stack = [minted('Apply Portable Studio', { type: 'apply-look-preset', presetId: custom.id, snapshot, snapshotDigest }, 'agent-portable-look')];
      const result = recordedFromHistoryV1(stack, all(stack), new Map([[0, nothingSelected]]));
      expect(result.steps).toHaveLength(1);
      const step = result.steps[0]!;
      expect(step.kind).toBe('document');
      if (step.kind !== 'document') throw new Error('Expected document step');
      expect(step.look).toBeUndefined();
      const json = canonicalRecordedAutomationJsonV1(automationOf(result.steps));
      expect(json).not.toBeNull();
      expect(parseStoredRecordedAutomationV1(JSON.parse(json!)).ok).toBe(true);
    } finally {
      storeLooks([]);
    }
  });
});
