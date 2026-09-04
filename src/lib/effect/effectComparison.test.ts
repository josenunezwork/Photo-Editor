import { describe, expect, it } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createLayerStyle, type Layer } from '@/model/Layer';
import { makeAdjustmentLayer, makeGroupLayer, makeRasterLayer } from '@/test/factories';

import {
  DEFAULT_EFFECT_COMPARISON_SPLIT,
  effectComparisonCaptureKey,
  effectComparisonControlMeta,
  effectComparisonOwnsEscape,
  effectComparisonSliderValueText,
  effectComparisonSplitFromKey,
  effectComparisonSplitFromPointer,
  effectComparisonStatusMeta,
  effectComparisonSummary,
  effectComparisonVisibleGeometry,
  isTransientComparisonCheckpointHandle,
  normalizeEffectComparisonSplit,
  transientComparisonCheckpointBindingKey,
  transientComparisonCheckpointHandle,
  type TransientComparisonCheckpointBindingV1,
} from './effectComparison';

function effect(id: string, enabled = true, opacity?: number): Layer['effects'][number] {
  return {
    id,
    type: 'exposure',
    enabled,
    params: { exposure: 1 },
    ...(opacity === undefined ? {} : { opacity }),
  };
}

function documentWith(layers: Layer[], activeLayerId = layers[0]?.id ?? null): Document {
  return createDocument({
    id: 'comparison-document',
    name: 'Comparison',
    width: 100,
    height: 80,
    layers,
    activeLayerId,
  });
}

