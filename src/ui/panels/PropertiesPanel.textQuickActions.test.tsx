// @vitest-environment jsdom
/**
 * The Inspector's text quick actions must be readable, not just announceable.
 *
 * They shipped as five icon-only buttons (`docs/screenshots/pro-workspace.jpg`): correct
 * accessible names, zero visible labels. A screen-reader user was fine; a sighted user got
 * five bare glyphs for five semantically distinct operations, and the destructive one —
 * *Rasterize text layer*, which drops editability — sat unlabelled beside four harmless
 * framing actions.
 *
 * These tests pin the fix at the two places it can silently rot: the visible label drifting
 * away from the accessible name (or vanishing again), and the destructive treatment being
 * flattened back into the row when somebody tidies the markup.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PropertiesPanel } from './PropertiesPanel';
import { TooltipProvider } from '@/ui/primitives';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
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

function renderInspectorWithTextLayer(): void {
  useEditorStore.getState().newDocument(120, 60, 'transparent');
  useEditorStore.getState().addTextLayer({ content: 'Headline' });

  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <PropertiesPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function quickAction(name: string): HTMLElement {
  return screen.getByRole('button', { name });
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
  useEditorStore.getState().setDocument(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

describe('Inspector text quick actions', () => {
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
    fireEvent.change(screen.getByLabelText('Columns'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Gutter'), { target: { value: '12' } });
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

  it('shows each action name on screen, not only to assistive tech', () => {
    renderInspectorWithTextLayer();

    for (const name of [...FRAMING_ACTIONS, DESTRUCTIVE_ACTION]) {
      const control = quickAction(name);
      // The accessible name and the visible text are the SAME string, by construction.
      // That is what makes WCAG 2.5.3 hold without anyone maintaining two copies.
      expect(control.textContent).toContain(name);
    }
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

  it('carries the danger treatment at rest, and a non-colour warning beside it', () => {
    renderInspectorWithTextLayer();

    const rasterize = quickAction(DESTRUCTIVE_ACTION);

    expect(rasterize.className).toContain('hover:border-danger');
    expect(rasterize.className).toContain('hover:bg-danger-surface');
    // Colour alone would fail WCAG 1.4.1, so the glyph is tinted AND the block says in
    // words what rasterizing costs.
    expect(rasterize.querySelector('.text-danger')).not.toBeNull();
    expect(rasterize.parentElement?.textContent).toContain('Rasterizing keeps the pixels and ends editable type.');

    for (const name of FRAMING_ACTIONS) {
      expect(quickAction(name).className).not.toContain('danger');
    }
  });

  it('keeps every action reachable at the 240px dock floor without truncating its label', () => {
    renderInspectorWithTextLayer();

    for (const name of [...FRAMING_ACTIONS, DESTRUCTIVE_ACTION]) {
      const control = quickAction(name);
      // `truncate` would clip the label back into a glyph-with-ellipsis — the same defect
      // in a new costume. Rows are full width and `min-h-7`, so a long label wraps.
      expect(control.className).not.toContain('truncate');
      expect(control.className).toContain('w-full');
      expect(control.className).toContain('min-h-7');
    }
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
});
