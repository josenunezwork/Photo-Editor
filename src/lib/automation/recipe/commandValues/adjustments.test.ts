import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getOpDefinition,
  OP_DEFINITIONS,
  opVersionedParams,
} from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import {
  ADJUSTMENT_COMMAND_VALUES,
  adjustmentNoOpReason,
  adjustmentOpacityParamName,
  adjustmentSettingsFromCommandValues,
} from '@/lib/automation/recipe/commandValues/adjustments';
import { PINNED_EDITOR_COMMANDS } from '@/lib/automation/recipe/editorCommandCatalogPin';
import {
  EDITOR_COMMAND_PARAMETERS_V1,
  prepareEditorCommandExecution,
} from '@/lib/automation/recipe/editorCommandExecution';
import {
  editorCommandAutomationMeta,
  type EditorCommandParamSpec,
  type EditorCommandSource,
} from '@/lib/automation/recipe/editorCommands';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommandParameters';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { adjustmentValueCommand } from '@/ui/layout/menuBar/adjustmentValueCommand';

const baselineStore = useEditorStore.getState();

function makeDoc(withSelection = false) {
  const layer = createRasterLayer({ id: 'photo', name: 'Photo', width: 32, height: 32 });
  const doc = createDocument({
    activeLayerId: layer.id,
    height: 32,
    id: 'doc-1',
    layers: [layer],
    name: 'Test',
    width: 32,
  });
  if (withSelection) {
    const mask = new Float32Array(32 * 32);
    for (let y = 8; y < 24; y += 1) {
      for (let x = 8; x < 24; x += 1) mask[y * 32 + x] = 1;
    }
    doc.selection = createSelectionFromMask(32, 32, mask);
  }
  return doc;
}

beforeEach(() => {
  useEditorStore.setState({ ...baselineStore, document: makeDoc() });
});

afterEach(() => {
  vi.restoreAllMocks();
  useEditorStore.setState(baselineStore);
});