describe('effectComparisonSummary', () => {
  it('returns an unavailable, truthful summary without a document', () => {
    expect(effectComparisonSummary(null)).toEqual({
      adjustmentLayerCount: 0,
      affectedLayerCount: 0,
      available: false,
      effectCount: 0,
      label: 'No visible live effects',
      scope: 'Open a document to compare live effects.',
      styleCount: 0,
      totalCount: 0,
    });
  });

  it('counts contributing effects, adjustment nodes, and renderable styles', () => {
    const raster = makeRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 80 });
    raster.effects = [effect('raster-effect')];
    raster.styles = [createLayerStyle('drop-shadow')];
    const adjustment = makeAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 100,
      height: 80,
      effects: [effect('grade-effect')],
    });
    const summary = effectComparisonSummary(documentWith([raster, adjustment]));

    expect(summary).toMatchObject({
      adjustmentLayerCount: 1,
      affectedLayerCount: 2,
      available: true,
      effectCount: 2,
      label: '2 effects · 1 style',
      styleCount: 1,
      totalCount: 3,
    });
    expect(summary.scope).toContain('Before effects bypasses 2 effects · 1 style.');
    expect(summary.scope).toContain('Pixel edits, masks, transforms, opacity, visibility, and blending remain visible.');
  });

  it('excludes disabled, zero-opacity, hidden, and zero-opacity-ancestor branches', () => {
    const visible = makeRasterLayer({ id: 'visible', name: 'Visible', width: 100, height: 80 });
    visible.effects = [effect('enabled'), effect('disabled', false), effect('zero', true, 0)];
    const hidden = makeRasterLayer({ id: 'hidden', name: 'Hidden', width: 100, height: 80, visible: false });
    hidden.effects = [effect('hidden-effect')];
    const transparent = makeRasterLayer({ id: 'transparent', name: 'Transparent', width: 100, height: 80, opacity: 0 });
    transparent.effects = [effect('transparent-effect')];
    const group = makeGroupLayer({ id: 'group', name: 'Group', width: 100, height: 80, opacity: 0 });
    const child = makeRasterLayer({ id: 'child', name: 'Child', width: 100, height: 80, parentId: group.id });
    child.effects = [effect('child-effect')];
    const zeroStyle = createLayerStyle('stroke');
    zeroStyle.params.opacity = 0;
    visible.styles = [zeroStyle];

    expect(effectComparisonSummary(documentWith([visible, hidden, transparent, group, child]))).toMatchObject({
      available: true,
      effectCount: 1,
      styleCount: 0,
      totalCount: 1,
    });
  });

  it('requires every parent to be a unique, visible group and rejects cycles', () => {
    const root = makeGroupLayer({ id: 'root', name: 'Root', width: 100, height: 80 });
    const nested = makeGroupLayer({ id: 'nested', name: 'Nested', width: 100, height: 80, parentId: root.id });
    const valid = makeRasterLayer({ id: 'valid', name: 'Valid', width: 100, height: 80, parentId: nested.id });
    valid.effects = [effect('valid-effect')];
    const nonGroupParent = makeRasterLayer({ id: 'not-group', name: 'Not group', width: 100, height: 80 });
    const invalidChild = makeRasterLayer({ id: 'invalid-child', name: 'Invalid', width: 100, height: 80, parentId: nonGroupParent.id });
    invalidChild.effects = [effect('invalid-effect')];
    const missingParent = makeRasterLayer({ id: 'missing-child', name: 'Missing', width: 100, height: 80, parentId: 'missing' });
    missingParent.effects = [effect('missing-effect')];
    const cycleA = makeGroupLayer({ id: 'cycle-a', name: 'A', width: 100, height: 80, parentId: 'cycle-b' });
    const cycleB = makeGroupLayer({ id: 'cycle-b', name: 'B', width: 100, height: 80, parentId: cycleA.id });
    cycleA.effects = [effect('cycle-effect')];
    const duplicateA = makeGroupLayer({ id: 'duplicate', name: 'Duplicate A', width: 100, height: 80 });
    const duplicateB = makeGroupLayer({ id: 'duplicate', name: 'Duplicate B', width: 100, height: 80 });
    const duplicateChild = makeRasterLayer({ id: 'duplicate-child', name: 'Duplicate child', width: 100, height: 80, parentId: 'duplicate' });
    duplicateChild.effects = [effect('duplicate-effect')];

    // Build the document raw (bypassing createDocument's parentage sanitizer) so
    // the malformed hierarchy reaches effectComparisonSummary's own guard, which
    // is what this test exercises.
    const summary = effectComparisonSummary({
      ...documentWith([]),
      layers: [
        valid,
        nested,
        root,
        nonGroupParent,
        invalidChild,
        missingParent,
        cycleA,
        cycleB,
        duplicateA,
        duplicateB,
        duplicateChild,
      ],
      activeLayerId: valid.id,
    });

    expect(summary.effectCount).toBe(1);
    expect(summary.affectedLayerCount).toBe(1);
  });

  it('counts styles on offset, rotated, and partial raster layers after document alignment', () => {
    const eligible = makeRasterLayer({ id: 'eligible', name: 'Eligible', width: 100, height: 80 });
    eligible.styles = [createLayerStyle('outer-glow')];
    const offset = makeRasterLayer({ id: 'offset', name: 'Offset', width: 100, height: 80, offset: { x: 1, y: 0 } });
    offset.styles = [createLayerStyle('stroke')];
    const rotated = makeRasterLayer({ id: 'rotated', name: 'Rotated', width: 100, height: 80, rotation: 0.2 });
    rotated.styles = [createLayerStyle('stroke')];
    const partial = makeRasterLayer({ id: 'partial', name: 'Partial', width: 50, height: 40 });
    partial.styles = [createLayerStyle('stroke')];
    const group = makeGroupLayer({ id: 'styled-group', name: 'Group', width: 100, height: 80 });
    group.styles = [createLayerStyle('stroke')];

    expect(effectComparisonSummary(documentWith([eligible, offset, rotated, partial, group]))).toMatchObject({
      available: true,
      effectCount: 0,
      styleCount: 4,
      totalCount: 4,
    });
  });

  it('coerces imported style opacity the same way as the compositor', () => {
    const layer = makeRasterLayer({ id: 'styled', name: 'Styled', width: 100, height: 80 });
    const stringZero = createLayerStyle('stroke');
    stringZero.params.opacity = '0';
    const falseZero = createLayerStyle('outer-glow');
    falseZero.params.opacity = false;
    const stringVisible = createLayerStyle('color-overlay');
    stringVisible.params.opacity = '0.25';
    layer.styles = [stringZero, falseZero, stringVisible];

    expect(effectComparisonSummary(documentWith([layer]))).toMatchObject({
      available: true,
      styleCount: 1,
      totalCount: 1,
    });
  });

  it('counts enabled modifiers that structurally isolate an otherwise pass-through group', () => {
    const effectGroup = makeGroupLayer({ id: 'effect-group', name: 'Effect group', width: 100, height: 80 });
    effectGroup.effects = [effect('zero-strength-effect', true, 0)];
    const effectChild = makeRasterLayer({ id: 'effect-child', name: 'Effect child', width: 100, height: 80, parentId: effectGroup.id });
    const styleGroup = makeGroupLayer({ id: 'style-group', name: 'Style group', width: 100, height: 80 });
    const zeroStyle = createLayerStyle('stroke');
    zeroStyle.params.opacity = 0;
    styleGroup.styles = [zeroStyle];
    const styleChild = makeRasterLayer({ id: 'style-child', name: 'Style child', width: 100, height: 80, parentId: styleGroup.id });

    expect(effectComparisonSummary(documentWith([effectGroup, effectChild, styleGroup, styleChild]))).toMatchObject({
      affectedLayerCount: 2,
      available: true,
      effectCount: 1,
      styleCount: 1,
      totalCount: 2,
    });
  });

  it('does not count zero-strength group modifiers when another property already requires isolation', () => {
    const group = makeGroupLayer({ id: 'isolated-group', name: 'Isolated group', width: 100, height: 80, opacity: 0.5 });
    group.effects = [effect('zero-strength-effect', true, 0)];
    const zeroStyle = createLayerStyle('stroke');
    zeroStyle.params.opacity = 0;
    group.styles = [zeroStyle];
    const child = makeRasterLayer({ id: 'isolated-child', name: 'Isolated child', width: 100, height: 80, parentId: group.id });

    expect(effectComparisonSummary(documentWith([group, child]))).toMatchObject({
      available: false,
      effectCount: 0,
      styleCount: 0,
      totalCount: 0,
    });
  });

  it('does not count structural group modifiers without effectively visible child content', () => {
    const group = makeGroupLayer({ id: 'hidden-content-group', name: 'Hidden content', width: 100, height: 80 });
    group.effects = [effect('zero-strength-effect', true, 0)];
    const child = makeRasterLayer({
      id: 'hidden-content-child',
      name: 'Hidden child',
      width: 100,
      height: 80,
      parentId: group.id,
      visible: false,
    });

    expect(effectComparisonSummary(documentWith([group, child]))).toMatchObject({
      available: false,
      effectCount: 0,
      totalCount: 0,
    });
  });

  it('ignores unknown identity effects except when they structurally isolate a pass-through group', () => {
    const unknownEffect = {
      id: 'future-effect',
      type: 'future-effect',
      enabled: true,
      params: {},
      opacity: 1,
    } as unknown as Layer['effects'][number];
    const raster = makeRasterLayer({ id: 'future-raster', name: 'Future raster', width: 100, height: 80 });
    raster.effects = [unknownEffect];
    expect(effectComparisonSummary(documentWith([raster]))).toMatchObject({ available: false, effectCount: 0 });

    const group = makeGroupLayer({ id: 'future-group', name: 'Future group', width: 100, height: 80 });
    group.effects = [{ ...unknownEffect, id: 'future-group-effect' }];
    const child = makeRasterLayer({ id: 'future-child', name: 'Future child', width: 100, height: 80, parentId: group.id });
    expect(effectComparisonSummary(documentWith([group, child]))).toMatchObject({ available: true, effectCount: 1 });
  });
});

