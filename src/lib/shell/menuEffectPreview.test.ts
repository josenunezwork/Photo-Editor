import { registerProgramWarmup } from './programWarmupRequest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OP_DEFINITIONS } from '@/engine/ops/registry';
import { measurementOf } from '@/lib/effect/measuredOnPhoto';
import { newNodeForPhoto } from '@/lib/effect/patternSize';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { autoColorMap, autoContrastMap, autoLevelsMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import { createBlankDocument } from '@/model/Document';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { LookPresetPreviewRequest } from './lookPresetPreview';
import { emptyHistogramData } from '@/model/Histogram';
import { createGroupLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createLookPresetPreview, documentForLookPresetPreview } from './lookPresetPreview';
import { publishCanvasDraftPresence } from './canvasDraftPresence';
import { menuEffectPreviewBinding, menuEffectPreviewPreset } from './menuEffectPreview';

const histogram = emptyHistogramData();
histogram.sampleCount = 20;
histogram.red[50] = histogram.green[70] = histogram.blue[90] = histogram.luminance[60] = 10;
histogram.red[150] = histogram.green[170] = histogram.blue[190] = histogram.luminance[160] = 10;
beforeEach(() => {
  useEditorStore.setState({ document: null, documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch + 1, resourceBridge: null, automationDocumentIsolationActive: false, automationIsolationQuarantine: null, effectDraft: null, opacityDraft: null });
  useEditorStore.getState().setDocument(createBlankDocument(20, 20));
  useEditorStore.getState().clearHistory();
});

afterEach(() => publishCanvasDraftPresence(false));

describe('menu effect presets', () => {
  it.each(['levels', 'color', 'contrast', 'white-balance'] as const)('matches the %s command math and refuses absent or empty histograms', (auto) => {
    const preset = menuEffectPreviewPreset({ auto }, auto, () => histogram)!;
    const params = preset.nodes[0]!.params!;
    if (auto === 'white-balance') expect(params).toMatchObject(autoWhiteBalanceGains(histogram));
    else expect(params.levels).toEqual((auto === 'levels' ? autoLevelsMap : auto === 'color' ? autoColorMap : autoContrastMap)(histogram));
    expect(menuEffectPreviewPreset({ auto }, auto, () => null)).toBeNull();
    expect(menuEffectPreviewPreset({ auto }, auto, () => emptyHistogramData())).toBeNull();
  });
  it('uses the settings each filter starts with on this photo without sampling pixels, except document-owned LUTs and Smooth Skin', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const capture = vi.fn();
    for (const op of Object.values(OP_DEFINITIONS)) {
      const preset = menuEffectPreviewPreset({ type: op.type }, op.label, capture);
      // Smooth Skin finds its area only when it is chosen; without it a preview would smooth the whole photo.
      if (op.type === '3d-lut' || op.type === 'smooth-skin') expect(preset).toBeNull();
      else expect(preset?.nodes[0]?.params).toEqual(newNodeForPhoto(op.type, { height: 20, width: 20 }).params);
    }
    expect(capture).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
  it('previews a selected document and commits the staged effect as one witnessed command', () => {
    useEditorStore.getState().selectAll();
    useEditorStore.getState().clearHistory();
    const before = useEditorStore.getState();
    let audition = before.document!;
    const render = vi.fn((request: LookPresetPreviewRequest) => {
      if (request.kind === 'show') audition = documentForLookPresetPreview(before.document!, createLookPresetPreview(before.document!, request.layerId, request.preset, nextTransientRenderRevision(0)));
      return true;
    });
    const fallback = vi.fn();
    const item = menuEffectPreviewBinding({ type: 'film-grain' }, 'Film Grain', render, fallback);
    expect(item.preview.show()).toBe(true);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    item.preview.hide();
    expect(render).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'hide' }));
    const serialize = vi.spyOn(JSON, 'stringify');
    try {
      item.onSelect();
      const serializedDocuments = serialize.mock.calls.filter(([value]) => value instanceof Float32Array
        || (typeof value === 'object' && value !== null && 'layers' in value && 'selection' in value));
      expect(serializedDocuments.length, 'JSON.stringify calls that received a document or pixel buffer').toBe(0);
    } finally {
      serialize.mockRestore();
    }
    const after = useEditorStore.getState();
    expect(after.document!.layers).toEqual(audition.layers);
    expect(after.document!.selection).toBe(before.document!.selection);
    expect(after.history.undoStack).toHaveLength(1);
    expect(after.document!.revision).toBe(before.document!.revision + 1);
    expect(after.history.undoStack[0]?.label).toBe('Add Film Grain');
    const command = after.history.undoStack[0]!;
    expect(readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.step).toMatchObject({ type: 'minted-effect-add', op: 'film-grain' });
    expect(fallback).not.toHaveBeenCalled();
    after.undo();
    expect(useEditorStore.getState().document).toBe(before.document);
  });
  it('keeps the ordinary click path when no preview has been prepared', () => {
    const fallback = vi.fn();
    menuEffectPreviewBinding({ auto: 'contrast' }, 'Auto Contrast', () => true, fallback).onSelect();
    expect(fallback).toHaveBeenCalledOnce();
  });
  it('refuses missing documents, group targets and active isolation', () => {
    const item = menuEffectPreviewBinding({ type: 'invert-perceptual' }, 'Invert', () => true, vi.fn());
    const source = useEditorStore.getState().document!;
    useEditorStore.setState({ document: null });
    expect(item.preview.show()).toBe(false);
    useEditorStore.setState({ document: { ...source, activeLayerId: null } });
    expect(item.preview.show()).toBe(false);
    const group = createGroupLayer({ name: 'Group', width: 20, height: 20 });
    useEditorStore.setState({ document: { ...source, layers: [group], activeLayerId: group.id } });
    expect(item.preview.show()).toBe(false);
    useEditorStore.setState({ document: source, automationDocumentIsolationActive: true });
    expect(item.preview.show()).toBe(false);
  });
  it('refuses active effect, opacity and quarantine sessions without touching History', () => {
    const state = useEditorStore.getState();
    const item = menuEffectPreviewBinding({ type: 'invert-perceptual' }, 'Invert', () => true, vi.fn());
    for (const key of ['effectDraft', 'opacityDraft', 'automationIsolationQuarantine'] as const) {
      useEditorStore.setState({ [key]: {} });
      expect(item.preview.show()).toBe(false);
      expect(useEditorStore.getState().history).toBe(state.history);
      useEditorStore.setState({ [key]: null, documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch + 1 });
    }
  });
  it('leaves an existing canvas draft in place and refuses a click if a draft appears later', () => {
    const preview = vi.fn(() => true);
    const item = menuEffectPreviewBinding({ type: 'invert-perceptual' }, 'Invert', preview, vi.fn());
    publishCanvasDraftPresence(true);
    expect(item.preview.show()).toBe(false);
    expect(preview).not.toHaveBeenCalled();
    publishCanvasDraftPresence(false);
    expect(item.preview.show()).toBe(true);
    publishCanvasDraftPresence(true);
    item.onSelect();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
  it('captures auto values once for both preview and application', () => {
    const capture = vi.fn(() => histogram);
    useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
    const item = menuEffectPreviewBinding({ auto: 'contrast' }, 'Auto Contrast', () => true, vi.fn());
    expect(item.preview.show()).toBe(true);
    item.onSelect();
    expect(capture).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    const [node] = useEditorStore.getState().document!.layers[0]!.effects;
    expect(node!.params.levels).toEqual(autoContrastMap(histogram));
    // Without this Paste Adjustments would give another photo these values instead of measuring it.
    expect(measurementOf(node!)?.command).toBe('Auto Contrast');
  });
  it('does not apply a prepared preview after document, history, epoch or renderer drift', () => {
    for (const drift of ['document', 'history', 'epoch', 'renderer'] as const) {
      const state = useEditorStore.getState();
      const fallback = vi.fn();
      const commit = vi.fn(state.commitDocumentChange);
      useEditorStore.setState({ commitDocumentChange: commit });
      const item = menuEffectPreviewBinding({ type: 'invert-perceptual' }, 'Invert', () => true, fallback);
      expect(item.preview.show()).toBe(true);
      if (drift === 'document') useEditorStore.setState({ document: { ...state.document! } });
      if (drift === 'history') useEditorStore.setState({ history: { ...state.history } });
      if (drift === 'epoch') useEditorStore.setState({ documentReplacementEpoch: state.documentReplacementEpoch + 1 });
      if (drift === 'renderer') useEditorStore.setState({ resourceBridge: {} as NonNullable<typeof state.resourceBridge> });
      item.onSelect();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(fallback).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
      useEditorStore.setState({ commitDocumentChange: state.commitDocumentChange });
    }
  });
});


it('prepares exact auto values without showing or changing the document, then reuses them', () => {
  const capture = vi.fn(() => histogram);
  useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
  const before = useEditorStore.getState();
  const render = vi.fn(() => true);
  const binding = menuEffectPreviewBinding({ auto: 'contrast' }, 'Auto Contrast', render, vi.fn());
  expect(binding.preview.prepare()).toBe(true);
  expect(binding.preview.prepare()).toBe(true);
  expect(capture).toHaveBeenCalledOnce();
  expect(render).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  expect(binding.preview.show()).toBe(true);
  expect(capture).toHaveBeenCalledOnce();
  expect(render).toHaveBeenCalledOnce();
});

it('does not prepare without a document or while another draft owns the canvas', () => {
  const capture = vi.fn(() => histogram);
  useEditorStore.setState({ resourceBridge: { captureHistogram: capture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']> });
  const before = useEditorStore.getState();
  const render = vi.fn(() => true);
  const binding = menuEffectPreviewBinding({ auto: 'contrast' }, 'Auto Contrast', render, vi.fn());
  useEditorStore.setState({ document: null });
  expect(binding.preview.prepare()).toBe(false);
  useEditorStore.setState({ document: before.document });
  publishCanvasDraftPresence(true);
  expect(binding.preview.prepare()).toBe(false);
  expect(capture).not.toHaveBeenCalled();
  expect(render).not.toHaveBeenCalled();
  expect(useEditorStore.getState().history).toBe(before.history);
});


it('keeps the normal click handler when values were prepared without an audition', () => {
  const fallback = vi.fn();
  const before = useEditorStore.getState();
  const binding = menuEffectPreviewBinding({ type: 'film-grain' }, 'Film Grain', () => true, fallback);
  expect(binding.preview.prepare()).toBe(true);
  binding.onSelect();
  expect(fallback).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('requires a new audition before applying newly prepared values after source drift', () => {
  const fallback = vi.fn();
  const before = useEditorStore.getState();
  const binding = menuEffectPreviewBinding({ type: 'film-grain' }, 'Film Grain', () => true, fallback);
  expect(binding.preview.show()).toBe(true);
  binding.preview.hide();
  useEditorStore.setState({ documentReplacementEpoch: before.documentReplacementEpoch + 1 });
  expect(binding.preview.prepare()).toBe(true);
  binding.onSelect();
  expect(fallback).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('prepares menu programs with document dimensions without showing or committing a preview', () => {
  const enqueue = vi.fn();
  const release = registerProgramWarmup({ enqueue }, () => true);
  const before = useEditorStore.getState();
  const render = vi.fn(() => true);
  try {
    const binding = menuEffectPreviewBinding({ type: 'emboss' }, 'Emboss', render, vi.fn());
    expect(binding.preview.prepare()).toBe(true);
    expect(enqueue).toHaveBeenCalledWith([expect.objectContaining({ type: 'emboss', params: newNodeForPhoto('emboss', { height: 20, width: 20 }).params })], 20, 20);
    expect(render).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  } finally { release(); }
});

it('still prepares preview data without a scheduler, and rejects unavailable preview targets before enqueueing', () => {
  const binding = menuEffectPreviewBinding({ type: 'emboss' }, 'Emboss', () => true, vi.fn());
  expect(binding.preview.prepare()).toBe(true);
  const enqueue = vi.fn();
  const release = registerProgramWarmup({ enqueue }, () => true);
  try {
    publishCanvasDraftPresence(true);
    expect(binding.preview.prepare()).toBe(false);
    expect(enqueue).not.toHaveBeenCalled();
  } finally { release(); }
});

it('skips Auto White Balance preview when the photo is already neutral', () => {
  const neutralHistogram = { ...histogram, neutral: [1, 1, 1] as const };
  expect(menuEffectPreviewPreset({ auto: 'white-balance' }, 'Auto White Balance', () => neutralHistogram)).toBeNull();
});

it('uses captureHistogramAsync without blocking on sync captureHistogram for auto previews', async () => {
  const syncCapture = vi.fn(() => histogram);
  let resolveAsync!: (value: typeof histogram | null) => void;
  const asyncCapture = vi.fn(() => new Promise<typeof histogram | null>((resolve) => { resolveAsync = resolve; }));
  useEditorStore.setState({
    resourceBridge: { captureHistogram: syncCapture, captureHistogramAsync: asyncCapture } as unknown as NonNullable<ReturnType<typeof useEditorStore.getState>['resourceBridge']>,
  });
  const render = vi.fn(() => true);
  const fallback = vi.fn();
  const item = menuEffectPreviewBinding({ auto: 'levels' }, 'Auto Levels', render, fallback);

  // Preparing and clicking before async finishes never invokes sync capture and falls back to async command.
  expect(item.preview.prepare()).toBe(false);
  expect(syncCapture).not.toHaveBeenCalled();
  expect(asyncCapture).toHaveBeenCalledOnce();
  item.onSelect();
  expect(fallback).toHaveBeenCalledOnce();

  // Hovering while pending shows the preview once async resolves, and clicking commits without sync capture.
  expect(item.preview.show()).toBe(false);
  resolveAsync(histogram);
  await Promise.resolve();
  expect(render).toHaveBeenCalledWith(expect.objectContaining({ kind: 'show' }));
  expect(syncCapture).not.toHaveBeenCalled();
  item.onSelect();
  expect(fallback).toHaveBeenCalledOnce();
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  expect(measurementOf(useEditorStore.getState().document!.layers[0]!.effects[0]!)?.command).toBe('Auto Levels');
});
