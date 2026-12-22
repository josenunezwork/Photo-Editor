// @vitest-environment jsdom
/**
 * The Inspector effect stack is a model editor, not a decorative list. These
 * tests drive its real controls and assert the resulting document state so a
 * disconnected button, inverted target, or render-only update fails loudly.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_INSPECTOR_DISCLOSURE_PREFS,
  persistInspectorDisclosurePrefs,
} from '@/lib/shell/panelDock';
import { ADJUSTMENT_HISTOGRAM_UNAVAILABLE_COPY } from '@/lib/shell/autoEnhanceCopy';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import type { Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { PropertiesPanel } from './PropertiesPanel';
import { EFFECT_WORKSPACE_COPY } from './properties/effectWorkspaceCopy';
import { LOOK_EXCLUSION_COPY, SAVE_LOOK_COPY, lookChosenCount } from './properties/saveLookCopy';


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

function button(name: string): HTMLElement {
  const control = screen.getByRole('button', { name });

  if (!(control instanceof HTMLElement)) {
    throw new Error('Expected a button named ' + name);
  }

  return control;
}

function disabled(name: string): boolean {
  const control = button(name);
  return control.hasAttribute('disabled') || control.getAttribute('aria-disabled') === 'true';
}

function numericInputBesideSlider(name: string): HTMLInputElement {
  const bar = screen.getByRole('slider', { name });
  // A fill or bipolar bar has no always-visible field: Enter opens its typed-value field.
  if (bar.closest('[data-fill-bar]')) {
    fireEvent.keyDown(bar, { key: 'Enter' });
    return screen.getByLabelText(name + ' value') as HTMLInputElement;
  }
  let container: HTMLElement | null = bar;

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
  expect(button('Layer styles 0 styles').getAttribute('aria-expanded')).toBe('false');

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
  it('counts only portable effects for Save Look and refuses a changed owner at submit', () => {
    renderEffectStack();
    act(() => useEditorStore.getState().addEffectToActiveLayer('3d-lut'));

    // Looks starts expanded by default so Save Look is reachable immediately.
    const save = button('Save 2 effects as an effect preset');
    expect(save.hasAttribute('disabled')).toBe(false);
    fireEvent.click(save);
    const dialog = screen.getByRole('dialog', { name: 'Save Effect Preset' });
    expect(dialog.textContent).toContain(lookChosenCount(2));
    expect(dialog.textContent).toContain(LOOK_EXCLUSION_COPY.lut);

    const submit = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit).not.toBeNull();
    const originalCount = useEditorStore.getState().customPresets.length;
    fireEvent.click(submit as HTMLButtonElement);
    const saved = useEditorStore.getState().customPresets;
    expect(saved).toHaveLength(originalCount + 1);
    expect(saved[saved.length - 1]?.nodes).toHaveLength(2);
    expect(saved[saved.length - 1]?.nodes.some((node) => node.type === '3d-lut')).toBe(false);
    // A confirmed save closes onto the new look; it does not stop at a second screen.
    expect(screen.queryByRole('dialog', { name: SAVE_LOOK_COPY.title })).toBeNull();
    expect(globalThis.document.querySelector(`[data-look-preset-id="${saved[saved.length - 1]!.id}"]`)).not.toBeNull();

    fireEvent.click(button('Save 2 effects as an effect preset'));
    const nextDialog = screen.getByRole('dialog', { name: 'Save Effect Preset' });
    const beforeCount = useEditorStore.getState().customPresets.length;
    const staleSubmit = nextDialog.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(staleSubmit).not.toBeNull();
    staleSubmit?.addEventListener('click', () => useEditorStore.getState().newDocument(160, 90, 'transparent'), { once: true });
    fireEvent.click(staleSubmit as HTMLButtonElement);
    expect(useEditorStore.getState().customPresets).toHaveLength(beforeCount);
    expect(screen.queryByRole('dialog', { name: 'Save Effect Preset' })).toBeNull();
  });

  it('discards a numeric effect draft when the same node IDs move to another document', () => {
    const fixture = renderEffectStack();
    const input = numericInputBesideSlider('Vibrance');
    fireEvent.change(input, { target: { value: '0.8' } });
    expect(effectById(fixture.vibranceId).params.vibrance).not.toBe(0.8);

    const before = useEditorStore.getState().document;
    if (!before) throw new Error('Expected a document');
    act(() => useEditorStore.getState().setDocument({ ...before, id: 'new-effect-draft-owner' }));

    fireEvent.click(button('Select Vibrance adjustment'));
    const replacement = numericInputBesideSlider('Vibrance');
    expect(replacement).not.toBe(input);
    expect(replacement.value).toBe(String(effectById(fixture.vibranceId).params.vibrance));
    fireEvent.blur(replacement);
    expect(effectById(fixture.vibranceId).params.vibrance).not.toBe(0.8);
  });

  it('reorders both ways and moves the disabled boundaries with the nodes', () => {
    const fixture = renderEffectStack();

    expect(effectIds()).toEqual([fixture.brightnessId, fixture.vibranceId]);
    fireEvent.click(button('Select Brightness-Contrast adjustment'));
    expect(disabled('Move Brightness-Contrast up')).toBe(true);
    fireEvent.click(button('Select Vibrance adjustment'));
    expect(disabled('Move Vibrance down')).toBe(true);

    fireEvent.click(button('Move Vibrance up'));

    expect(effectIds()).toEqual([fixture.vibranceId, fixture.brightnessId]);
    expect(disabled('Move Vibrance up')).toBe(true);
    fireEvent.click(button('Select Brightness-Contrast adjustment'));
    expect(disabled('Move Brightness-Contrast down')).toBe(true);
    fireEvent.click(button('Select Vibrance adjustment'));

    fireEvent.click(button('Move Vibrance down'));

    expect(effectIds()).toEqual([fixture.brightnessId, fixture.vibranceId]);
    expect(useEditorStore.getState().history.undoStack.slice(-2).map((entry) => entry.label)).toEqual([
      'Reorder effect',
      'Reorder effect',
    ]);
  });

  it('toggles one node without bypassing or changing its sibling', () => {
    const fixture = renderEffectStack();

    fireEvent.click(button('Hide Vibrance adjustment'));

    expect(effectById(fixture.vibranceId).enabled).toBe(false);
    expect(effectById(fixture.brightnessId).enabled).toBe(true);
    // Off is shown by the dimmed label, not a highlighted eye: the button is a plain one whose name flips.
    expect(button('Show Vibrance adjustment').hasAttribute('aria-pressed')).toBe(false);
    expect(button('Select Vibrance adjustment').classList.contains('opacity-50')).toBe(true);
    expect(button('Select Brightness-Contrast adjustment').classList.contains('opacity-50')).toBe(false);

    fireEvent.click(button('Show Vibrance adjustment'));

    expect(effectById(fixture.vibranceId).enabled).toBe(true);
    expect(useEditorStore.getState().history.undoStack.slice(-2).map((entry) => entry.label)).toEqual([
      'Toggle effect',
      'Toggle effect',
    ]);
  });

  it('puts the eye first and the position number last, in a 40px row', () => {
    renderEffectStack();
    const select = button('Select Vibrance adjustment');
    const row = select.closest<HTMLElement>('[data-effect-drag-id]');
    expect(row).not.toBeNull();
    expect(row?.className).toContain('grid-cols-[28px_minmax(0,1fr)_22px]');
    expect(row?.className).toContain('min-h-10');
    expect(row?.className).not.toContain('min-h-[38px]');
    const [first, middle, last] = Array.from(row?.children ?? []).filter((child) => !child.className.includes('absolute'));
    expect(first?.getAttribute('aria-label')).toBe('Hide Vibrance adjustment');
    expect(middle).toBe(select);
    expect(last?.textContent).toBe('2');
  });

  // The bypass control's copy is derived from how many nodes are ENABLED, not how many exist, and
  // `effectStackToggleMeta` returns three different labels across that range (all-enabled,
  // some-enabled, none-enabled). `effectMeta.test.ts` pins the helper; nothing pinned the panel
  // passing it a correctly filtered count — replacing the `.filter(effect => effect.enabled)` with
  // a bare `.length` left every test green. This is the wiring, not the helper.
  it('derives the bypass control from the enabled count rather than the node count', () => {
    renderEffectStack();

    expect(button('Hide 2 adjustments on Background')).toBeTruthy();

    fireEvent.click(button('Hide Vibrance adjustment'));

    // The mixed state names the DISABLED count, which a bare `.length` can never produce: with an
    // unfiltered count the helper always takes the all-enabled branch and says "Hide" instead.
    expect(button('Show 1 adjustment on Background')).toBeTruthy();

    fireEvent.click(button('Hide Brightness-Contrast adjustment'));

    expect(button('Show 2 adjustments on Background')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Hide \d/ })).toBeNull();
  });

  it('edits the selected node parameter through the numeric control', () => {
    const fixture = renderEffectStack();

    const vibranceValue = numericInputBesideSlider('Vibrance');
    fireEvent.change(vibranceValue, { target: { value: '0.35' } });
    // The parameter field holds a draft until blur or Enter; the commit is the blur.
    fireEvent.blur(vibranceValue);

    expect(effectById(fixture.vibranceId).params.vibrance).toBe(0.35);
    expect(effectById(fixture.brightnessId).params.brightness).toBe(0);
    expect(lastHistoryLabel()).toBe('Vibrance: Vibrance');
  });

  it('removes the selected node and recomputes both boundaries for the survivor', () => {
    const fixture = renderEffectStack();

    fireEvent.click(button('Delete Vibrance adjustment'));

    expect(effectIds()).toEqual([fixture.brightnessId]);
    expect(useEditorStore.getState().selectedEffectId).toBe(fixture.brightnessId);
    expect(disabled('Move Brightness-Contrast up')).toBe(true);
    expect(disabled('Move Brightness-Contrast down')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Hide Vibrance adjustment' })).toBeNull();
    expect(lastHistoryLabel()).toBe('Delete effect');
  });
});

describe('PropertiesPanel effect row actions', () => {
  /**
   * Duplicate and Delete shipped as bare 'Duplicate node' / 'Delete node', so a five-effect stack
   * offered five identically named Delete buttons for an action that removes a node immediately,
   * with no confirmation. Their siblings — Move, Enable/Disable — already name the effect. These
   * assertions pin every row control to its own effect.
   */
  it('names the effect on every row control, so no two rows share a name', () => {
    renderEffectStack();

    for (const effect of ['Brightness-Contrast', 'Vibrance']) {
      fireEvent.click(button('Select ' + effect + ' adjustment'));
      expect(button('Duplicate ' + effect + ' adjustment')).toBeTruthy();
      expect(button('Delete ' + effect + ' adjustment')).toBeTruthy();
    }

    expect(screen.queryByRole('button', { name: 'Delete node' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duplicate node' })).toBeNull();
  });

  it('duplicates the effect its own button names', () => {
    const fixture = renderEffectStack();

    fireEvent.click(button('Select Brightness-Contrast adjustment'));
    fireEvent.click(button('Duplicate Brightness-Contrast adjustment'));

    const types = activeLayer().effects.map((effect) => effect.type);
    expect(types).toEqual(['brightness-contrast', 'brightness-contrast', 'vibrance']);
    expect(effectIds()[0]).toBe(fixture.brightnessId);
  });
});

describe('PropertiesPanel effects card copy', () => {
  function soloControl(): HTMLElement {
    const control = globalThis.document.querySelector('[data-effect-solo-control="true"]');

    if (!(control instanceof HTMLElement)) {
      throw new Error('Expected the Solo control');
    }

    return control;
  }

  /** The paragraph the Solo control points at — found through the wiring, not a literal id. */
  function soloHelp(): HTMLElement {
    const id = soloControl().getAttribute('aria-describedby');
    const help = id ? globalThis.document.getElementById(id) : null;

    if (!help) {
      throw new Error('Expected the Solo control to describe an existing element');
    }

    return help;
  }

  /**
   * Round 3's Stop rule — a control that describes an escape route appears only while there is
   * something to escape from. The sentence must stay in the accessibility tree in both states,
   * because it is the Solo button's description; only its footprint is conditional.
   */
  it('keeps the Solo help line announceable but off screen until Solo is on', () => {
    const fixture = renderEffectStack();

    expect(soloHelp().className).toContain('sr-only');
    expect(soloHelp().textContent).toBe(EFFECT_WORKSPACE_COPY.soloHelp);

    const documentId = useEditorStore.getState().document?.id;

    act(() => {
      useEditorStore.setState({
        selectedEffectId: fixture.vibranceId,
        effectSoloTarget: documentId
          ? { documentId, layerId: fixture.layerId, nodeId: fixture.vibranceId }
          : null,
      });
    });

    expect(soloHelp().className).not.toContain('sr-only');
    expect(soloHelp().className).toContain('text-accent-hover');
    expect(soloHelp().textContent).toBe(EFFECT_WORKSPACE_COPY.soloHelp);
  });

  it('leads with raster adjustments and puts the remembered transform before source details', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    persistInspectorDisclosurePrefs({ ...DEFAULT_INSPECTOR_DISCLOSURE_PREFS, position: true });
    const before = useEditorStore.getState().history.undoStack.length;
    const { container } = render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    const effects = container.querySelector('[data-inspector-primary="effects"]')!;
    const position = container.querySelector('[data-inspector-section="position"]')!;
    const source = container.querySelector('[data-inspector-section="source-provenance"]')!;
    expect(effects.compareDocumentPosition(position) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(position.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(position.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    expect(source.querySelector('button')?.getAttribute('aria-expanded')).toBe('false');
    const starts = ['Brightness-Contrast', 'Levels', 'Curves'].map(name => screen.getByRole('button', { name }));
    // Three chips are wider than the dock's 240 px minimum; they wrap rather than run off its edge.
    expect(starts[0].parentElement?.className).toContain('flex-wrap');
    expect(starts.every(button => button.parentElement === starts[0].parentElement)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before);
  });

  it('renders exactly one empty state for a layer with no effects', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // One Meta line over the quick adds; the header's "None yet" carries the count.
    expect(screen.getByText('Start with one of these')).toBeTruthy();
    expect(screen.getAllByText('None yet')).toHaveLength(1);
    // The dashed box that used to sit directly under the card's own empty state.
    expect(screen.queryByText('Select or add an adjustment node')).toBeNull();
  });
});

describe('PropertiesPanel effect solo target', () => {
  /**
   * The panel renders two readings of "the selected effect". `selectedNode` falls back to
   * `effects[0]` so the stack always has a highlighted row and the node editor always has
   * something to edit; the Solo control, `setEffectSoloTarget` (workspaceSlice.ts) and the
   * canvas preview gate (CanvasView.tsx) all key on the store's `selectedEffectId`, which
   * every layer selection clears. What keeps the two readings equal is the panel's own
   * reconciliation effect: a null `selectedEffectId` is selected forward to `effects[0]`.
   *
   * Delete that effect and Solo says "Select an effect" about the effect the panel is
   * visibly editing. Deriving Solo from the fallback instead would be worse: the store
   * refuses a solo target whose node is not `selectedEffectId`, so the button would look
   * live and do nothing. This pins the reconciliation, which is the only fix that works
   * from inside this panel.
   */
  it('names the effect the panel is showing after a plain layer selection', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    useEditorStore.getState().addEffectToActiveLayer('vibrance');
    const effectsLayerId = activeLayer().id;
    const firstEffectId = activeLayer().effects[0]?.id;
    useEditorStore.getState().addLayer();
    useEditorStore.getState().setActiveLayer(effectsLayerId);

    // The store clears the selection on every layer change, including this one.
    expect(useEditorStore.getState().selectedEffectId).toBeNull();

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // The node editor is editing the first effect...
    expect(screen.getByRole('slider', { name: 'Brightness' })).toBeTruthy();
    // ...and Solo names that same effect rather than refusing to name one.
    expect(button('Solo preview Brightness-Contrast adjustment')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select an effect to use Solo preview' })).toBeNull();
    // The two readings agree in the store as well, which is what the solo gates compare.
    expect(useEditorStore.getState().selectedEffectId).toBe(firstEffectId);
  });

  it('keeps the store-side refusal when the shown effect is the only active one', () => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('brightness-contrast');
    const effectsLayerId = activeLayer().id;
    useEditorStore.getState().addLayer();
    useEditorStore.getState().setActiveLayer(effectsLayerId);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    expect(button('Brightness-Contrast is already the only adjustment showing on Background')).toBeTruthy();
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

it('puts parameters immediately after the compact heading and keeps management collapsed', () => {
  renderEffectStack();
  const toolbar = document.querySelector('[data-selected-effect-toolbar]')!;
  const editor = document.querySelector('[data-effect-editor]')!;
  expect(editor.previousElementSibling).toBe(toolbar);
  const management = toolbar.querySelector('details')!;
  expect(management.open).toBe(false);
  // The on/off eye sits in the header beside Back, not behind the menu.
  const eye = toolbar.querySelector('[data-selected-effect-state]');
  expect(eye).not.toBeNull();
  expect(management.contains(eye)).toBe(false);
});

it('surfaces Add Contact Shadow for an unlocked, unmasked raster layer without expanding Layer styles', () => {
  act(() => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  const button = screen.getByRole('button', { name: CONTACT_SHADOW_COPY.menu });
  expect(button).toBeTruthy();
  expect(button.closest('[data-inspector-contact-shadow]')).not.toBeNull();
  expect(screen.getByRole('button', { name: /^Layer styles / }).getAttribute('aria-expanded')).toBe('false');
});

it('seats Add Contact Shadow as a quiet text row directly above Layer styles, and keeps Looks free of a repeated Presets label', () => {
  act(() => {
    useEditorStore.getState().newDocument(40, 30, 'transparent');
    persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  const button = screen.getByRole('button', { name: CONTACT_SHADOW_COPY.menu });
  const row = button.closest('[data-inspector-contact-shadow]')!;
  const layerStyles = screen.getByRole('button', { name: /^Layer styles / });
  expect(row.nextElementSibling?.contains(layerStyles)).toBe(true);
  expect(button.className).toContain('min-h-7');
  expect(button.className).toContain('text-secondary');
  expect(button.className).not.toContain('bg-button-fill');
  expect(button.className).not.toContain('w-full rounded bg-');
  expect(button.querySelector('svg')).not.toBeNull();
  // The Looks help stays as the preset search's description for screen readers only.
  const help = globalThis.document.getElementById('look-preset-audition-help')!;
  expect(help.className).toContain('sr-only');
  expect(screen.queryByText('Presets', { selector: 'span' })).toBeNull();
});
