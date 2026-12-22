// @vitest-environment jsdom
/**
 * The Inspector's text quick actions must stay findable without reading like a manual.
 *
 * UX11 turned the four framing actions into one row of icon buttons whose accessible name
 * and tooltip are the full action name, and kept *Rasterize text layer* as the one labelled,
 * danger-tinted button behind a rule and a sentence saying what it costs. These tests pin
 * both halves, plus where the instructions that used to sit in paragraphs now live.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PropertiesPanel } from './PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import * as textRenderModule from '@/lib/text/text';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { SELECTED_TEXT_FORMAT_COPY } from '@/ui/panels/properties/selectedTextFormattingCopy';
import { TEXT_METRIC_ENTRY_COPY } from '@/ui/panels/properties/textMetricEntryCopy';
import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';


/**
 * jsdom has no 2D canvas, and a text layer is rasterized through one. The stub only has to
 * be good enough to let `addTextLayer` produce pixels — nothing here asserts on them.
 */
function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    clearRect: () => {},
    fillStyle: '#000000',
    fillText: () => {},
    font: '',
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(1, width * height * 4)),
    }),
    measureText: (text: string) => ({ width: text.length * 8 }),
    textAlign: 'left',
    textBaseline: 'top',
  };

  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

const FRAMING_ACTIONS = [
  'Center text in canvas',
  'Fit text to canvas',
  'Fit text to canvas width',
  'Text to selection',
] as const;
const DESTRUCTIVE_ACTION = 'Rasterize text layer';

let restoreCanvas: (() => void) | null = null;

type TextDraftCanvasActions = Pick<CanvasActions, 'hasInlineTextDraft' | 'showToast' | 'updateInlineTextStyle'>;

let publishInlineTextStyle: ReturnType<typeof useCanvasActionsRegistry>['publishInlineTextStyle'];

function CanvasActionsFixture({ actions }: { actions: TextDraftCanvasActions }) {
  const { setActions, ...registry } = useCanvasActionsRegistry();
  publishInlineTextStyle = registry.publishInlineTextStyle;
  useLayoutEffect(() => { setActions(actions as CanvasActions); }, [actions, setActions]);
  return null;
}