describe('effect comparison split controls', () => {
  it('reserves the first Escape for an active comparison view', () => {
    expect(effectComparisonOwnsEscape('Escape', true, false)).toBe(true);
    expect(effectComparisonOwnsEscape('Escape', false, true)).toBe(true);
    expect(effectComparisonOwnsEscape('Escape', false, false)).toBe(false);
    expect(effectComparisonOwnsEscape('Enter', true, true)).toBe(false);
  });

  it('normalizes invalid values to center and clamps finite values', () => {
    expect(normalizeEffectComparisonSplit(Number.NaN)).toBe(DEFAULT_EFFECT_COMPARISON_SPLIT);
    expect(normalizeEffectComparisonSplit(Number.POSITIVE_INFINITY)).toBe(DEFAULT_EFFECT_COMPARISON_SPLIT);
    expect(normalizeEffectComparisonSplit(-0.2)).toBe(0);
    expect(normalizeEffectComparisonSplit(0.375)).toBe(0.375);
    expect(normalizeEffectComparisonSplit(1.2)).toBe(1);
  });

  it('maps pointer positions against the full rendered document and clamps outside positions', () => {
    expect(effectComparisonSplitFromPointer(50, -50, 200)).toBe(0.5);
    expect(effectComparisonSplitFromPointer(-100, -50, 200)).toBe(0);
    expect(effectComparisonSplitFromPointer(200, -50, 200)).toBe(1);
    expect(effectComparisonSplitFromPointer(Number.NaN, -50, 200, 0.25)).toBe(0.25);
    expect(effectComparisonSplitFromPointer(50, -50, 0)).toBe(0.5);
  });

  it('moves with all standard slider arrows, large Shift steps, Home, and End', () => {
    expect(effectComparisonSplitFromKey(0.5, 'ArrowLeft')).toBe(0.49);
    expect(effectComparisonSplitFromKey(0.5, 'ArrowDown')).toBe(0.49);
    expect(effectComparisonSplitFromKey(0.5, 'ArrowRight')).toBe(0.51);
    expect(effectComparisonSplitFromKey(0.5, 'ArrowUp')).toBe(0.51);
    expect(effectComparisonSplitFromKey(0.375, 'ArrowRight')).toBe(0.385);
    expect(effectComparisonSplitFromKey(0.5, 'ArrowLeft', true)).toBe(0.4);
    expect(effectComparisonSplitFromKey(0.5, 'ArrowUp', true)).toBe(0.6);
    expect(effectComparisonSplitFromKey(0.5, 'Home')).toBe(0);
    expect(effectComparisonSplitFromKey(0.5, 'End')).toBe(1);
    expect(effectComparisonSplitFromKey(0, 'ArrowLeft')).toBe(0);
    expect(effectComparisonSplitFromKey(1, 'ArrowRight')).toBe(1);
    expect(effectComparisonSplitFromKey(0.5, 'PageDown')).toBeNull();
  });

  it('provides unambiguous slider value text', () => {
    expect(effectComparisonSliderValueText(0.375)).toBe('38% Before effects, 62% After');
    expect(effectComparisonSliderValueText(Number.NaN)).toBe('50% Before effects, 50% After');
  });
});

