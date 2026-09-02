// @vitest-environment jsdom
/**
 * The Inspector effect stack is a model editor, not a decorative list. These
 * tests drive its real controls and assert the resulting document state so a
 * disconnected button, inverted target, or render-only update fails loudly.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY } from '@/lib/shell/autoEnhanceCopy';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';

class ResizeObserverMock {
  disconnect() {}
  observe() {}
  unobserve() {}
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);

interface EffectStackFixture {
  brightnessId: string;
  layerId: string;
  vibranceId: string;
}

function activeLayer(): Layer {
  const state = useEditorStore.getState();
  const layer = state.document?.layers.find((candidate) => candidate.id === state.document?.activeLayerId);

  if (!layer) {
    throw new Error('Expected an active layer');
  }

  return layer;
}

function effectIds(): string[] {
  return activeLayer().effects.map((effect) => effect.id);
}

function lastHistoryLabel(): string | undefined {
  const entries = useEditorStore.getState().history.undoStack;
  return entries[entries.length - 1]?.label;
}

function effectById(nodeId: string) {
  const effect = activeLayer().effects.find((candidate) => candidate.id === nodeId);

  if (!effect) {
    throw new Error('Expected effect ' + nodeId);
  }

  return effect;
}

function button(name: string): HTMLButtonElement {
  const control = screen.getByRole('button', { name });

  if (!(control instanceof HTMLButtonElement)) {
    throw new Error('Expected a button named ' + name);
  }

  return control;
}

function numericInputBesideSlider(name: string): HTMLInputElement {
  let container: HTMLElement | null = screen.getByRole('slider', { name });

  while (container) {
    const input = container.querySelector('input[type="number"]');
    if (input instanceof HTMLInputElement) return input;
    container = container.parentElement;
  }

  throw new Error('Expected a numeric input beside ' + name);
}

function renderEffectStack(): EffectStackFixture {
  useEditorStore.getState().newDocument(160, 90, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
  useEditorStore.getState().addEffectToActiveLayer('vibrance');

  const layer = activeLayer();
  const [brightness, vibrance] = layer.effects;

  if (!brightness || !vibrance) {
    throw new Error('Expected two effects');
  }

  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );

  // The two high-denominator sections explicitly deferred by IMP59 stay closed.
  expect(button('Position & transform 0, 0 · 160×90').getAttribute('aria-expanded')).toBe('false');
  expect(button('Layer Styles 0 styles').getAttribute('aria-expanded')).toBe('false');

  return {
    brightnessId: brightness.id,
    layerId: layer.id,
    vibranceId: vibrance.id,
  };
}

beforeEach(() => {
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('PropertiesPanel effect stack', () => {
  it('reorders both ways and moves the disabled boundaries with the nodes', () => {
    const fixture = renderEffectStack();

    expect(effectIds()).toEqual([fixture.brightnessId, fixture.vibranceId]);
    expect(button('Move Brightness-Contrast up').disabled).toBe(true);
    expect(button('Move Vibrance down').disabled).toBe(true);

    fireEvent.click(button('Move Vibrance up'));

    expect(effectIds()).toEqual([fixture.vibranceId, fixture.brightnessId]);
    expect(button('Move Vibrance up').disabled).toBe(true);
    expect(button('Move Brightness-Contrast down').disabled).toBe(true);

    fireEvent.click(button('Move Vibrance down'));

    expect(effectIds()).toEqual([fixture.brightnessId, fixture.vibranceId]);
    expect(useEditorStore.getState().history.undoStack.slice(-2).map((entry) => entry.label)).toEqual([
      'Reorder effect',
      'Reorder effect',
    ]);
  });

  it('toggles one node without bypassing or changing its sibling', () => {
    const fixture = renderEffectStack();

    fireEvent.click(button('Disable Vibrance effect'));

    expect(effectById(fixture.vibranceId).enabled).toBe(false);
    expect(effectById(fixture.brightnessId).enabled).toBe(true);
    expect(button('Enable Vibrance effect').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(button('Enable Vibrance effect'));

    expect(effectById(fixture.vibranceId).enabled).toBe(true);
    expect(useEditorStore.getState().history.undoStack.slice(-2).map((entry) => entry.label)).toEqual([
      'Toggle effect',
      'Toggle effect',
    ]);
  });

  // The bypass control's copy is derived from how many nodes are ENABLED, not how many exist, and
  // `effectStackToggleMeta` returns three different labels across that range (all-enabled,
  // some-enabled, none-enabled). `effectMeta.test.ts` pins the helper; nothing pinned the panel
  // passing it a correctly filtered count — replacing the `.filter(effect => effect.enabled)` with
  // a bare `.length` left every test green. This is the wiring, not the helper.
  it('derives the bypass control from the enabled count rather than the node count', () => {
    renderEffectStack();

    expect(button('Bypass 2 effect nodes on Background')).toBeTruthy();

    fireEvent.click(button('Disable Vibrance effect'));

    // The mixed state names the DISABLED count, which a bare `.length` can never produce: with an
    // unfiltered count the helper always takes the all-enabled branch and says "Bypass" instead.
    expect(button('Enable 1 effect node on Background')).toBeTruthy();

    fireEvent.click(button('Disable Brightness-Contrast effect'));

    expect(button('Enable 2 effect nodes on Background')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Bypass / })).toBeNull();
  });

  it('edits the selected node parameter through the numeric control', () => {
    const fixture = renderEffectStack();

    fireEvent.change(numericInputBesideSlider('Vibrance'), { target: { value: '0.35' } });

    expect(effectById(fixture.vibranceId).params.vibrance).toBe(0.35);
    expect(effectById(fixture.brightnessId).params.brightness).toBe(0);
    expect(lastHistoryLabel()).toBe('Change effect parameter');
  });

  it('removes the selected node and recomputes both boundaries for the survivor', () => {
    const fixture = renderEffectStack();
    const deleteButtons = screen.getAllByRole('button', { name: 'Delete node' });

    fireEvent.click(deleteButtons[1] as HTMLButtonElement);

    expect(effectIds()).toEqual([fixture.brightnessId]);
    expect(useEditorStore.getState().selectedEffectId).toBe(fixture.brightnessId);
    expect(button('Move Brightness-Contrast up').disabled).toBe(true);
    expect(button('Move Brightness-Contrast down').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Disable Vibrance effect' })).toBeNull();
    expect(lastHistoryLabel()).toBe('Delete effect');
  });
});

describe('PropertiesPanel histogram availability', () => {
  it('explains an adjustment layer histogram instead of leaving a blank surface', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addAdjustmentLayer('curves');
    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /^Histogram / }));

    // The Curves editor also publishes a role="status" point-count region
    // (wave 4b's keyboard route), so this query must name the histogram's own
    // message rather than assuming a single live region on the panel.
    const status = screen
      .getAllByRole('status')
      .find((node) => node.textContent === ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY.message);
    expect(status).toBeTruthy();
    expect(screen.getByRole('button', {
      name: 'Histogram ' + ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY.summary,
    })).toBeTruthy();
  });
});