function renderInspectorWithTextLayer(actions?: TextDraftCanvasActions): void {
  useEditorStore.getState().newDocument(120, 60, 'transparent');
  useEditorStore.getState().addTextLayer({ content: 'Headline' });

  render(
    <CanvasActionsProvider>
      {actions && <CanvasActionsFixture actions={actions} />}
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function quickAction(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

/** A renderer stand-in that keeps each layer's pixels, so a text edit can publish, be undone and be counted. */
function checkedBridge(sources: Map<string, Uint8Array>): LayerResourceBridge {
  return {
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {}, applyImage: () => {}, applyMask: () => {},
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {}, createLayer: () => {},
    createMask: () => {}, deleteMask: () => {}, disposeBackup: (id) => { sources.delete(id); }, disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {},
    getPerfStats: () => null, invalidateEffectCache: () => {}, invalidateEffectCaches: () => {},
    copyLayerChecked: (from, to) => { const pixels = sources.get(from); if (!pixels) return false; sources.set(to, pixels.slice()); return true; },
    restoreLayerChecked: (from, to) => { const pixels = sources.get(from); if (!pixels) return false; sources.set(to, pixels.slice()); return true; },
    replaceLayer: () => {},
    replaceLayerPixelsChecked: (target, _w, _h, pixels) => { sources.set(target.id, pixels.slice()); return true; },
    replaceMask: () => {}, resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: () => {}, rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {},
  };
}

/** The Digital layout card. It renders in exactly one position, never both. */
function layoutSection(): HTMLElement {
  const sections = globalThis.document.querySelectorAll('[data-layout-frame-controls]');

  if (sections.length !== 1) {
    throw new Error('Expected exactly one layout frame section, saw ' + sections.length.toString());
  }

  const section = sections[0];

  if (!(section instanceof HTMLElement)) {
    throw new Error('Expected an element');
  }

  return section;
}

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  useEditorStore.getState().setDocument(null);
});

afterEach(() => {
  // This suite does not rely on RTL's auto-cleanup: without it every `getByRole` after the
  // first test sees two copies of the Inspector and fails on ambiguity rather than on the
  // thing under test.
  cleanup();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
  restoreCanvas?.();
  restoreCanvas = null;
});

describe('Inspector text quick actions', () => {
  it('keeps a canvas draft committable when Inspector text controls are used', () => {
    let draftDocumentId: string | undefined;
    const hasInlineTextDraft = vi.fn((documentId: string) => documentId === draftDocumentId);
    const showToast = vi.fn();
    renderInspectorWithTextLayer({ hasInlineTextDraft, showToast });
    const before = useEditorStore.getState();
    const document = before.document!;
    const layerId = before.activeLayerId!;
    draftDocumentId = document.id;

    const right = screen.getByRole('radio', { name: 'Align text right' });
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) }));
    for (const control of [
      right, quickAction('Center text in canvas'), quickAction('Text to selection'), quickAction(DESTRUCTIVE_ACTION),
      quickAction('Nudge layer right 1 px'),
    ]) {
      fireEvent.click(control);
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history).toBe(before.history);
    }
    expect(hasInlineTextDraft.mock.calls).toEqual(Array.from({ length: 5 }, () => [document.id]));
    expect(showToast.mock.calls.map(call => call.slice(0, 2))).toEqual(Array.from({ length: 5 }, () => [textPlacementCopy.finishCanvasDraft, 'info']));

    act(() => {
      expect(before.commitTextSplices(layerId, {
        documentId: document.id,
        expectedDocument: document,
        baseRevision: document.revision,
        baseContent: 'Headline',
        finalContent: ' — local revision',
        splices: [{ start: 0, end: 'Headline'.length, insert: ' — local revision' }],
      })).toBe('committed');
      draftDocumentId = undefined;
    });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    act(() => before.undo());
    expect(useEditorStore.getState().document).toBe(document);

    fireEvent.click(right);
    expect(useEditorStore.getState().document?.layers.find(layer => layer.id === layerId)?.text?.align).toBe('right');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  });

  it('keeps Inspector content readable without opening a competing text draft', () => {
    const hasInlineTextDraft = vi.fn(() => true);
    const showToast = vi.fn();
    renderInspectorWithTextLayer({ hasInlineTextDraft, showToast });
    const before = useEditorStore.getState();
    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: textPlacementCopy.layerContent });

    act(() => input.focus());
    expect(globalThis.document.activeElement).toBe(input);
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '!', inputType: 'insertText' }));
    input.value = 'Headline!';
    fireEvent.input(input, { bubbles: true, inputType: 'insertText' });
    expect(input.value).toBe('Headline');
    act(() => input.blur());

    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(showToast.mock.calls.map(call => call.slice(0, 2))).toEqual(Array.from({ length: 2 }, () => [textPlacementCopy.finishCanvasDraft, 'info']));
  });

  it('places the text box coordinates and layer placement under different labels', () => {
    renderInspectorWithTextLayer();
    const state = useEditorStore.getState();
    const layerId = state.activeLayerId!;
    act(() => state.setLayerOffset(layerId, { x: 53, y: 27 }));
    const text = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.text!;
    expect(screen.getByText(textPlacementCopy.boxInLayer)).not.toBeNull();
    expect((screen.getByRole('spinbutton', { name: textPlacementCopy.boxX }) as HTMLInputElement).value).toBe(String(text.x));
    expect((screen.getByRole('spinbutton', { name: textPlacementCopy.boxY }) as HTMLInputElement).value).toBe(String(text.y));
    fireEvent.click(screen.getByRole('button', { name: new RegExp('^' + textPlacementCopy.canvasPosition) }));
    expect((screen.getByRole('spinbutton', { name: transformGeometryCopy.x }) as HTMLInputElement).value).toBe('53');
    expect((screen.getByRole('spinbutton', { name: transformGeometryCopy.y }) as HTMLInputElement).value).toBe('27');
  });

  it('keeps text first, source before effects, and the same flat empty state as a raster layer', () => {
    renderInspectorWithTextLayer();
    const text = document.querySelector('[data-inspector-primary="text"]')!;
    const source = document.querySelector('[data-inspector-section="source-provenance"]')!;
    const effects = document.querySelector('[data-inspector-primary="effects-secondary"]')!;
    expect(text.compareDocumentPosition(source) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(source.compareDocumentPosition(effects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // E2-2: one left-aligned Meta line over the quick adds, for every layer kind.
    const starts = screen.getByRole('button', { name: 'Brightness-Contrast' }).parentElement!;
    expect(starts.parentElement?.getAttribute('data-inspector-effects-empty')).toBe('true');
    expect(starts.parentElement?.className).not.toContain('text-center');
  });

  it('keeps document layout controls keyboard-reachable on a zero-layer document', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    useEditorStore.getState().deleteActiveLayer();
    render(<CanvasActionsProvider><TooltipProvider><PropertiesPanel /></TooltipProvider></CanvasActionsProvider>);
    // A document with no frame is not using the feature, so the section sits under the panel's
    // own empty state rather than in front of it — and stays reachable there.
    expect(layoutSection()).toBe(layoutSection().parentElement?.lastElementChild);
    const add = screen.getByRole('button', { name: 'Add frame' });
    add.focus();
    expect(globalThis.document.activeElement).toBe(add);
    fireEvent.click(add);
    // Once the document HAS a frame it is the first thing the Inspector shows.
    expect(layoutSection()).toBe([...layoutSection().parentElement!.children].find(child => !child.classList.contains('sr-only')));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(useEditorStore.getState().document?.layoutFrames).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Digital layout 2' }));
    for (const [name, value] of [['Columns', '6'], ['Gutter', '12']] as const) {
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
      fireEvent.blur(screen.getByLabelText(name));
    }
    expect(useEditorStore.getState().document?.layoutFrames).toMatchObject([
      expect.objectContaining({ name: 'Primary digital layout', columns: 12 }),
      expect.objectContaining({ name: 'Digital layout 2', columns: 6, gutter: 0 }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(useEditorStore.getState().document?.layoutFrames).toHaveLength(1);
  });
  it('puts the selected layer ahead of an unused digital layout frame', () => {
    renderInspectorWithTextLayer();

    // Ground truth G3: every opened photo used to open on "DIGITAL LAYOUT / No layout frame".
    expect(layoutSection()).toBe(layoutSection().parentElement?.lastElementChild);

    fireEvent.click(screen.getByRole('button', { name: 'Add frame' }));

    expect(layoutSection()).toBe([...layoutSection().parentElement!.children].find(child => !child.classList.contains('sr-only')));
  });

  it('names each framing icon in its accessible name and labels the destructive action on screen', () => {
    renderInspectorWithTextLayer();

    // Scan means fit; Maximize2 is kept for "open larger".
    expect(quickAction('Fit text to canvas').querySelector('svg')?.getAttribute('class')).toMatch(/lucide-scan\b(?!-)/);
    for (const name of FRAMING_ACTIONS) {
      const control = quickAction(name);
      expect(control.getAttribute('aria-label')).toBe(name);
      // Icon only: the name lives in the accessible name and the tooltip, not in a text row.
      expect(control.textContent).toBe('');
      expect(control.querySelector('svg')).not.toBeNull();
    }

    // The one action that ends editable type keeps its words on screen.
    expect(quickAction(DESTRUCTIVE_ACTION).textContent).toContain(DESTRUCTIVE_ACTION);
  });

  it('separates the destructive action from the framing actions', () => {
    renderInspectorWithTextLayer();

    const framingParent = quickAction(FRAMING_ACTIONS[0]).parentElement;
    const rasterize = quickAction(DESTRUCTIVE_ACTION);

    for (const name of FRAMING_ACTIONS) {
      expect(quickAction(name).parentElement).toBe(framingParent);
    }

    // Not merely a different node — a sibling block behind a rule, so the eye reads a break
    // before it reaches the one button that ends editable type.
    expect(rasterize.parentElement).not.toBe(framingParent);
    expect(rasterize.parentElement?.className).toContain('border-t');
  });

  it('carries the danger treatment at rest, and a non-colour warning in its tooltip', async () => {
    renderInspectorWithTextLayer();

    const rasterize = quickAction(DESTRUCTIVE_ACTION);

    expect(rasterize.className).toContain('hover:text-ai-error-raised');
    expect(rasterize.className).toContain('hover:bg-danger-surface');
    // Colour alone would fail WCAG 1.4.1, so the glyph is tinted AND the button's tooltip says
    // in words what rasterizing costs (one line on hover or focus, not a standing paragraph).
    expect(rasterize.querySelector('.text-danger')).not.toBeNull();
    expect(rasterize.parentElement?.textContent).not.toContain('Rasterizing keeps the pixels');
    act(() => rasterize.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe('Rasterizing keeps the pixels and ends editable type.');

    for (const name of FRAMING_ACTIONS) {
      expect(quickAction(name).className).not.toContain('danger');
    }
  });

  it('puts the four framing actions in one labelled row and never truncates the destructive label', () => {
    renderInspectorWithTextLayer();

    const row = screen.getByRole('group', { name: 'Place text' });
    expect(FRAMING_ACTIONS.map(name => quickAction(name).parentElement)).toEqual(FRAMING_ACTIONS.map(() => row));
    expect(row.className).toContain('flex');

    const rasterize = quickAction(DESTRUCTIVE_ACTION);
    expect(rasterize.className).not.toContain('truncate');
    expect(rasterize.className).toContain('w-full');
    expect(rasterize.className).toContain('min-h-8');
  });

  it('keeps instructions in descriptions and tooltips, not paragraphs', () => {
    renderInspectorWithTextLayer();
    const text = globalThis.document.body.textContent ?? '';

    // Gone from view: the selected-text hint (now the button's tooltip), the Layer Defaults
    // paragraph, and the full Enter/Escape sentence (now the metric fields' description).
    expect(text).not.toContain(SELECTED_TEXT_FORMAT_COPY.hint);
    expect(text).not.toContain('These controls set layer defaults');
    expect(screen.getByText(SELECTED_TEXT_FORMAT_COPY.defaultsTitle)).toBeTruthy();
    expect(screen.getByText(TEXT_METRIC_ENTRY_COPY.shortHint).getAttribute('aria-hidden')).toBe('true');

    const boxWidth = screen.getByRole('spinbutton', { name: 'Box width' });
    const describedBy = (boxWidth.getAttribute('aria-describedby') ?? '').split(' ');
    expect(describedBy).toHaveLength(2);
    for (const id of describedBy) expect(globalThis.document.getElementById(id)).not.toBeNull();
    expect(globalThis.document.getElementById(describedBy[0]!)?.querySelector('.sr-only')?.textContent).toBe(TEXT_METRIC_ENTRY_COPY.hint);
    expect(globalThis.document.getElementById(describedBy[1]!)?.getAttribute('role')).toBe('status');
  });

  it('preserves the locked-layer disabled set', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Headline' });
    const layerId = useEditorStore.getState().document?.activeLayerId;
    expect(layerId).toEqual(expect.any(String));
    useEditorStore.getState().setLayerLocked(layerId as string, true);

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <PropertiesPanel />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // Text to selection reads the layer, it does not write it, so lock does not gate it —
    // exactly as `docs/manual/text-and-vector.md` documents.
    for (const name of ['Center text in canvas', 'Fit text to canvas', 'Fit text to canvas width', DESTRUCTIVE_ACTION]) {
      expect(quickAction(name).getAttribute('aria-disabled')).toBe('true');
    }

    expect(quickAction('Text to selection').getAttribute('aria-disabled')).toBeNull();
    // A disabled destructive control must not still light up danger-red on hover.
    expect(quickAction(DESTRUCTIVE_ACTION).className).not.toContain('hover:bg-danger-surface');
  });

  it('navigates native draft history without publishing a document command', async () => {
    renderInspectorWithTextLayer();
    const input = screen.getByRole('textbox', { name: 'Text layer content' }) as HTMLTextAreaElement;
    const before = useEditorStore.getState().document;
    const historyLength = useEditorStore.getState().history.undoStack.length;
    fireEvent.focus(input);
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '!', inputType: 'insertText' }));
    input.value = 'Headline!';
    fireEvent.input(input, { bubbles: true, inputType: 'insertText' });
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'historyUndo' }));
    await Promise.resolve();
    expect(input.value).toBe('Headline');
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'historyRedo' }));
    await Promise.resolve();
    expect(input.value).toBe('Headline!');
  });

  it('retains a refused stale draft when the Inspector is refocused', async () => {
    renderInspectorWithTextLayer();
    const input = screen.getByRole('textbox', { name: 'Text layer content' }) as HTMLTextAreaElement;
    const layerId = useEditorStore.getState().activeLayerId!;
    fireEvent.focus(input);
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '!', inputType: 'insertText' }));
    input.value = 'Headline!';
    fireEvent.input(input, { bubbles: true, inputType: 'insertText' });
    const beforeExternalEdit = useEditorStore.getState().document!;
    expect(beforeExternalEdit.layers.find((layer) => layer.id === layerId)?.text?.bold).toBe(true);
    useEditorStore.getState().setTextContent(layerId, { bold: false });
    expect(useEditorStore.getState().document).not.toBe(beforeExternalEdit);
    expect(useEditorStore.getState().document?.revision).toBe(beforeExternalEdit.revision + 1);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.text?.bold).toBe(false);
    await Promise.resolve();
    fireEvent.blur(input);
    await Promise.resolve();
    fireEvent.focus(input);
    expect(input.value).toBe('Headline!');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.text?.content).toBe('Headline');
  });

  it('clears a refused draft when another document reuses its layer id', async () => {
    renderInspectorWithTextLayer();
    const input = screen.getByRole('textbox', { name: 'Text layer content' }) as HTMLTextAreaElement;
    const layerId = useEditorStore.getState().activeLayerId!;
    fireEvent.focus(input);
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '!', inputType: 'insertText' }));
    input.value = 'Headline!';
    fireEvent.input(input, { bubbles: true, inputType: 'insertText' });
    const beforeExternalEdit = useEditorStore.getState().document!;
    expect(beforeExternalEdit.layers.find((layer) => layer.id === layerId)?.text?.bold).toBe(true);
    useEditorStore.getState().setTextContent(layerId, { bold: false });
    expect(useEditorStore.getState().document).not.toBe(beforeExternalEdit);
    expect(useEditorStore.getState().document?.revision).toBe(beforeExternalEdit.revision + 1);
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.text?.bold).toBe(false);
    await Promise.resolve();
    fireEvent.blur(input);
    await Promise.resolve();
    expect(input.value).toBe('Headline!');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.text?.content).toBe('Headline');
    const replacementLayer = createRasterLayer({ id: layerId, name: 'Replacement', width: 120, height: 60 });
    replacementLayer.text = { ...createTextContent(120, 60), content: 'Replacement' };
    await act(async () => {
      useEditorStore.getState().setDocument(createDocument({ id: 'replacement-document', name: 'Replacement', width: 120, height: 60, layers: [replacementLayer], activeLayerId: layerId }));
    });
    expect(input.value).toBe('Replacement');
  });

  it('commits a native input delta through one styled-text history command on blur', () => {
    renderInspectorWithTextLayer();
    const input = screen.getByRole('textbox', { name: 'Text layer content' }) as HTMLTextAreaElement;
    const before = useEditorStore.getState().document!;
    const historyLength = useEditorStore.getState().history.undoStack.length;
    fireEvent.focus(input);
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent(input, new InputEvent('beforeinput', { bubbles: true, cancelable: true, data: '!', inputType: 'insertText' }));
    input.value = 'Headline!';
    fireEvent.input(input, { bubbles: true, inputType: 'insertText' });
    fireEvent.blur(input);

    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === useEditorStore.getState().activeLayerId)?.text?.content).toBe('Headline!');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyLength + 1);
    expect(useEditorStore.getState().document).not.toBe(before);
  });

  it('commits a dragged Inspector text color pick as one Edit text Undo step and one render', () => {
    renderInspectorWithTextLayer();
    const state = useEditorStore.getState();
    const layerId = state.activeLayerId!;
    const layer = state.document!.layers.find((entry) => entry.id === layerId)!;
    const originalColor = layer.text!.color;
    const sources = new Map<string, Uint8Array>([
      [layerId, new Uint8Array(layer.sourceSize.w * layer.sourceSize.h * 4)],
    ]);
    const bridge = checkedBridge(sources);
    state.setResourceBridge(bridge);
    vi.spyOn(textRenderModule, 'measureTextInkBounds').mockReturnValue({ left: 0, top: 0, right: 64, bottom: 20 });
    const renderSpy = vi.spyOn(textRenderModule, 'renderTextToPixels')
      .mockImplementation((_text, width, height) => new Uint8Array(width * height * 4));
    const historyBefore = useEditorStore.getState().history.undoStack.length;

    const swatch = screen.getByRole('button', { name: 'Text color' });
    fireEvent.click(swatch);

    const square = screen.getByRole('slider', { name: 'Saturation and brightness' });
    const hexInput = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    Object.defineProperty(square, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }),
    });
    square.setPointerCapture = vi.fn();
    square.hasPointerCapture = vi.fn(() => true);

    const pointerEvent = (type: string, clientX: number, clientY: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      return event;
    };

    const seenDraftColors = new Set<string>();
    fireEvent(square, pointerEvent('pointerdown', 10, 10));
    seenDraftColors.add(hexInput.value);
    for (let step = 1; step <= 12; step += 1) {
      fireEvent(square, pointerEvent('pointermove', 10 + step * 7, 10 + step * 6));
      seenDraftColors.add(hexInput.value);
    }
    fireEvent(square, pointerEvent('pointerup', 94, 82));

    // While open, the swatch updates live across 10+ colours without mutating the store, History, or rendering.
    expect(seenDraftColors.size).toBeGreaterThanOrEqual(10);
    expect(swatch.getAttribute('aria-expanded')).toBe('true');
    expect(useEditorStore.getState().document?.layers.find((entry) => entry.id === layerId)?.text?.color).toBe(originalColor);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore);
    expect(renderSpy).not.toHaveBeenCalled();

    // Closing the picker commits one Edit text History command and renders once.
    const expectedFinalColor = hexInput.value;
    fireEvent.keyDown(hexInput, { key: 'Enter' });
    const afterColor = useEditorStore.getState().document?.layers.find((entry) => entry.id === layerId)?.text?.color;
    expect(afterColor).toBe(expectedFinalColor);
    expect(afterColor).not.toBe(originalColor);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyBefore + 1);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Edit text');
    expect(renderSpy).toHaveBeenCalledTimes(1);

    // One Undo restores the original colour.
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.layers.find((entry) => entry.id === layerId)?.text?.color).toBe(originalColor);
  });

  it('styles only the words selected in the content field, one Undo step each, until Style Whole Text', () => {
    renderInspectorWithTextLayer();
    const state = useEditorStore.getState();
    const layerId = state.activeLayerId!;
    const live = () => useEditorStore.getState().document!.layers.find((entry) => entry.id === layerId)!;
    const { h, w } = live().sourceSize;
    act(() => state.setResourceBridge(checkedBridge(new Map([[layerId, new Uint8Array(w * h * 4)]]))));
    vi.spyOn(textRenderModule, 'measureTextInkBounds').mockReturnValue({ left: 0, top: 0, right: 64, bottom: 20 });
    vi.spyOn(textRenderModule, 'renderTextToPixels').mockImplementation((_text, width, height) => new Uint8Array(width * height * 4));
    act(() => state.setTextContent(layerId, { bold: false, italic: false }));
    const before = live().text!;
    const depth = useEditorStore.getState().history.undoStack.length;

    const input = screen.getByRole<HTMLTextAreaElement>('textbox', { name: textPlacementCopy.layerContent });
    act(() => input.focus());
    input.setSelectionRange(0, 4);
    fireEvent.select(input);
    expect(screen.getByText(SELECTED_TEXT_FORMAT_COPY.selectedTitle)).not.toBeNull();
    expect(screen.getByText('“Head”')).not.toBeNull();
    act(() => input.blur());
    fireEvent.click(screen.getByRole('button', { name: 'Turn bold text on' }));
    const size = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size' });
    fireEvent.change(size, { target: { value: '90' } });
    fireEvent.blur(size);
    expect(live().text).toMatchObject({ bold: false, fontSize: before.fontSize,
      runs: [{ start: 0, end: 4, style: { bold: true, fontSize: 90, fontWeight: 700 } }] });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 2);

    fireEvent.change(size, { target: { value: '900' } });
    fireEvent.blur(size);
    expect(screen.getByText('Size set to the 400 maximum.')).not.toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(screen.queryByText('Size set to the 400 maximum.')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: SELECTED_TEXT_FORMAT_COPY.styleWhole }));
    expect(globalThis.document.activeElement).toBe(input);
    expect(screen.getByText(SELECTED_TEXT_FORMAT_COPY.wholeTitle)).not.toBeNull();
    const bold = screen.getByRole('button', { name: 'Turn bold text on' });
    expect(bold.getAttribute('aria-pressed')).toBe('mixed');
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Size' }).placeholder).toBe('—');
    act(() => input.blur());
    fireEvent.click(bold);
    expect(live().text).toMatchObject({ bold: true, runs: [{ start: 0, end: 4, style: { fontSize: 90 } }] });
  });

  it('sends type choices to the open canvas edit of this layer, and refuses them for an edit of other text', () => {
    const hasInlineTextDraft = vi.fn(() => true);
    const showToast = vi.fn();
    const updateInlineTextStyle = vi.fn();
    renderInspectorWithTextLayer({ hasInlineTextDraft, showToast, updateInlineTextStyle });
    const { activeLayerId, document: before } = useEditorStore.getState();
    const draft = { ...before!.layers.find((entry) => entry.id === activeLayerId)!.text!, italic: false };
    act(() => publishInlineTextStyle(draft, { layerId: activeLayerId!, range: { start: 0, end: 4 } }));
    expect(screen.getByText('“Head”')).not.toBeNull();
    // Those letters are selected on the canvas, so that is where the selection is changed.
    expect(screen.queryByRole('button', { name: SELECTED_TEXT_FORMAT_COPY.styleWhole })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Turn italic text on' }));
    expect(updateInlineTextStyle).toHaveBeenCalledExactlyOnceWith({ italic: true });
    expect(showToast).not.toHaveBeenCalled();

    act(() => publishInlineTextStyle(draft, { layerId: 'text-not-placed-yet', range: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn italic text on' }));
    expect(updateInlineTextStyle).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toBe(textPlacementCopy.finishCanvasDraft);
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('disables all non-numeric Inspector text style controls when the text layer is locked', () => {
    useEditorStore.getState().newDocument(120, 60, 'transparent');
    useEditorStore.getState().addTextLayer({ content: 'Headline', boxWidth: 80, boxHeight: 40 });
    const layerId = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().saveTextStylePreset({
      id: 'custom-brand-headline',
      label: 'Brand Headline',
      patch: {
        align: 'left',
        bold: true,
        color: '#112233',
        fontFamily: 'Inter, sans-serif',
        fontSize: 32,
        italic: false,
        letterSpacing: 0,
        lineHeight: 1.2,
      },
    });
    useEditorStore.getState().setLayerLocked(layerId, true);
    const lockedDocument = useEditorStore.getState().document!;
    const historyBefore = useEditorStore.getState().history;

    try {
      render(
        <CanvasActionsProvider>
          <TooltipProvider>
            <PropertiesPanel />
          </TooltipProvider>
        </CanvasActionsProvider>,
      );

      const fontTrigger = screen.getByRole<HTMLButtonElement>('button', { name: /^Font:/ });
      expect(fontTrigger.disabled).toBe(true);

      const overflowTrigger = screen.getByRole('combobox', { name: /^Text box overflow/ });
      expect(overflowTrigger.getAttribute('aria-disabled')).toBe('true');

      const returnToPoint = screen.getByRole<HTMLButtonElement>('button', { name: 'Remove Text Box' });
      expect(returnToPoint.disabled).toBe(true);

      for (const alignName of ['Align text left', 'Center text', 'Align text right', 'Justify text']) {
        const button = screen.getByRole('button', { name: new RegExp('^' + alignName + '\\. Unavailable:') });
        expect(button.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(button);
      }

      const capsTrigger = screen.getByRole('combobox', { name: /^Letter case/ });
      expect(capsTrigger.getAttribute('aria-disabled')).toBe('true');

      const colorSwatch = screen.getByRole('button', { name: 'Text color' });
      expect(colorSwatch.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(colorSwatch);
      expect(screen.queryByRole('slider', { name: 'Saturation and brightness' })).toBeNull();

      for (const toggleName of [
        /bold/i,
        /italic/i,
        /underline/i,
        /strikethrough/i,
        /all caps/i,
      ]) {
        const toggle = screen.getByRole('button', { name: toggleName });
        expect(toggle.getAttribute('aria-disabled')).toBe('true');
        fireEvent.click(toggle);
      }

      // Open Type styles disclosure and verify built-in and custom preset buttons are disabled.
      fireEvent.click(screen.getByRole('button', { name: /^Type styles/ }));
      const builtInPreset = screen.getByRole('button', { name: /^Apply Hero/ });
      expect(builtInPreset.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(builtInPreset);

      const customPreset = screen.getByRole('button', { name: /^Apply Brand Headline/ });
      expect(customPreset.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(customPreset);

      expect(useEditorStore.getState().document).toBe(lockedDocument);
      expect(useEditorStore.getState().history).toBe(historyBefore);
    } finally {
      useEditorStore.getState().deleteCustomTextStylePreset('custom-brand-headline');
    }
  });
});