describe('effectComparisonVisibleGeometry', () => {
  it('uses document-space split geometry and clips the two visible regions to the canvas', () => {
    const geometry = effectComparisonVisibleGeometry(
      { width: 100, height: 80 },
      { panX: -50, panY: -20, zoom: 2 },
      { width: 100, height: 100, dpr: 2 },
      0.5,
    );

    expect(geometry).toEqual({
      afterRect: { bottom: 100, height: 100, left: 50, right: 100, top: 0, width: 50 },
      beforeRect: { bottom: 100, height: 100, left: 0, right: 50, top: 0, width: 50 },
      divider: {
        bottom: 100,
        height: 100,
        pixelBottom: 200,
        pixelHeight: 200,
        pixelTop: 0,
        pixelX: 100,
        top: 0,
        visible: true,
        x: 50,
      },
      documentRect: { bottom: 140, height: 160, left: -50, right: 150, top: -20, width: 200 },
      split: 0.5,
      visibleDocumentRect: { bottom: 100, height: 100, left: 0, right: 100, top: 0, width: 100 },
    });
  });

  it('keeps an offscreen document-space divider hidden while clipping regions truthfully', () => {
    const geometry = effectComparisonVisibleGeometry(
      { width: 100, height: 80 },
      { panX: -50, panY: 0, zoom: 2 },
      { width: 100, height: 100, dpr: 1 },
      0,
    );

    expect(geometry?.divider).toMatchObject({ visible: false, x: -50 });
    expect(geometry?.beforeRect.width).toBe(0);
    expect(geometry?.afterRect.width).toBe(100);
  });

  it('returns null for a missing, invalid, or fully offscreen document', () => {
    expect(effectComparisonVisibleGeometry(null, { panX: 0, panY: 0, zoom: 1 }, { width: 100, height: 100, dpr: 1 }, 0.5)).toBeNull();
    expect(effectComparisonVisibleGeometry({ width: 0, height: 80 }, { panX: 0, panY: 0, zoom: 1 }, { width: 100, height: 100, dpr: 1 }, 0.5)).toBeNull();
    expect(effectComparisonVisibleGeometry({ width: 100, height: 80 }, { panX: 200, panY: 0, zoom: 1 }, { width: 100, height: 100, dpr: 1 }, 0.5)).toBeNull();
  });
});

