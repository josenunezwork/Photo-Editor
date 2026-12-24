// @vitest-environment jsdom
/** Escape during a panel drag must leave the document, Undo and Redo exactly as they were (see expectEscapeLeavesNoTrace). */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import { DEFAULT_INSPECTOR_DISCLOSURE_PREFS, persistInspectorDisclosurePrefs } from '@/lib/shell/panelDockView';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { expectEscapeLeavesNoTrace, seedRedoStep } from '@/test/cancelledGesture';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { DraftNumberInput, TooltipProvider } from '@/ui/primitives';

import { LayerOpacityControl } from './LayerOpacityControl';
import { MASK_PROPERTIES_COPY } from './maskPropertiesCopy';
import { MaskProperties } from './MaskProperties';
import { BlendIfWidget } from './properties/BlendIfWidget';
import { ParamControlList } from './properties/ParamControl';
import { EffectDraftSlider } from './properties/ParameterSliderControls';
import { useEffectDraftGesture } from './properties/useEffectDraftGesture';
import { PropertiesPanel } from './PropertiesPanel';

const SIZE = 200;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    readonly isPrimary = true;
    readonly pointerType = 'mouse';
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  const captures = new WeakMap<Element, number>();
  Object.defineProperties(Element.prototype, {
    scrollIntoView: { configurable: true, value: vi.fn() },
    setPointerCapture: { configurable: true, value(this: Element, id: number) { captures.set(this, id); } },
    hasPointerCapture: { configurable: true, value(this: Element, id: number) { return captures.get(this) === id; } },
    releasePointerCapture: { configurable: true, value(this: Element) { captures.delete(this); } },
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    { x: 0, y: 0, left: 0, top: 0, right: SIZE, bottom: SIZE, width: SIZE, height: SIZE, toJSON: () => ({}) });
  persistInspectorDisclosurePrefs(DEFAULT_INSPECTOR_DISCLOSURE_PREFS);
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  for (const name of ['scrollIntoView', 'setPointerCapture', 'hasPointerCapture', 'releasePointerCapture']) {
    Reflect.deleteProperty(Element.prototype, name);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const at = (x: number, y = x) => ({ button: 0, buttons: 1, clientX: x, clientY: y, pointerId: 1 });

/** A mouse press as a browser delivers it: pointerdown, then focus moves to the pressed control. */
function press(target: Element, x: number, y = x): void {
  fireEvent.pointerDown(target, at(x, y));
  act(() => target.closest<HTMLElement>('input, button, [tabindex]')?.focus());
}

/** Drags `target` (leftwards when it already sits at its maximum), cancels it, then drags on and lets go. */
function cancelDragOf(target: Element): void {
  const max = target.getAttribute('aria-valuemax');
  const way = max !== null && max === target.getAttribute('aria-valuenow') ? -1 : 1;
  // A curve point moves by the pointer's travel, so the one already at the bottom has to be dragged up.
  const up = /output 0$/.test(name(target)) ? -1 : 1;
  // A dial is taken by its ring: from its middle this path has one direction, which is one value.
  const start = target.hasAttribute('data-dial') ? 160 : 100;
  const point = (travel: number) => at(start + way * travel, 100 + up * travel / 2);
  expectEscapeLeavesNoTrace({
    drag: () => {
      press(target, start, 100);
      fireEvent.pointerMove(target, point(20));
      fireEvent.pointerMove(target, point(45));
    },
    release: () => {
      fireEvent.pointerMove(target, point(60));
      fireEvent.pointerUp(target, { ...point(60), buttons: 0 });
    },
  });
}

function activeLayer(): Layer {
  const layer = activeLayerOf(useEditorStore.getState().document);
  if (!layer) throw new Error('Expected an active layer');
  return layer;
}

function OpParameters({ nodeId, type }: { nodeId: string; type: AdjustmentOpType }) {
  const layer = useEditorStore((state) => activeLayerOf(state.document))!;
  const node = layer.effects.find((effect) => effect.id === nodeId)!;
  const gestures = useEffectDraftGesture(layer.id, nodeId);
  return <TooltipProvider>
    <EffectDraftSlider createGesture={gestures.opacity} label="Strength" max={1} min={0} step={0.01} value={node.opacity ?? 1} />
    <ParamControlList createGesture={gestures.parameter} createGroupGesture={gestures.group} histogram={null} node={node}
      setParam={(name, value) => useEditorStore.getState().setEffectParam(layer.id, nodeId, name, value)}
      specs={getOpDefinition(type).params} />
  </TooltipProvider>;
}

function renderOp(type: AdjustmentOpType): void {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer(type);
  seedRedoStep();
  render(<OpParameters nodeId={activeLayer().effects[0]!.id} type={type} />);
}

const name = (element: Element) => element.getAttribute('aria-label') ?? element.textContent ?? '';

/** Every handle, name scrub and figure of an op. The white-balance pad draws two sliders under one draggable field. */
const DRAGGABLE = [
  '[role="slider"]:not([aria-label="White balance"] *)', '[data-testid="white-balance-field"]', '[data-curve-point-id]',
  'button.cursor-ew-resize', 'input[type="number"].cursor-ew-resize', 'input[inputmode].cursor-ew-resize',
].join(',');

describe('Escape during an adjustment drag', () => {
  // One op per kind of control the registry plans, so each control is dragged at least once.
  it.each<[AdjustmentOpType, string]>([
    ['brightness-contrast', 'sliders and Strength'], ['levels', 'Levels markers'], ['curves', 'Curves points'],
    ['hue-saturation', 'Hue ring'], ['gradient-map', 'gradient stops'], ['threshold', 'threshold track'],
    ['channel-mixer', 'mixer tiles'], ['color-temperature', 'white balance field'], ['waves', 'wave scope'],
    ['motion-blur', 'angle dial'], ['posterize', 'notches'], ['gaussian-blur', 'radius'], ['vignette', 'point and size pads'],
  ])('%s: %s', (type) => {
    renderOp(type);
    const targets = () => [...globalThis.document.querySelectorAll(DRAGGABLE)];
    const failures: string[] = [];
    const count = targets().length;
    expect(count).toBeGreaterThan(1);
    for (let index = 0; index < count; index += 1) {
      const target = targets()[index]!;
      try {
        cancelDragOf(target);
      } catch (error) {
        failures.push(target.tagName + ' ' + name(target) + ': ' + (error as Error).message.split('\n')[0]!);
      }
    }
    expect(failures).toEqual([]);
  });
});

describe('Escape during a layer drag', () => {
  function LayerControls() {
    const document = useEditorStore((state) => state.document)!;
    const layer = activeLayerOf(document)!;
    return <TooltipProvider>
      <LayerOpacityControl label="Opacity" layerId={layer.id} mixed={false} tooltip="Opacity" value={layer.opacity * 100} />
      <BlendIfWidget layer={layer} />
      <MaskProperties documentId={document.id} layer={layer} maskActive />
    </TooltipProvider>;
  }

  function renderLayer(): void {
    const document = createBlankDocument(40, 30);
    document.layers[0]!.hasMask = true;
    document.layers[0]!.opacity = 0.5;
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setLayerBlendIf(document.layers[0]!.id, {
      channel: 'gray',
      thisLayer: { blackFull: 10, blackFade: 20, whiteFade: 200, whiteFull: 240 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
    });
    seedRedoStep();
    render(<LayerControls />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + MASK_PROPERTIES_COPY.properties) }));
  }

  it('opacity track', () => {
    renderLayer();
    cancelDragOf(globalThis.document.querySelector('[data-layer-opacity-control] [role="slider"]')!);
  });

  it('opacity readout', () => {
    renderLayer();
    cancelDragOf(globalThis.document.querySelector('[data-layer-opacity-control] [data-scrub-readout]')!);
  });

  it.each([0, 1, 2, 3])('Blend If thumb %i', (stop) => {
    renderLayer();
    cancelDragOf(globalThis.document.querySelector(`[data-blend-if-stop="${stop.toString()}"]`)!);
  });

  it.each([MASK_PROPERTIES_COPY.density, MASK_PROPERTIES_COPY.feather])('mask %s', (label) => {
    renderLayer();
    cancelDragOf(screen.getByRole('slider', { name: label }));
  });

  it('a held Blend If key', () => {
    renderLayer();
    const thumb = globalThis.document.querySelector<HTMLElement>('[data-blend-if-stop="1"]')!;
    act(() => thumb.focus());
    expectEscapeLeavesNoTrace({
      drag: () => { fireEvent.keyDown(thumb, { key: 'ArrowLeft' }); },
      release: () => { fireEvent.keyUp(thumb, { key: 'ArrowLeft' }); fireEvent.blur(thumb); },
    });
  });
});

