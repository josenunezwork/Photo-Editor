// @vitest-environment jsdom
/**
 * The effect strength (opacity) slider is a native History editor, not a display. It began its
 * History transaction on `pointerdown` only, so a keyboard nudge previewed straight into the live
 * document with no open draft: `commitEffectParamChange` found nothing to record and the change
 * became silently un-undoable. These tests drive the real Radix slider and the real editor store,
 * so a regression to a pointer-only gesture fails loudly.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { effectOpacityPercent } from '@/lib/effect/effectMeta';
import { historyIconForCommand } from '@/state/history';
import { createLutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ADJUSTMENT_DISCLOSURE_COPY } from './properties/AdjustmentDisclosure';
import { PropertiesPanel } from './PropertiesPanel';

const SLIDER_LABEL = 'Effect strength';
const PERCENT_LABEL = 'Effect strength percent';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const historySize = () => useEditorStore.getState().history.undoStack.length;
const lastHistoryLabel = () => {
  const entries = useEditorStore.getState().history.undoStack;
  return entries[entries.length - 1]?.label;
};

function renderOpacityEditor(startingOpacity = 0.5, effectType: AdjustmentOpType = 'exposure') {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer(effectType);

  const document = useEditorStore.getState().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find((layer) => layer.id === layerId)!.effects[0]!.id;

  useEditorStore.getState().setEffectOpacity(layerId, nodeId, startingOpacity);
  useEditorStore.getState().clearHistory();

  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );

  const disclosure = screen.getByRole('button', { name: ADJUSTMENT_DISCLOSURE_COPY.settings });
  if (disclosure.getAttribute('aria-expanded') !== 'true') fireEvent.click(disclosure);

  const node = () => useEditorStore.getState().document!.layers
    .find((layer) => layer.id === layerId)!.effects.find((effect) => effect.id === nodeId)!;
  const slider = () => screen.getByRole('slider', { name: SLIDER_LABEL });
  const sliderRoot = () => {
    const root = slider().closest('span.relative.flex');
    if (!(root instanceof HTMLElement)) throw new Error('Expected the Radix slider root');
    return root;
  };

  return { layerId, node, nodeId, opacity: () => node().opacity ?? 1, slider, sliderRoot };
}

/** Give a Radix slider root a measurable track and working pointer capture under jsdom. */
function stubPointerTrack(root: HTMLElement) {
  vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({
    left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {},
  });
  let captured = false;
  Object.defineProperties(root, {
    setPointerCapture: { configurable: true, value: () => { captured = true; } },
    hasPointerCapture: { configurable: true, value: () => captured },
    releasePointerCapture: { configurable: true, value: () => { captured = false; } },
  });
}