describe('effect comparison metadata', () => {
  it('keeps the menu title stable and explains the truthful Before-effects boundary', () => {
    const layer = makeRasterLayer({ id: 'photo', name: 'Photo', width: 100, height: 80 });
    layer.effects = [effect('effect')];
    const meta = effectComparisonControlMeta(documentWith([layer]), false);

    expect(meta).toMatchObject({
      checked: false,
      disabled: false,
      disabledReason: null,
      hudLabel: 'Compare effects',
      menuLabel: 'Compare Effects',
      shortcut: 'Y',
    });
    expect(meta.hudTooltip).toContain('Before effects bypasses 1 effect.');
    expect(meta.hudTooltip).toContain('Pixel edits, masks, transforms, opacity, visibility, and blending remain visible.');
  });

  it('disables entry honestly but never disables the exit from an active comparison', () => {
    expect(effectComparisonControlMeta(null, false)).toMatchObject({
      disabled: true,
      disabledReason: 'Open or create a document before comparing effects',
    });
    expect(effectComparisonControlMeta(documentWith([]), false)).toMatchObject({
      disabled: true,
      disabledReason: 'Add or enable an effect, layer style, or adjustment layer to compare',
    });
    expect(effectComparisonControlMeta(null, true)).toMatchObject({
      checked: true,
      disabled: false,
      disabledReason: null,
      hudLabel: 'Exit effects comparison',
    });
  });

  it('describes split and momentary Before status without reporting inactive state', () => {
    const summary = effectComparisonSummary(documentWith([]));
    expect(effectComparisonStatusMeta({ enabled: false, peek: false, split: 0.5, summary })).toBeNull();
    expect(effectComparisonStatusMeta({ enabled: true, peek: false, split: 0.375, summary })).toMatchObject({
      label: 'Compare 38%',
    });
    expect(effectComparisonStatusMeta({ enabled: true, peek: true, split: 0.375, summary })).toMatchObject({
      label: 'Before effects',
    });
  });
});

describe('effectComparisonCaptureKey', () => {
  const base = {
    backdropGeneration: 3,
    canvasSize: { width: 800, height: 600, dpr: 2 },
    contentGeneration: 7,
    documentId: 'doc|with delimiters',
    documentRevision: 11,
    drawingBuffer: { width: 1600, height: 1200 },
    viewport: { panX: 25, panY: -10, zoom: 1.25 },
  };

  it('is deterministic and contains every capture dependency', () => {
    const first = effectComparisonCaptureKey(base);
    const second = effectComparisonCaptureKey({ ...base, canvasSize: { ...base.canvasSize } });

    expect(second).toBe(first);
    expect(JSON.parse(first)).toEqual({
      version: 1,
      documentId: 'doc|with delimiters',
      documentRevision: 11,
      contentGeneration: 7,
      viewport: { zoom: 1.25, panX: 25, panY: -10 },
      canvas: { width: 800, height: 600, dpr: 2 },
      drawingBuffer: { width: 1600, height: 1200 },
      backdropGeneration: 3,
    });
  });

  it('changes for each render dependency and deliberately has no split dependency', () => {
    const key = effectComparisonCaptureKey(base);
    const variants = [
      { ...base, documentId: 'other' },
      { ...base, documentRevision: 12 },
      { ...base, contentGeneration: 8 },
      { ...base, backdropGeneration: 4 },
      { ...base, viewport: { ...base.viewport, zoom: 2 } },
      { ...base, viewport: { ...base.viewport, panX: 26 } },
      { ...base, viewport: { ...base.viewport, panY: -9 } },
      { ...base, canvasSize: { ...base.canvasSize, width: 801 } },
      { ...base, canvasSize: { ...base.canvasSize, height: 601 } },
      { ...base, canvasSize: { ...base.canvasSize, dpr: 1 } },
      { ...base, drawingBuffer: { ...base.drawingBuffer, width: 1601 } },
      { ...base, drawingBuffer: { ...base.drawingBuffer, height: 1201 } },
    ];

    expect(variants.every((variant) => effectComparisonCaptureKey(variant) !== key)).toBe(true);
    expect(key).not.toContain('split');
  });

  it('normalizes non-finite and negative-zero values deterministically', () => {
    const key = effectComparisonCaptureKey({
      ...base,
      documentRevision: Number.NaN,
      viewport: { zoom: Number.NaN, panX: -0, panY: Number.POSITIVE_INFINITY },
      canvasSize: { width: Number.NaN, height: -0, dpr: Number.NaN },
      drawingBuffer: { width: -2, height: Number.NaN },
    });

    expect(JSON.parse(key)).toMatchObject({
      documentRevision: 0,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      canvas: { width: 0, height: 0, dpr: 1 },
      drawingBuffer: { width: 0, height: 0 },
    });
  });
});

