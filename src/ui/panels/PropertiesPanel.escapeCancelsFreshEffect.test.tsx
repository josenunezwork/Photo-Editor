// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { createId } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { PropertiesPanel } from './PropertiesPanel';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

const effects = () => {
  const doc = useEditorStore.getState().document!;
  return doc.layers.find(layer => layer.id === doc.activeLayerId)!.effects;
};
const history = () => useEditorStore.getState().history;

function openFresh(type: AdjustmentOpType) {
  useEditorStore.getState().newDocument(40, 30, 'white');
  useEditorStore.getState().addEffectToActiveLayer('vibrance');
  useEditorStore.getState().clearHistory();
  const { container } = render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
  act(() => useEditorStore.getState().addEffectToActiveLayer(type));
  const node = effects().at(-1)!;
  expect(node.type).toBe(type);
  expect(history().undoStack).toHaveLength(1);
  const region = container.querySelector<HTMLElement>(`[data-effect-editor="${node.id}"]`);
  if (!region) throw new Error('effect editor did not open');
  return { node, region };
}

describe('Escape in a freshly added parameterised adjustment or filter panel', () => {
  it.each([
    'levels',
    'curves',
    'hue-saturation',
    'exposure',
    'color-balance',
    'gaussian-blur',
    'sharpen',
    'film-grain',
  ] as const)('removes an untouched %s with no History entry left', (type) => {
    const { node, region } = openFresh(type);
    region.focus();

    fireEvent.keyDown(region, { key: 'Escape' });

    expect(effects().map(node => node.type)).toEqual(['vibrance']);
    expect(history().undoStack).toHaveLength(0);
    expect(history().redoStack).toHaveLength(0);
    expect(useEditorStore.getState().selectedEffectId).not.toBe(node.id);
  });

  it('hands focus to Add once the cancelled editor has gone', async () => {
    const { region } = openFresh('curves');
    region.focus();
    fireEvent.keyDown(region, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement?.closest('[data-inspector-effects-header]')).not.toBeNull());
    expect(document.activeElement?.getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('does not cancel a zero-parameter instant effect like Invert on Escape', () => {
    const { region } = openFresh('invert-perceptual');
    region.focus();

    fireEvent.keyDown(region, { key: 'Escape' });

    expect(effects().map(effect => effect.type)).toEqual(['vibrance', 'invert-perceptual']);
    expect(history().undoStack).toHaveLength(1);
  });

  it('does not cancel a freshly imported 3D LUT on Escape', async () => {
    useEditorStore.getState().newDocument(40, 30, 'white');
    useEditorStore.getState().addEffectToActiveLayer('vibrance');
    useEditorStore.getState().clearHistory();
    const { container } = render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    const doc = useEditorStore.getState().document!;
    const asset = await createLutAsset(createId('lut'), {
      title: 'Keep Me',
      size: 2,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
      data: new Float32Array([
        0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0,
        0, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1,
      ]),
    });
    act(() => {
      expect(useEditorStore.getState().addLutEffect(asset, {
        documentId: doc.id,
        revision: doc.revision,
        layerId: doc.activeLayerId!,
      })).toBe(true);
    });
    const node = effects().at(-1)!;
    const region = container.querySelector<HTMLElement>(`[data-effect-editor="${node.id}"]`)!;
    region.focus();

    fireEvent.keyDown(region, { key: 'Escape' });

    expect(effects().map(effect => effect.type)).toEqual(['vibrance', '3d-lut']);
    expect(history().undoStack).toHaveLength(1);
  });

  it('keeps an effect whose settings were changed', () => {
    const { node, region } = openFresh('levels');
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().setEffectParam(layerId, node.id, 'space', 'linear'));
    const depth = history().undoStack.length;

    fireEvent.keyDown(region, { key: 'Escape' });

    expect(effects().map(effect => effect.type)).toEqual(['vibrance', 'levels']);
    expect(history().undoStack).toHaveLength(depth);
  });

  it('keeps an untouched effect whose addition is no longer the newest History entry', () => {
    const { region } = openFresh('curves');
    act(() => useEditorStore.getState().selectAll());

    fireEvent.keyDown(region, { key: 'Escape' });

    expect(effects().map(effect => effect.type)).toEqual(['vibrance', 'curves']);
    expect(history().undoStack).toHaveLength(2);
  });
});