describe('PropertiesPanel effect opacity native history gestures', () => {
  it('records a keyboard nudge as one undoable command carrying the final value', async () => {
    const editor = renderOpacityEditor();
    const user = userEvent.setup();
    editor.slider().focus();

    await user.keyboard('{ArrowRight}');

    expect(editor.opacity()).toBeCloseTo(0.51, 5);
    expect(historySize()).toBe(1);
    expect(lastHistoryLabel()).toBe('Change Exposure opacity');
    expect(useEditorStore.getState().effectDraft).toBeNull();

    act(() => { useEditorStore.getState().undo(); });
    expect(editor.opacity()).toBeCloseTo(0.5, 5);

    act(() => { useEditorStore.getState().redo(); });
    expect(editor.opacity()).toBeCloseTo(0.51, 5);
  });

  it('groups held-key repeat into one transaction and starts a new one for the next press', () => {
    const editor = renderOpacityEditor();
    editor.slider().focus();

    for (let index = 0; index < 3; index++) {
      fireEvent.keyDown(editor.slider(), { key: 'ArrowRight', repeat: index > 0 });
    }

    expect(editor.opacity()).toBeCloseTo(0.53, 5);
    expect(historySize()).toBe(0);

    fireEvent.keyUp(editor.slider(), { key: 'ArrowRight' });

    expect(historySize()).toBe(1);
    expect(editor.opacity()).toBeCloseTo(0.53, 5);

    fireEvent.keyDown(editor.slider(), { key: 'ArrowLeft' });
    fireEvent.keyUp(editor.slider(), { key: 'ArrowLeft' });

    expect(historySize()).toBe(2);
    expect(editor.opacity()).toBeCloseTo(0.52, 5);

    act(() => { useEditorStore.getState().undo(); });
    expect(editor.opacity()).toBeCloseTo(0.53, 5);

    act(() => { useEditorStore.getState().undo(); });
    expect(editor.opacity()).toBeCloseTo(0.5, 5);
  });

  it('settles a changed keyboard gesture on focus loss but starts none on focus alone', async () => {
    const editor = renderOpacityEditor();
    const user = userEvent.setup();

    editor.slider().focus();
    await user.tab();
    expect(historySize()).toBe(0);
    expect(useEditorStore.getState().effectDraft).toBeNull();

    editor.slider().focus();
    fireEvent.keyDown(editor.slider(), { key: 'ArrowRight' });
    fireEvent.blur(editor.slider());

    expect(historySize()).toBe(1);
    expect(useEditorStore.getState().effectDraft).toBeNull();
    expect(editor.opacity()).toBeCloseTo(0.51, 5);
  });

  it('keeps the pointer drag on one command without overwriting the original undo value', () => {
    const editor = renderOpacityEditor();
    const root = editor.sliderRoot();
    stubPointerTrack(root);

    fireEvent.pointerDown(root, { pointerId: 1, clientX: 20, button: 0 });
    fireEvent.pointerMove(root, { pointerId: 1, clientX: 70 });

    expect(editor.opacity()).toBeCloseTo(0.7, 5);
    expect(historySize()).toBe(0);

    fireEvent.pointerUp(root, { pointerId: 1, clientX: 70 });
    fireEvent.lostPointerCapture(root, { pointerId: 1 });

    expect(historySize()).toBe(1);
    expect(lastHistoryLabel()).toBe('Change Exposure opacity');

    act(() => { useEditorStore.getState().undo(); });
    expect(editor.opacity()).toBeCloseTo(0.5, 5);

    act(() => { useEditorStore.getState().redo(); });
    expect(editor.opacity()).toBeCloseTo(0.7, 5);
  });

  it('names the effect in the History entry and keeps it under Adjust whatever its name contains', async () => {
    const editor = renderOpacityEditor(0.5, 'unsharp-mask');
    const user = userEvent.setup();
    editor.slider().focus();
    await user.keyboard('{ArrowRight}');

    expect(lastHistoryLabel()).toBe('Change Unsharp Mask opacity');
    expect(historyIconForCommand(useEditorStore.getState().history.undoStack.at(-1) ?? null)).toBe('adjustment');

    const percent = screen.getByRole('spinbutton', { name: PERCENT_LABEL });
    fireEvent.change(percent, { target: { value: '30' } });
    fireEvent.blur(percent);

    expect(editor.opacity()).toBeCloseTo(0.3, 5);
    expect(lastHistoryLabel()).toBe('Change Unsharp Mask opacity');
    expect(historyIconForCommand(useEditorStore.getState().history.undoStack.at(-1) ?? null)).toBe('adjustment');
  });

  it('prints strength once, as a percentage, and names it on the closed heading', () => {
    const editor = renderOpacityEditor(0.6);
    expect(editor.slider().getAttribute('aria-valuetext')).toBe('60%');
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: PERCENT_LABEL }).value).toBe('60');
    const heading = screen.getByRole('button', { name: ADJUSTMENT_DISCLOSURE_COPY.settings });
    expect(heading.textContent).toBe(ADJUSTMENT_DISCLOSURE_COPY.settings);
    fireEvent.click(heading);
    expect(heading.textContent).toBe(ADJUSTMENT_DISCLOSURE_COPY.settings + 'Strength 60%');
    fireEvent.click(heading);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Reset Strength' }));
    expect(editor.opacity()).toBe(1);
    expect(historySize()).toBe(1);
  });

  it('leaves the adjacent percent field on its own command path without a stray draft', async () => {
    const editor = renderOpacityEditor();
    const user = userEvent.setup();
    const percent = screen.getByRole('spinbutton', { name: PERCENT_LABEL });

    await user.click(percent);
    expect(useEditorStore.getState().effectDraft).toBeNull();

    fireEvent.change(percent, { target: { value: '40' } });
    fireEvent.blur(percent);

    expect(editor.opacity()).toBeCloseTo(0.4, 5);
    expect(effectOpacityPercent(editor.node())).toBe(40);
    expect(historySize()).toBe(1);
    expect(useEditorStore.getState().effectDraft).toBeNull();
  });
});

describe('PropertiesPanel 3D LUT editor', () => {
  it('names the imported LUT read-only and offers no control that could unlink it', async () => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    const cube = { title: 'Warm Film', size: 2, domainMin: [0, 0, 0] as const, domainMax: [1, 1, 1] as const, data: new Float32Array(24).fill(0.5) };
    const asset = await createLutAsset('lut-warm', cube);
    const before = useEditorStore.getState().document!;
    expect(useEditorStore.getState().addLutEffect(asset, { documentId: before.id, revision: before.revision, layerId: before.activeLayerId! })).toBe(true);
    const layerId = before.activeLayerId!;
    const lutNode = () => useEditorStore.getState().document!.layers.find((layer) => layer.id === layerId)!.effects[0]!;
    const linked = { ...lutNode().params };
    expect(linked.assetId).toBe('lut-warm');

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    expect(screen.getByText('Warm Film')).toBeTruthy();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByText('No imported asset')).toBeNull();
    expect(screen.queryByText('LUT Asset')).toBeNull();
    expect(screen.queryByText('LUT Digest')).toBeNull();
    expect(lutNode().params).toEqual(linked);
  });
});