describe('the transient comparison checkpoint fence (CR4)', () => {
  const binding: TransientComparisonCheckpointBindingV1 = {
    canvasSize: { width: 800, height: 600, dpr: 2 },
    contextGeneration: 4,
    documentId: 'doc|with delimiters',
    drawingBuffer: { width: 1600, height: 1200 },
    viewport: { panX: 25, panY: -10, zoom: 1.25 },
    windowId: 'tab-1',
  };

  it('mints an opaque handle that only this module recognises', () => {
    const handle = transientComparisonCheckpointHandle('nonce-1');
    expect(isTransientComparisonCheckpointHandle(handle)).toBe(true);
    expect(transientComparisonCheckpointHandle('nonce-2')).not.toBe(handle);
    for (const value of ['', 'transient-checkpoint:', 'agent-history-1', 42, null, undefined, {}])
      expect(isTransientComparisonCheckpointHandle(value)).toBe(false);
  });

  it('is deterministic and carries every presentation dependency', () => {
    const key = transientComparisonCheckpointBindingKey(binding);
    expect(transientComparisonCheckpointBindingKey({ ...binding, canvasSize: { ...binding.canvasSize } }))
      .toBe(key);
    for (const variant of [
      { ...binding, windowId: 'tab-2' },
      { ...binding, documentId: 'other' },
      { ...binding, contextGeneration: 5 },
      { ...binding, viewport: { ...binding.viewport, zoom: 2 } },
      { ...binding, viewport: { ...binding.viewport, panX: 26 } },
      { ...binding, viewport: { ...binding.viewport, panY: -9 } },
      { ...binding, canvasSize: { ...binding.canvasSize, width: 801 } },
      { ...binding, canvasSize: { ...binding.canvasSize, height: 601 } },
      { ...binding, canvasSize: { ...binding.canvasSize, dpr: 1 } },
      { ...binding, drawingBuffer: { ...binding.drawingBuffer, width: 1601 } },
      { ...binding, drawingBuffer: { ...binding.drawingBuffer, height: 1201 } },
    ])
      expect(transientComparisonCheckpointBindingKey(variant)).not.toBe(key);
  });

  it('deliberately has NO document-revision dependency', () => {
    // The whole purpose of a checkpoint is that the document moves on beneath
    // it. Binding the revision would refuse the first comparison the operator
    // asks for — after the first edit — which is the moment it is most wanted.
    expect(transientComparisonCheckpointBindingKey(binding)).not.toContain('revision');
  });

  it('normalises hostile numeric input rather than producing NaN keys', () => {
    const key = transientComparisonCheckpointBindingKey({
      ...binding,
      canvasSize: { width: Number.NaN, height: 600, dpr: Number.NaN },
      contextGeneration: Number.POSITIVE_INFINITY,
      drawingBuffer: { width: -5, height: 1_200.4 },
      viewport: { panX: Number.NaN, panY: -0, zoom: Number.NaN },
    });
    expect(key).not.toContain('null');
    expect(JSON.parse(key)).toMatchObject({
      canvas: { dpr: 1, height: 600, width: 0 },
      contextGeneration: 0,
      drawingBuffer: { height: 1200, width: 0 },
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });
  });
});
