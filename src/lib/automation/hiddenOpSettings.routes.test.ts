import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  createAdjustmentNode, getOpDefinition, OP_DEFINITIONS, opUsesSeed, opVersionedParams, type OpDefinition,
} from '@/engine/ops/registry';
import { instantiateOpPresetNodes, loadCustomPresets } from '@/engine/ops/presets';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { parseEffects } from '@/lib/project/gimpshop';
import { captureLookPreset } from '@/lib/effect/lookPresetCapture';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { AGENT_ADJUSTMENT_OPS_V1, parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import { LAYER_PROGRAM_ADJUST_PARAM_RULES, type LayerProgramAdjustOp } from '@/lib/automation/generalImage/layerProgramContract';
import { isCpuAdjustmentOp } from '@/lib/automation/generalImage/cpuAdjustmentOps';
import { applyAdjustmentNodeToRaster } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { AdjustmentNodeValue, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { validateLookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { validateAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import { runAutomationRecipe } from '@/lib/automation/recipe/runtime';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';
import { planRecordedReplayV1 } from '@/lib/automation/recorded/recordedReplay';
import { buildRecordedStepContextV1 } from '@/lib/automation/recorded/recordedStepContext';
import { deriveProjectLookRehearsalDocumentV1 } from '@/lib/automation/agent/project/agentProjectRehearsal';
import { compileAskSetDocument, type KeptAskLook } from '@/ui/automation/agentRun/creative/partner/askSetLook';
import { createBlankDocument } from '@/model/Document';
import type { Compositor } from '@/engine/Compositor';
import { applyAskSetFullSizeToActiveDocument } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';

/**
 * Hidden versioned settings (`OpDefinition.versionedParams`, today edge-safe Sharpen and Clarity, top-based Lens Flare and Lens Correction Y Shift, channel-bound Selective Color, smooth-range Hue-Saturation, smooth-shift Glitch and Scanlines, smooth Motion and Radial Blur taps, even Film Grain, Ripple and Waves mirrored at the frame, Comic's brightness steps, Shadows-Highlights that stops at edges, and Smooth Skin that reads redness as blood) select an op's newer
 * rule. Each route that stores and replays a node must keep them, or a saved edit silently renders with the older
 * rule; AI providers must never be able to set them. Every op that declares one runs through every route below, so a
 * new hidden setting that some strict checker refuses or drops fails here.
 */
const VERSIONED: readonly OpDefinition[] = OP_DEFINITIONS.filter((definition) => Object.keys(opVersionedParams(definition.type)).length > 0);

const runtime = () => ({
  actions: null,
  editor: {
    addTextLayer: () => undefined, applyLayerStylePreset: () => undefined, applyTextStylePreset: () => undefined,
    applyLookPreset: () => undefined,
    getDocumentName: () => useEditorStore.getState().document?.name ?? null,
    getDocumentWitness: () => { const d = useEditorStore.getState().document; return d ? { documentId: d.id, revision: d.revision } : null; },
    hasDocument: () => true, setBackgroundColor: () => undefined, setForegroundColor: () => undefined,
  },
}) as never;

function installPhoto(): void {
  const layer = createRasterLayer({ id: 'L', name: 'Photo', width: 16, height: 16 });
  const document = createDocument({ id: 'D', name: 'Photo', width: 16, height: 16, layers: [layer], activeLayerId: 'L' });
  document.revision = 11;
  useEditorStore.getState().setDocument(document);
}

function lastEffect(): AdjustmentNode {
  const effects = useEditorStore.getState().document!.layers.flatMap((layer) => layer.effects);
  return effects.at(-1)!;
}

/** A small photo-like raster: dark skin, coloured print on grey, a hard edge and hashed noise. */
function photo(): Raster {
  const width = 32;
  const height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      const base = x < 4 ? [84, 54, 40] : x >= 10 && x < 14 ? [70, 74, 92] : x >= 22 ? [200, 60, 150] : [180, 182, 178];
      for (let c = 0; c < 3; c += 1) data[p + c] = Math.max(0, Math.min(255, base[c]! + (((hash >>> (c * 8)) & 0xff) % 13) - 6));
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

/** The CPU renderer's bytes for a node: what the CLI, methods and project batches write. Null for an op it refuses. */
function pixels(node: Pick<AdjustmentNode, 'type' | 'params'>): string | null {
  if (!isCpuAdjustmentOp(node.type)) return null;
  const source = photo();
  const value = { type: node.type, params: node.params } as AdjustmentNodeValue;
  const out = applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width: source.width, height: source.height }, null, value);
  return createHash('sha256').update(out.data).digest('hex');
}

/** Visible settings and hidden ones exactly as the original node holds them. */
function expectSameNode(replayed: Pick<AdjustmentNode, 'type' | 'params'>, original: Pick<AdjustmentNode, 'type' | 'params'>): void {
  expect(replayed.type).toBe(original.type);
  expect(JSON.parse(JSON.stringify(replayed.params))).toEqual(JSON.parse(JSON.stringify(original.params)));
  expect(pixels(replayed)).toBe(pixels(original));
}

describe('hidden versioned settings', () => {
  beforeEach(() => {
    localStorage.clear();
    installPhoto();
  });

  it('are declared on Sharpen, Clarity, Lens Flare, Lens Correction, Selective Color, Hue-Saturation, Glitch, Scanlines, Motion Blur, Radial Blur, Film Grain, Ripple, Waves, Comic, Shadows-Highlights, Smooth Skin and Vibrance only, and select a different picture', () => {
    expect(VERSIONED.map((definition) => definition.type).sort()).toEqual(['clarity', 'comic', 'film-grain', 'glitch', 'hue-saturation', 'lens-correction', 'lens-flare', 'motion-blur', 'radial-blur', 'ripple', 'scanlines', 'selective-color', 'shadows-highlights', 'sharpen', 'smooth-skin', 'vibrance', 'waves']);
    for (const definition of VERSIONED) {
      for (const [name, value] of Object.entries(opVersionedParams(definition.type))) {
        expect(definition.params.some((spec) => spec.name === name)).toBe(false);
        // The CPU renderer draws none of Lens Flare, Lens Correction, Selective Color, Glitch, Scanlines, Motion Blur,
        // Radial Blur, Film Grain, Ripple, Waves, Comic or Smooth Skin; their newer rules are pinned on the GPU (`src/engine/ops/executor.centerCoordinates.test.ts`,
        // `src/engine/ops/shaderMaths.browser.test.ts`, `src/engine/shaders/ops/stylizeAlpha.browser.test.ts`,
        // `src/engine/shaders/ops/bilinearAlpha.parity.browser.test.ts`, `src/engine/shaders/ops/evenGrain.test.ts`).
        if (['lens-flare', 'lens-correction', 'selective-color', 'glitch', 'scanlines', 'motion-blur', 'radial-blur', 'film-grain', 'ripple', 'waves', 'comic', 'smooth-skin'].includes(definition.type)) continue;
        const older = createAdjustmentNode(definition.type);
        // Shadows-Highlights and Hue-Saturation start out changing nothing.
        if (definition.type === 'shadows-highlights') Object.assign(older.params, { highlights: -0.8, radius: 6 });
        if (definition.type === 'vibrance') older.params.vibrance = 0.5;
        if (definition.type === 'hue-saturation') Object.assign(older.params, { saturation: [0, 0.8, 0, 0, 0, 0, 0] });
        expect(pixels({ type: older.type, params: { ...older.params, [name]: value } })).not.toBe(pixels(older));
      }
    }
  });

  it('Smooth Skin, which looks for its own area and so travels by no Look or recording, keeps it in a project file, and an older node stays older', () => {
    const older = { ...createAdjustmentNode('smooth-skin') }, newer = { ...older, params: { ...older.params, ...opVersionedParams('smooth-skin') } };
    expect(Object.keys(opVersionedParams('smooth-skin'))).toHaveLength(1);
    for (const node of [older, newer]) expect(parseEffects(JSON.parse(JSON.stringify([node])))[0]!.params).toEqual(node.params);
  });

  describe.each(VERSIONED.filter((definition) => !definition.findsItsArea).map((definition) => [definition.type] as const))('%s', (op: AdjustmentOpType) => {
    // An adjustment-layer step replays through the adjustment grammar, which (on main too) offers only some ops.
    const recipeRoutes = (AGENT_ADJUSTMENT_OPS_V1 as readonly string[]).includes(op) ? ['effect', 'adjustment layer'] as const : ['effect'] as const;
    // Seeded ops (Glitch) are not in the reviewed-edit grammar (`AGENT_EFFECT_OPS_V1`), so no step is minted for them.
    const minted = !opUsesSeed(getOpDefinition(op));
    it.skipIf(!minted).each(recipeRoutes)('History recipe (%s): save, reload, replay keeps the setting and the pixels', async (how) => {
      if (how === 'effect') useEditorStore.getState().addEffectToActiveLayer(op); else useEditorStore.getState().addAdjustmentLayer(op);
      const original = structuredClone(lastEffect());
      expect(original.params).toMatchObject(opVersionedParams(op));
      const stack = useEditorStore.getState().history.undoStack;
      const minted = mintHistoryRecipeV1(stack, { startIndex: 0, endIndex: stack.length - 1 }, { name: 'Recorded', description: 'Recorded' });
      expect(minted.recipe).toBeTruthy();
      const reloaded = JSON.parse(JSON.stringify(minted.recipe)) as AutomationRecipe;
      expect(validateAutomationRecipe(reloaded).ok).toBe(true);
      installPhoto();
      await runAutomationRecipe(reloaded, runtime());
      expectSameNode(lastEffect(), original);
    });

    it('recorded automation: save, reload, compile and plan keep the setting, or hold an op the CPU cannot draw', () => {
      useEditorStore.getState().addEffectToActiveLayer(op);
      const original = structuredClone(lastEffect());
      const stack = useEditorStore.getState().history.undoStack;
      const recorded = recordedFromHistoryV1(stack, { startIndex: 0, endIndex: stack.length - 1 }, new Map());
      const stored = JSON.parse(JSON.stringify({
        schema: 'recorded-automation-v1', id: 'automation-1', name: 'Recorded', createdAt: '2026-12-16T00:00:00.000Z',
        steer: null, constraints: [], steps: recorded.steps,
      }));
      const parsed = parseStoredRecordedAutomationV1(stored);
      expect(parsed.ok).toBe(true);
      const size = 128;
      const mask = new Uint8Array(size * size).fill(255);
      const atlas = {
        workingSize: { width: size, height: size }, nativeSize: { width: size, height: size },
        getMask: () => mask, isReliable: () => true, listPicks: () => [1], listParts: () => ['subject'], getPartMeta: () => null,
      } as never;
      const layout = { width: size, height: size, layers: [{ type: 'raster', visible: true, opacity: 1, blendMode: 'normal', offset: { x: 0, y: 0 }, size: { width: size, height: size } }] } as never;
      const plan = planRecordedReplayV1(compileRecordedV1(stored as never), {
        sourceSha256: 'd'.repeat(64), atlas, context: buildRecordedStepContextV1(layout, null, atlas),
      } as never) as { status: string; layerProgram?: { pre?: ReadonlyArray<{ node?: AdjustmentNodeValue }> } };
      if (!isCpuAdjustmentOp(op)) {
        expect(plan.status).toBe('held');
        expectSameNode((stored.steps[0] as { literal: { node: AdjustmentNodeValue } }).literal.node as never, original);
        return;
      }
      expect(plan.status).toBe('ready');
      expectSameNode(plan.layerProgram!.pre![0]!.node! as never, original);
    });

    it('saved Look: save, reload, project snapshot (JSON) and apply keep the setting and the pixels', () => {
      useEditorStore.getState().addEffectToActiveLayer(op);
      const original = structuredClone(lastEffect());
      const nodes = captureLookPreset(useEditorStore.getState().document!.layers[0]!.effects).map((row) => row.node!);
      expect(useEditorStore.getState().saveLookPreset({ id: 'look-' + op, label: 'My look', nodes }).code).toBe('stored');
      const reloaded = loadCustomPresets().find((preset) => preset.id === 'look-' + op)!;
      expectSameNode(instantiateOpPresetNodes(reloaded, 'k')[0]!, original);
      const snapshot = JSON.parse(JSON.stringify(captureLookPresetSnapshotV1(reloaded)));
      const validated = validateLookPresetSnapshotV1(snapshot);
      expect(validated.errors).toEqual([]);
      const node = validated.snapshot!.nodes[0]!;
      expectSameNode(node, original);
      expectSameNode(instantiateOpPresetNodes({ id: snapshot.id, label: snapshot.label, nodes: validated.snapshot!.nodes }, 'k')[0]!, original);
    });

    it('a Look or snapshot saved before the setting existed keeps the older rule', () => {
      const older = createAdjustmentNode(op);
      const snapshot = captureLookPresetSnapshotV1({ id: 'old', label: 'Old', nodes: [{ type: op, params: older.params, opacity: 1, enabled: true }] });
      expect(Object.keys(snapshot.nodes[0]!.params).some((name) => Object.hasOwn(opVersionedParams(op), name))).toBe(false);
      const validated = validateLookPresetSnapshotV1(JSON.parse(JSON.stringify(snapshot)));
      expect(validated.errors).toEqual([]);
      expect(pixels(validated.snapshot!.nodes[0]!)).toBe(pixels(older));
    });

    it('a snapshot refuses the setting name with any other value', () => {
      const node = createAdjustmentNode(op);
      for (const name of Object.keys(opVersionedParams(op))) {
        expect(() => captureLookPresetSnapshotV1({ id: 'bad', label: 'Bad', nodes: [{ type: op, params: { ...node.params, [name]: 2 }, opacity: 1, enabled: true }] })).toThrow();
        const valid = captureLookPresetSnapshotV1({ id: 'ok', label: 'Ok', nodes: [{ type: op, params: node.params, opacity: 1, enabled: true }] });
        const tampered = JSON.parse(JSON.stringify(valid));
        tampered.nodes[0].params[name] = 0;
        expect(validateLookPresetSnapshotV1(tampered).errors).not.toEqual([]);
      }
    });

    it('project file, duplicate, undo/redo and Reset keep the setting', () => {
      useEditorStore.getState().addEffectToActiveLayer(op);
      const original = structuredClone(lastEffect());
      expectSameNode(parseEffects(JSON.parse(JSON.stringify([original])))[0]!, original);
      const state = useEditorStore.getState();
      state.undo();
      useEditorStore.getState().redo();
      expectSameNode(lastEffect(), original);
      useEditorStore.getState().duplicateEffect('L', original.id);
      expectSameNode(lastEffect(), original);
      useEditorStore.getState().resetEffectParams('L', lastEffect().id);
      expect(lastEffect().params).toMatchObject(opVersionedParams(op));
    });

    it.skipIf(!minted)('project Look rehearsal of a recorded step keeps the setting and the pixels', () => {
      useEditorStore.getState().addEffectToActiveLayer(op);
      const original = structuredClone(lastEffect());
      const step = { type: 'minted-effect-add', op, scope: 'document', params: original.params, opacityBps: 10_000 } as const;
      const derived = deriveProjectLookRehearsalDocumentV1(useEditorStore.getState().document!, [step as never]);
      expect(derived.status).toBe('derived');
      if (derived.status !== 'derived') return;
      expectSameNode(derived.document.layers.at(-1)!.effects.at(-1)!, original);
    });

    it('AI providers still cannot set it', () => {
      const params = { ...createAdjustmentNode(op).params, ...opVersionedParams(op) };
      expect(parseAgentManageEffectV1({ action: 'add', target: 'document', op, params })).toBeNull();
      expect(parseAgentAddAdjustmentV1({ action: 'add', target: 'document', op, params })).toBeNull();
      const rules = LAYER_PROGRAM_ADJUST_PARAM_RULES[op as LayerProgramAdjustOp];
      for (const name of Object.keys(opVersionedParams(op))) expect(rules && Object.hasOwn(rules, name)).toBeFalsy();
    });
  });

  it('Ask on a set makes the same new nodes as Ask on one photo; a captured node keeps its own rule', () => {
    const operations = [
      { kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 },
      { kind: 'clarity', amountPermille: 300, radiusPixels: 40 },
    ] as const;
    const look = { name: 'Look', sourceDocumentId: 'D', sourceLongEdge: 1500, operations, target: {} } as unknown as KeptAskLook;
    const compiled = compileAskSetDocument(createBlankDocument(64, 64), look, operations as never);
    const effects = compiled.layers.at(-1)!.effects;
    expect(effects.map((effect) => effect.type)).toEqual(['sharpen', 'clarity']);
    for (const effect of effects) expect(effect.params).toMatchObject(opVersionedParams(effect.type));
    const captured = { ...createAdjustmentNode('sharpen'), id: 'kept' };
    const older = compileAskSetDocument(createBlankDocument(64, 64), { ...look, nativeEffects: [captured, effects[1]!] }, operations as never);
    expect(older.layers.at(-1)!.effects[0]!.params).toEqual(captured.params);
  });

  it('Keep of a set draft at full size makes new nodes with the setting', async () => {
    const operations = [
      { kind: 'sharpen', stdDevMilliPixels: 1500, scalePermille: 900, thresholdPermille: 0 },
      { kind: 'clarity', amountPermille: 300, radiusPixels: 40 },
    ] as const;
    const kept = await applyAskSetFullSizeToActiveDocument({} as Compositor, { label: 'Set edit', operations: operations as never });
    const effects = kept!.layers.at(-1)!.effects;
    expect(effects.map((effect) => effect.type)).toEqual(['sharpen', 'clarity']);
    for (const effect of effects) expect(effect.params).toMatchObject(opVersionedParams(effect.type));
  });
});