describe('adjustment command values', () => {
  it('derives every parameterizable Image, Filter and Layer adjustment command without seeds or hidden versioned settings', () => {
    const pinnedIds = new Set(PINNED_EDITOR_COMMANDS.map((entry) => entry.id));
    const ids = Object.keys(ADJUSTMENT_COMMAND_VALUES);

    expect(ids).toHaveLength(59);
    for (const id of ids) {
      expect(pinnedIds.has(id), `${id} missing from pinned catalog`).toBe(true);
      expect(EDITOR_COMMAND_PARAMETERS_V1[id], `${id} missing from EDITOR_COMMAND_PARAMETERS_V1`).toBe(
        ADJUSTMENT_COMMAND_VALUES[id],
      );
      const specs = ADJUSTMENT_COMMAND_VALUES[id]!;
      const names = specs.map((spec) => spec.name);
      expect(new Set(names).size, `duplicate param names on ${id}`).toBe(names.length);
      for (const spec of specs) {
        // Closed automation vocabulary excludes random seeds (`editorCommands.ts`).
        expect(spec.name, `seed leaked on ${id}`).not.toBe('seed');
        expect(spec.about ?? '', `jargon on ${id}:${spec.name}`).not.toContain('GEGL');
        if (spec.kind === 'number') {
          expect(spec.max).toBeGreaterThan(spec.min);
          expect(spec.default).toBeDefined();
          expect(spec.default!).toBeGreaterThanOrEqual(spec.min);
          expect(spec.default!).toBeLessThanOrEqual(spec.max);
        }
      }
    }

    // Curves, Levels, Gradient Map, Smooth Skin, Invert and Linear Invert stay out.
    for (const omitted of [
      'editor.image.curves',
      'editor.image.levels',
      'editor.image.gradient-map',
      'editor.image.invert',
      'editor.image.linear-invert',
      'editor.filter.smooth-skin',
      'editor.layer.new-curves-adjustment-layer',
      'editor.layer.new-levels-adjustment-layer',
    ]) {
      expect(ADJUSTMENT_COMMAND_VALUES[omitted]).toBeUndefined();
    }

    // No hidden versioned param ever leaks into any command spec.
    const hiddenNames = new Set(OP_DEFINITIONS.flatMap((op) => Object.keys(opVersionedParams(op.type))));
    for (const specs of Object.values(ADJUSTMENT_COMMAND_VALUES)) {
      for (const spec of specs) expect(hiddenNames.has(spec.name)).toBe(false);
    }

    // Glow and Sketch already own `strength`, so their node opacity is named `opacity`; every other op uses `strength`.
    expect(adjustmentOpacityParamName('glow')).toBe('opacity');
    expect(adjustmentOpacityParamName('sketch')).toBe('opacity');
    expect(adjustmentOpacityParamName('exposure')).toBe('strength');

    // Units and notes are readable for percent, stop, pixel, lens-correction and paired-axis sliders without repeating bounds.
    const exposure = ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!.find((spec) => spec.name === 'exposure')!;
    expect(exposure).toMatchObject({ kind: 'number', unit: 'stops' });
    expect(exposure.about).not.toContain('in stops');
    const strength = ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!.find((spec) => spec.name === 'strength')!;
    expect(strength.about).not.toContain('0 to 1');
    const contrast = ADJUSTMENT_COMMAND_VALUES['editor.image.brightness-contrast']!.find((spec) => spec.name === 'contrast')!;
    expect(contrast.about).toContain('25 percent');
    const blur = ADJUSTMENT_COMMAND_VALUES['editor.filter.gaussian-blur']!.find((spec) => spec.name === 'stdDevX')!;
    expect(blur).toMatchObject({ kind: 'number', unit: 'px' });
    expect(blur.about).toContain('stdDevY');
    const xShift = ADJUSTMENT_COMMAND_VALUES['editor.filter.lens-correction']!.find((spec) => spec.name === 'xShift')!;
    expect(xShift.about).toContain('shift');
    expect(xShift.about).not.toContain('-100 to 100');
  });

  it('fills declared defaults while keeping required parameters strict and refusing out-of-range values', () => {
    const expParsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!, { exposure: 1 });
    expect(expParsed).toEqual({ ok: true, value: { blackLevel: 0, exposure: 1, strength: 1 } });

    const hsParsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.hue-saturation']!, { saturation: -0.4 });
    expect(hsParsed).toEqual({
      ok: true,
      value: { hue: 0, lightness: 0, overlap: 0, range: 'all', saturation: -0.4, strength: 1 },
    });

    // Out of range (25 instead of 0.25), fractional whole number, unknown key and `seed` are refused.
    expect(parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.brightness-contrast']!, { contrast: 25 })).toEqual({
      code: 'params-out-of-bounds',
      ok: false,
    });
    expect(parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.posterize']!, { levels: 4.5 })).toEqual({
      code: 'params-invalid',
      ok: false,
    });
    expect(parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.posterize']!, { bogus: 1 })).toEqual({
      code: 'params-unknown-key',
      ok: false,
    });
    expect(parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.filter.rgb-noise']!, { red: 0.3, seed: 42 })).toEqual({
      code: 'params-unknown-key',
      ok: false,
    });

    // Mixed specs require parameters without defaults and fill those with defaults.
    const mixed: readonly EditorCommandParamSpec[] = [
      { integer: true, kind: 'number', max: 64, min: 1, name: 'levels' },
      { default: 1, integer: false, kind: 'number', max: 1, min: 0, name: 'strength' },
    ];
    expect(parseEditorCommandParameters(mixed, { levels: 4 })).toEqual({ ok: true, value: { levels: 4, strength: 1 } });
    expect(parseEditorCommandParameters(mixed, {})).toEqual({ code: 'params-missing', ok: false });

    // Refusal text mentions defaults and units without repeating "stops".
    const source: EditorCommandSource = {
      automation: editorCommandAutomationMeta('Image', 'Exposure'),
      enabled: true,
      group: 'Image',
      id: 'menu:Image:exposure',
      run: () => undefined,
      title: 'Exposure',
    };
    const refused = prepareEditorCommandExecution([source], { id: 'editor.image.exposure', parameters: { exposure: 99 } });
    expect(refused.refusals).toEqual(['params-out-of-bounds']);
    expect(refused.errors[0]).toContain('0 when left out');
    expect(refused.errors[0]).toContain('stops');
    expect(refused.errors[0]).not.toContain('stops; in stops');
  });

  it('preserves random seeds on noise ops and uses declared defaults on large photos instead of photo-scaled STARTS', () => {
    const rgbParsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.filter.rgb-noise']!, { red: 0.4 });
    expect(rgbParsed.ok).toBe(true);
    if (!rgbParsed.ok) return;
    const settings = adjustmentSettingsFromCommandValues('noise-rgb', rgbParsed.value);
    expect(settings.params).not.toHaveProperty('seed');

    vi.spyOn(Math, 'random').mockReturnValueOnce(0.125).mockReturnValueOnce(0.625);
    const first = newNodeForPhoto('noise-rgb', { height: 4000, width: 6000 }, settings);
    const second = newNodeForPhoto('noise-rgb', { height: 4000, width: 6000 }, settings);
    expect(first.params.seed).toBe(1250);
    expect(second.params.seed).toBe(6250);

    // Explicit command settings keep declared registry defaults (blockSize: 24, rgbShift: 8) rather than photo-scaled STARTS.
    const glitchParsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.filter.glitch']!, { amount: 0.5 });
    expect(glitchParsed.ok).toBe(true);
    if (!glitchParsed.ok) return;
    const glitchNode = newNodeForPhoto('glitch', { height: 4000, width: 6000 }, adjustmentSettingsFromCommandValues('glitch', glitchParsed.value));
    expect(glitchNode.params).toMatchObject({ amount: 0.5, blockSize: 24, rgbShift: 8 });
  });

  it('expands range-array ops into fixed-length arrays for shaders and RangeAdjustmentEditor', () => {
    const hs = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.hue-saturation']!, {
      range: 'reds',
      saturation: -0.4,
      strength: 0.75,
    });
    expect(hs.ok).toBe(true);
    if (!hs.ok) return;
    expect(adjustmentSettingsFromCommandValues('hue-saturation', hs.value)).toEqual({
      opacity: 0.75,
      params: {
        hue: [0, 0, 0, 0, 0, 0, 0],
        lightness: [0, 0, 0, 0, 0, 0, 0],
        overlap: 0,
        saturation: [0, -0.4, 0, 0, 0, 0, 0],
      },
    });

    const cb = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.color-balance']!, {
      cyanRed: 0.25,
      range: 'shadows',
    });
    expect(cb.ok).toBe(true);
    if (!cb.ok) return;
    expect(adjustmentSettingsFromCommandValues('color-balance', cb.value)).toEqual({
      opacity: 1,
      params: {
        cyanRed: [0.25, 0, 0],
        magentaGreen: [0, 0, 0],
        preserveLuminosity: true,
        yellowBlue: [0, 0, 0],
      },
    });

    const sc = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.selective-color']!, {
      cyan: 0.3,
      range: 'blues',
    });
    expect(sc.ok).toBe(true);
    if (!sc.ok) return;
    expect(adjustmentSettingsFromCommandValues('selective-color', sc.value).params?.cyan).toEqual([0, 0, 0, 0, 0.3, 0, 0, 0, 0]);
  });

  it('refuses invisible no-op calls on identity-at-default adjustments, zero-effect filters, and zero strength without changing History', async () => {
    const handler = adjustmentValueCommand('exposure', 'effect', () => undefined);

    const empty = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!, {});
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    const emptyReceipt = await handler(empty.value);
    expect(emptyReceipt).toMatchObject({ code: 'run-no-op', status: 'no-op' });
    expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    const zeroStrength = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!, {
      exposure: 1,
      strength: 0,
    });
    expect(zeroStrength.ok).toBe(true);
    if (!zeroStrength.ok) return;
    expect(await handler(zeroStrength.value)).toMatchObject({ code: 'run-no-op', status: 'no-op' });
    expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);

    // Channel Mixer identity matrix at defaults is refused; monochrome or channel change is accepted.
    const cmDefault = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.channel-mixer']!, {});
    const cmMono = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.channel-mixer']!, { monochrome: true });
    expect(cmDefault.ok && cmMono.ok).toBe(true);
    if (cmDefault.ok && cmMono.ok) {
      expect(adjustmentNoOpReason('channel-mixer', cmDefault.value)).toBeTruthy();
      expect(adjustmentNoOpReason('channel-mixer', cmMono.value)).toBeNull();
    }

    // Explicit zero-effect filter values are refused; their non-zero defaults still run.
    for (const [id, type, params] of [
      ['editor.filter.gaussian-blur', 'gaussian-blur', { stdDevX: 0, stdDevY: 0 }],
      ['editor.filter.unsharp-mask', 'unsharp-mask', { stdDev: 0 }],
      ['editor.filter.pixelize', 'pixelize', { sizeX: 1, sizeY: 1 }],
      ['editor.image.clarity', 'clarity', { amount: 0 }],
    ] as const) {
      const zero = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES[id]!, params);
      const def = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES[id]!, {});
      expect(zero.ok && def.ok, id).toBe(true);
      if (zero.ok && def.ok) {
        expect(adjustmentNoOpReason(type, zero.value), `${id} zero`).toBeTruthy();
        expect(adjustmentNoOpReason(type, def.value), `${id} default`).toBeNull();
      }
    }

    // Non-identity ops (Posterize default 8 levels) still run with `{}`.
    const posterizeDefault = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.posterize']!, {});
    expect(posterizeDefault.ok).toBe(true);
    if (posterizeDefault.ok) expect(adjustmentNoOpReason('posterize', posterizeDefault.value)).toBeNull();
  });

  it('applies settings in one History step, preserves versionedParams and selection area, and undoes cleanly', () => {
    useEditorStore.setState({ ...baselineStore, document: makeDoc(true) });
    const parsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.shadows-highlights']!, {
      shadows: 0.5,
      strength: 0.8,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const beforeRevision = useEditorStore.getState().document!.revision;
    useEditorStore.getState().addEffectToActiveLayer(
      'shadows-highlights',
      adjustmentSettingsFromCommandValues('shadows-highlights', parsed.value),
    );

    const after = useEditorStore.getState().document!;
    const node = after.layers[0]!.effects[0]!;
    expect(after.revision).toBe(beforeRevision + 1);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(node.opacity).toBe(0.8);
    expect(node.params).toMatchObject({ highlights: 0, radius: 0, shadows: 0.5, ...opVersionedParams('shadows-highlights') });
    expect(node.area).toBeDefined();

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('adds an adjustment layer with settings in one History step and undoes cleanly', () => {
    const parsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.layer.new-exposure-adjustment-layer']!, {
      exposure: -0.5,
      strength: 0.9,
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    useEditorStore.getState().addAdjustmentLayer('exposure', adjustmentSettingsFromCommandValues('exposure', parsed.value));
    const after = useEditorStore.getState().document!;
    expect(after.layers).toHaveLength(2);
    expect(after.layers[1]!.type).toBe('adjustment');
    expect(after.layers[1]!.effects[0]!).toMatchObject({
      opacity: 0.9,
      params: { blackLevel: 0, exposure: -0.5 },
      type: 'exposure' as AdjustmentOpType,
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers).toHaveLength(1);
    expect(getOpDefinition('exposure').params).toHaveLength(2);
  });

  it('routes validated command values directly without opening a panel, while zero-arg calls keep the menu path', async () => {
    let opened = 0;
    const handler = adjustmentValueCommand('exposure', 'effect', () => { opened += 1; });

    handler(undefined);
    handler({ exposure: 1 }); // Plain object (not minted by parseEditorCommandParameters) must stay on the menu path.
    expect(opened).toBe(2);
    expect(useEditorStore.getState().document!.layers[0]!.effects).toHaveLength(0);

    const parsed = parseEditorCommandParameters(ADJUSTMENT_COMMAND_VALUES['editor.image.exposure']!, { exposure: 1 });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const beforeRev = useEditorStore.getState().document!.revision;
    const receipt = await handler(parsed.value);
    expect(opened).toBe(2);
    expect(receipt).toEqual({
      documentRevisionAfter: beforeRev + 1,
      documentRevisionBefore: beforeRev,
      sideEffect: 'document',
      status: 'applied',
    });
    expect(useEditorStore.getState().document!.layers[0]!.effects[0]!).toMatchObject({
      opacity: 1,
      params: { blackLevel: 0, exposure: 1 },
      type: 'exposure',
    });
  });
});