describe('Escape during a layer-style drag', () => {
  beforeEach(() => {
    useEditorStore.getState().newDocument(160, 90, 'transparent');
    useEditorStore.getState().addLayerStyle('drop-shadow');
    render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Layer styles 1 style' }));
    seedRedoStep();
  });

  it('track', () => { cancelDragOf(screen.getByRole('slider', { name: 'Drop Shadow Distance' })); });
  it('name', () => { cancelDragOf(screen.getByRole('button', { name: 'Reset Drop Shadow Distance' })); });
});

/** A dialog-style field: dragging its label types into the field, and only leaving the field writes the document. */
it('Escape during a number field label scrub leaves no trace', () => {
  useEditorStore.getState().newDocument(40, 30, 'transparent');
  seedRedoStep();
  const { id } = activeLayer();
  render(<DraftNumberInput label="Opacity" max={100} min={0} step={1} value={50}
    onCommit={(next) => useEditorStore.getState().setLayerOpacity(id, next / 100)} />);
  const field = screen.getByLabelText<HTMLInputElement>('Opacity');
  const label = screen.getByText('Opacity');
  expectEscapeLeavesNoTrace({
    drag: () => { fireEvent.pointerDown(label, at(100)); fireEvent.pointerMove(label, at(120)); },
    isLive: () => field.value !== '50',
    release: () => { fireEvent.pointerMove(label, at(140)); fireEvent.pointerUp(label, at(140)); fireEvent.blur(field); },
  });
  expect(field.value).toBe('50');
});
