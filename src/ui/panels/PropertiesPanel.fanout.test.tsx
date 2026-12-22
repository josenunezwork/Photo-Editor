// @vitest-environment jsdom
/**
 * A Properties slider drag publishes a new live document on every pointer event. The panel
 * shell (effect stack, looks, layer sections) and the status bar show no parameter values, so
 * a drag tick must re-render only the dragged control: not the panel, not the sibling
 * parameter, not the opacity row, not the status bar. An opacity drag tick re-renders only the
 * opacity control and the effect row's percentage. Commit and cancel re-render them once.
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const renders = vi.hoisted(() => ({ panel: 0, statusBar: 0, scalar: {} as Record<string, number>, opacitySlider: 0 }));

// PropertiesPanel calls useCanvasActions once per render; nothing under its node editor does.
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>();
  return { ...actual, useCanvasActions: () => { renders.panel += 1; return actual.useCanvasActions(); } };
});
// StatusBar is the only caller of the memory readout.
vi.mock('@/lib/document/documentStatusCopy', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/document/documentStatusCopy')>();
  return {
    ...actual,
    documentMemoryStatusMeta: (...args: Parameters<typeof actual.documentMemoryStatusMeta>) => {
      renders.statusBar += 1;
      return actual.documentMemoryStatusMeta(...args);
    },
  };
});
vi.mock('./properties/ParameterSliderControls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./properties/ParameterSliderControls')>();
  return {
    ...actual,
    ScalarSliderControl: (props: ComponentProps<typeof actual.ScalarSliderControl>) => {
      renders.scalar[props.spec.name] = (renders.scalar[props.spec.name] ?? 0) + 1;
      return <actual.ScalarSliderControl {...props} />;
    },
    EffectDraftSlider: (props: ComponentProps<typeof actual.EffectDraftSlider>) => {
      if (props.label === 'Effect strength') renders.opacitySlider += 1;
      return <actual.EffectDraftSlider {...props} />;
    },
  };
});

// Exposure and Black level now draw as bipolar bars; each render of one still counts under its parameter's name.
vi.mock('./properties/custom/BipolarBar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./properties/custom/BipolarBar')>();
  return {
    ...actual,
    BipolarBar: (props: ComponentProps<typeof actual.BipolarBar>) => {
      const name = props.label === 'Black level' ? 'blackLevel' : props.label.toLowerCase();
      renders.scalar[name] = (renders.scalar[name] ?? 0) + 1;
      return <actual.BipolarBar {...props} />;
    },
  };
});

import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { StatusBar } from '@/ui/layout/StatusBar';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

const store = () => useEditorStore.getState();
const TICKS = 20;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS });
  store().setDocument(null);
});

afterEach(() => {
  const draft = store().effectDraft;
  if (draft?.phase === 'conflict') store().keepEffectDraftCurrentState(draft.token);
  else if (draft) store().cancelEffectParamChange(draft.token);
  cleanup();
  store().setDocument(null);
  vi.unstubAllGlobals();
});

function openExposure() {
  act(() => {
    store().newDocument(40, 30, 'transparent');
    store().addEffectToActiveLayer('exposure');
    store().clearHistory();
  });
  const document = store().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
        <StatusBar />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  const node = () => store().document!.layers.find((layer) => layer.id === layerId)!.effects.find((effect) => effect.id === nodeId)!;
  return { layerId, nodeId, node };
}

function resetCounts() {
  renders.panel = 0; renders.statusBar = 0; renders.scalar = {}; renders.opacitySlider = 0;
}

function dragExposure(layerId: string, nodeId: string) {
  const begun = store().beginEffectParamChange(layerId, nodeId, 'param');
  if (begun.status !== 'started') throw new Error('Expected an effect draft');
  for (let tick = 1; tick <= TICKS; tick += 1) {
    act(() => { expect(store().previewEffectParam(begun.token, 'exposure', tick / 10).status).toBe('previewed'); });
  }
  return begun.token;
}

describe('Properties slider drag fan-out', () => {
  it('re-renders only the dragged control on each tick, and the panel once on commit', () => {
    const { layerId, nodeId, node } = openExposure();
    expect(screen.getByRole('slider', { name: 'Exposure' })).toBeTruthy();
    resetCounts();

    const token = dragExposure(layerId, nodeId);
    expect(node().params.exposure).toBe(2);
    // The dragged control followed every tick and shows the live value.
    expect(renders.scalar.exposure).toBe(TICKS);
    expect(screen.getByRole('slider', { name: 'Exposure' }).getAttribute('aria-valuenow')).toBe('2');
    // Nothing else re-rendered.
    expect(renders.panel).toBe(0);
    expect(renders.scalar.blackLevel ?? 0).toBe(0);
    expect(renders.opacitySlider).toBe(0);
    expect(renders.statusBar).toBe(0);

    act(() => { expect(store().commitEffectParamChange(token).status).toBe('committed'); });
    expect(renders.panel).toBeGreaterThanOrEqual(1);
    expect(renders.statusBar).toBeGreaterThanOrEqual(1);
    expect(store().history.undoStack).toHaveLength(1);
    expect(screen.getByRole('slider', { name: 'Exposure' }).getAttribute('aria-valuenow')).toBe('2');

    // Undo restores the pre-drag value on screen: the held document is never shown stale.
    act(() => { store().undo(); });
    expect(node().params.exposure).toBe(0);
    expect(screen.getByRole('slider', { name: 'Exposure' }).getAttribute('aria-valuenow')).toBe('0');
  });

  it('shows the restored value after a cancelled drag', () => {
    const { layerId, nodeId, node } = openExposure();
    const token = dragExposure(layerId, nodeId);
    act(() => { store().cancelEffectParamChange(token); });
    expect(node().params.exposure).toBe(0);
    expect(screen.getByRole('slider', { name: 'Exposure' }).getAttribute('aria-valuenow')).toBe('0');
  });

  it('re-renders only the opacity control and the effect row percentage on an opacity drag tick', () => {
    const { layerId, nodeId, node } = openExposure();
    const rowText = () => document.querySelector(`[data-effect-select-id="${nodeId}"]`)!.textContent!;
    const opacitySlider = () => screen.getByRole('slider', { hidden: true, name: 'Effect strength' });
    expect(rowText()).not.toContain('%');
    resetCounts();

    const begun = store().beginEffectParamChange(layerId, nodeId, 'opacity');
    if (begun.status !== 'started') throw new Error('Expected an effect draft');
    for (let tick = 1; tick <= TICKS; tick += 1) {
      act(() => { expect(store().previewEffectOpacity(begun.token, 1 - tick / 40).status).toBe('previewed'); });
    }
    expect(node().opacity).toBe(0.5);
    // The opacity control and the row's percentage follow every tick ...
    expect(renders.opacitySlider).toBe(TICKS);
    expect(opacitySlider().getAttribute('aria-valuenow')).toBe('0.5');
    expect(screen.getByRole('spinbutton', { hidden: true, name: 'Effect strength percent' })).toHaveProperty('value', '50');
    expect(rowText()).toContain('50%');
    // ... and nothing else re-rendered: not the panel, not a parameter control, not the status bar.
    expect(renders.panel).toBe(0);
    expect(renders.scalar.exposure ?? 0).toBe(0);
    expect(renders.scalar.blackLevel ?? 0).toBe(0);
    expect(renders.statusBar).toBe(0);

    act(() => { expect(store().commitEffectParamChange(begun.token).status).toBe('committed'); });
    expect(renders.panel).toBeGreaterThanOrEqual(1);
    expect(store().history.undoStack).toHaveLength(1);
    expect(rowText()).toContain('50%');

    act(() => { store().undo(); });
    expect(node().opacity ?? 1).toBe(1);
    expect(rowText()).not.toContain('%');
    expect(opacitySlider().getAttribute('aria-valuenow')).toBe('1');
  });

  it('shows the restored opacity after a cancelled opacity drag', () => {
    const { layerId, nodeId } = openExposure();
    const rowText = () => document.querySelector(`[data-effect-select-id="${nodeId}"]`)!.textContent!;
    const begun = store().beginEffectParamChange(layerId, nodeId, 'opacity');
    if (begun.status !== 'started') throw new Error('Expected an effect draft');
    act(() => { store().previewEffectOpacity(begun.token, 0.4); });
    expect(rowText()).toContain('40%');
    act(() => { store().cancelEffectParamChange(begun.token); });
    expect(rowText()).not.toContain('%');
    expect(screen.getByRole('slider', { hidden: true, name: 'Effect strength' }).getAttribute('aria-valuenow')).toBe('1');
  });
});
