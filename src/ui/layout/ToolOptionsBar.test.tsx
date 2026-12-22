// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { publishHeldCombineMode } from '@/lib/selection/heldCombineMode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';

import { cropPresetCommands } from '@/lib/command/cropPresetCommands';
import { resetLocalFontSessionForTests } from '@/lib/shell/localFontSession';
import { centeredCropRect } from '@/tools/cropPresets';
import { useCropSession } from '@/tools/cropSession';
import { ToolOptionsBar } from './ToolOptionsBar';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { TOOL_SHORTCUTS, clampBrushSize } from '@/lib/shell/keymap';
import * as brushTipLibrary from '@/lib/shell/brushTipLibrary';
import { QUICK_MASK_REFUSED_TOOL_IDS } from '@/lib/shell/toolHintText';
import { BRUSH_SIZE_MAX, BRUSH_SIZE_MIN, compactToolNumberMeta } from '@/lib/shell/toolStatus';
import { activeLayerOf, createGroupLayer, createTextContent, type TextContent } from '@/model/Layer';
import { TOOL_IDS, TOOL_LABELS, type ToolId } from '@/model/toolRegistry';
import type { ToolOptionsState } from '@/model/EditorValueTypes';
import type { TextDraftLayout } from '@/lib/text/textDraft';
import { createBlankDocument, updateLayer } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { getStarterBrushTips } from '@/tools/paint/brushTip';
import { CanvasActionsProvider, useCanvasActionsRegistry } from '@/ui/canvas/CanvasActionsContext';
import { InlineTextInput } from '@/ui/canvas/overlay/InlineTextInput';
import { useInlineTextBox, useInlineTextFocus } from '@/ui/canvas/hooks/useInlineTextBox';
import type { InlineTextEditState } from '@/ui/canvas/hooks/interactionTypes';
import type { TextDraftSession } from '@/lib/text/textDraft';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const canvasActionsMock = vi.hoisted(() => ({
  inlineTextStyle: null as TextContent | null,
  isCanvasEditActive: vi.fn(() => false),
  showToast: vi.fn(),
  startCropPreview: undefined as undefined | (() => boolean),
  updateInlineTextStyle: undefined as undefined | ((patch: TextDraftLayout) => void),
  focusInlineText: undefined as undefined | (() => void),
}));

vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasActionsMock,
}));
import { TooltipProvider } from '@/ui/primitives';

class ResizeObserverMock {
  static callbacks = new Set<ResizeObserverCallback>();

  constructor(private readonly callback: ResizeObserverCallback) {
    ResizeObserverMock.callbacks.add(callback);
  }

  disconnect() {
    ResizeObserverMock.callbacks.delete(this.callback);
  }

  observe() {}
  unobserve() {}

  static notify(): void {
    for (const callback of ResizeObserverMock.callbacks) {
      callback([], {} as ResizeObserver);
    }
  }
}

vi.stubGlobal('ResizeObserver', ResizeObserverMock);
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});
Element.prototype.hasPointerCapture ??= () => false;
Element.prototype.setPointerCapture ??= () => undefined;
Element.prototype.releasePointerCapture ??= () => undefined;

const baseline = useEditorStore.getState();
const baselineToolOptions: ToolOptionsState = {
  ...baseline.toolOptions,
  gradientStops: baseline.toolOptions.gradientStops.map((stop) => ({ ...stop })),
};
const baselineViewport = { ...baseline.viewport };
const baselineForeground = baseline.foregroundColor;
const baselineBackground = baseline.backgroundColor;

function freshToolOptions(): ToolOptionsState {
  return {
    ...baselineToolOptions,
    gradientStops: baselineToolOptions.gradientStops.map((stop) => ({ ...stop })),
  };
}

/**
 * The picker trigger's accessible name contains the visible tip name (WCAG
 * 2.5.3), so every look-up goes through the copy function rather than the bare
 * category — the default selection is “Round”.
 */
function brushTipTriggerName(tipName = 'Round'): string {
  return toolOptionsBarCopy.brushTipTrigger(tipName);
}

function renderBar(): ReturnType<typeof render> {
  return render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <ToolOptionsBar />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
}

function renderReadyBar(tool: ToolId): ReturnType<typeof render> {
  useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Tool options test'));
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.setState({ canvasSize: { width: 800, height: 600, dpr: 1 }, hubOpen: false });
  return renderBar();
}

function setTool(tool: ToolId): void {
  act(() => useEditorStore.getState().setActiveTool(tool));
}

function setOptions(options: Partial<ToolOptionsState>): void {
  act(() => useEditorStore.getState().updateToolOptions(options));
}

async function clickEnabled(user: ReturnType<typeof userEvent.setup>, name: string): Promise<HTMLElement> {
  const control = screen.queryByRole('button', { name }) ?? screen.getByRole('radio', { name });
  expect((control as HTMLButtonElement).disabled).toBe(false);
  await user.click(control);
  return control;
}

/**
 * A pill's sentence is read from its sr-only node, never from an aria-label.
 * ARIA 1.2 maps a roleless div to role=generic, where naming is PROHIBITED: the
 * browser discards the label and exposes the pill unnamed, leaving a screen
 * reader with the abbreviation alone. jsdom does not implement the prohibition,
 * so a getByLabelText passes on exactly the markup that fails in a browser --
 * going through the node is what makes these assertions test what they claim.
 */
function expectPillSentence(sentence: string | RegExp): HTMLElement {
  const spoken = screen.getByText(sentence);

  expect(spoken.className).toContain('sr-only');

  const pill = spoken.parentElement;
  expect(pill).not.toBeNull();
  expect(pill?.getAttribute('aria-label')).toBeNull();
  // Scoped to the pill, and excluding the one host inside it that is allowed a
  // name of its own: a <button> carries an implicit role, so ARIA permits it.
  expect(pill?.querySelectorAll('[aria-label]:not([role]):not(button)')).toHaveLength(0);

  return spoken;
}

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
    }),
    putImageData: () => {},
  };

  HTMLCanvasElement.prototype.getContext =
    (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;

  return () => {
    HTMLCanvasElement.prototype.getContext = original;
  };
}

type BranchExpectation = {
  absent: () => HTMLElement | null;
  present: () => HTMLElement;
};

const branchExpectations = {
  move: {
    present: () => screen.getByLabelText('Move auto-select'),
    absent: () => screen.queryByLabelText(brushTipTriggerName()),
  },
  transform: {
    present: () => screen.getByRole('spinbutton', { name: /Set rotation angle for/i }),
    absent: () => screen.queryByLabelText('Move auto-select'),
  },
  marquee: {
    present: () => screen.getByLabelText('Marquee shape'),
    absent: () => screen.queryByLabelText('Lasso mode'),
  },
  lasso: {
    present: () => screen.getByLabelText('Lasso mode'),
    absent: () => screen.queryByLabelText('Marquee shape'),
  },
  magneticLasso: {
    present: () => screen.getByLabelText('Magnetic lasso edge source'),
    absent: () => screen.queryByRole('button', { name: 'Preview' }),
  },
  wand: {
    present: () => screen.getByRole('button', { name: 'Preview' }),
    absent: () => screen.queryByLabelText('Magnetic lasso edge source'),
  },
  quickSelect: {
    present: () => screen.getByLabelText('Quick selection edge source'),
    absent: () => screen.queryByRole('button', { name: 'Preview' }),
  },
  crop: {
    present: () => screen.getByRole('combobox', { name: 'Crop aspect ratio' }),
    absent: () => screen.queryByLabelText('Shape kind'),
  },
  brush: {
    present: () => screen.getByRole('button', { name: brushTipTriggerName() }),
    absent: () => screen.queryByLabelText('Clone source alignment'),
  },
  pencil: {
    present: () => screen.getByText('Hard edge'),
    absent: () => screen.queryByRole('button', { name: brushTipTriggerName() }),
  },
  eraser: {
    present: () => screen.getByRole('button', { name: brushTipTriggerName() }),
    absent: () => screen.queryByRole('combobox', { name: 'Tool blend mode' }),
  },
  bucket: {
    present: () => screen.getByRole('combobox', { name: 'Fill by' }),
    absent: () => screen.queryByRole('combobox', { name: 'Gradient shape' }),
  },
  gradient: {
    present: () => screen.getByRole('combobox', { name: 'Gradient shape' }),
    absent: () => screen.queryByRole('combobox', { name: 'Fill by' }),
  },
  clone: {
    present: () => screen.getByLabelText('Clone source alignment'),
    absent: () => screen.queryByLabelText('Heal sample'),
  },
  heal: {
    present: () => screen.getByLabelText('Heal sample'),
    absent: () => screen.queryByLabelText('Clone source alignment'),
  },
  dodgeBurn: {
    present: () => screen.getByLabelText('Dodge or burn mode'),
    absent: () => screen.queryByLabelText('Sponge mode'),
  },
  sponge: {
    present: () => screen.getByLabelText('Sponge mode'),
    absent: () => screen.queryByLabelText('Dodge or burn mode'),
  },
  blurSharpen: {
    present: () => screen.getByLabelText('Blur or sharpen mode'),
    absent: () => screen.queryByRole('slider', { name: 'Smudge rate' }),
  },
  smudge: {
    present: () => screen.getByRole('slider', { name: 'Smudge rate' }),
    absent: () => screen.queryByLabelText('Blur or sharpen mode'),
  },
  liquify: {
    present: () => screen.getByLabelText('Liquify mode'),
    absent: () => screen.queryByRole('slider', { name: 'Brush size' }),
  },
  text: {
    present: () => screen.getByRole('combobox', { name: 'Type style preset' }),
    absent: () => screen.queryByRole('button', { name: brushTipTriggerName() }),
  },
  pen: {
    present: () => screen.getByRole('button', { name: 'Fill' }),
    absent: () => screen.queryByLabelText('Shape kind'),
  },
  // Direct Selection used to have no branch at all and fell through to the
  // "Ready" fallback — a dead end, because every refusal downstream is silent.
  // It now ships the single guide pill its own milestone spec listed.
  directSelect: {
    present: () => screen.getByText(/^Edit anchors/),
    absent: () => screen.queryByRole('button', { name: 'Fill' }),
  },
  shape: {
    present: () => screen.getByLabelText('Shape kind'),
    absent: () => screen.queryByRole('combobox', { name: 'Type style preset' }),
  },
  picker: {
    present: () => screen.getByLabelText('Color picker target'),
    absent: () => screen.queryByRole('combobox', { name: 'Crop aspect ratio' }),
  },
  zoom: {
    present: () => screen.getByText(/^Click to zoom in, .*-click out, drag to frame; double-click the Zoom tool for 100%\.$/u),
    absent: () => screen.queryByRole('spinbutton', { name: 'Canvas zoom percentage' }),
  },
  hand: {
    present: () => screen.getByText('Drag to pan; Space pans from most tools; double-click the Hand tool to fit.'),
    absent: () => screen.queryByRole('spinbutton', { name: 'Canvas zoom percentage' }),
  },
} satisfies Record<ToolId, BranchExpectation>;

const branchFamilyMarkers = {
  anchors: () => screen.queryByText(/^Edit anchors/),
  bucket: () => screen.queryByRole('combobox', { name: 'Fill by' }),
  crop: () => screen.queryByRole('combobox', { name: 'Crop aspect ratio' }),
  gradient: () => screen.queryByRole('combobox', { name: 'Gradient shape' }),
  geometry: () => screen.queryByRole('spinbutton', { name: /X position/i }),
  liquify: () => screen.queryByLabelText('Liquify mode'),
  paint: () => screen.queryByRole('slider', { name: 'Brush size' }),
  picker: () => screen.queryByLabelText('Color picker target'),
  selection: () => screen.queryByLabelText('Selection mode'),
  text: () => screen.queryByRole('combobox', { name: 'Type style preset' }),
  vector: () => screen.queryByRole('button', { name: 'Fill' }),
  viewport: () => screen.queryByRole('spinbutton', { name: 'Canvas zoom percentage' }),
};

type BranchFamily = keyof typeof branchFamilyMarkers;

const expectedBranchFamily = {
  move: 'geometry',
  transform: 'geometry',
  marquee: 'selection',
  lasso: 'selection',
  magneticLasso: 'selection',
  wand: 'selection',
  quickSelect: 'selection',
  crop: 'crop',
  brush: 'paint',
  pencil: 'paint',
  eraser: 'paint',
  bucket: 'bucket',
  gradient: 'gradient',
  clone: 'paint',
  heal: 'paint',
  dodgeBurn: 'paint',
  sponge: 'paint',
  blurSharpen: 'paint',
  smudge: 'paint',
  liquify: 'liquify',
  text: 'text',
  pen: 'vector',
  directSelect: 'anchors',
  shape: 'vector',
  picker: 'picker',
  zoom: null,
  hand: null,
} satisfies Record<ToolId, BranchFamily | null>;

beforeEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: baselineBackground,
    customBrushTips: [],
    customTextStylePresets: [],
    decodedBrushTips: {},
    foregroundColor: baselineForeground,
    lastPickedColor: null,
    quickMaskActive: false,
    savedColors: [],
    toolOptions: freshToolOptions(),
    viewport: { ...baselineViewport },
  });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({
    activeTool: 'move',
    backgroundColor: baselineBackground,
    customBrushTips: [],
    customTextStylePresets: [],
    decodedBrushTips: {},
    foregroundColor: baselineForeground,
    lastPickedColor: null,
    quickMaskActive: false,
    savedColors: [],
    toolOptions: freshToolOptions(),
    viewport: { ...baselineViewport },
  });
  vi.clearAllMocks();
  canvasActionsMock.inlineTextStyle = null;
  canvasActionsMock.updateInlineTextStyle = undefined;
  canvasActionsMock.focusInlineText = undefined;
  ResizeObserverMock.callbacks.clear();
  resetLocalFontSessionForTests();
});

it('labels starting text as a default and changes it without editing the document', () => {
  renderReadyBar('text');
  const before = useEditorStore.getState();

  fireEvent.change(screen.getByRole('textbox', { name: textPlacementCopy.newTextDefaults }), {
    target: { value: 'Starting caption' },
  });

  const after = useEditorStore.getState();
  expect(after.toolOptions.textContent).toBe('Starting caption');
  expect(after.document).toBe(before.document);
  expect(after.history).toBe(before.history);
});

it('lights the combine mode a held key gives, without changing the stored one', () => {
  renderReadyBar('marquee');
  const lit = () => within(screen.getByLabelText('Selection mode')).getAllByRole('radio')
    .find((item) => item.getAttribute('aria-checked') === 'true')?.textContent;
  expect(lit()).toBe('New');
  act(() => publishHeldCombineMode('subtract'));
  expect(lit()).toBe('Subtract');
  expect(useEditorStore.getState().toolOptions.selectionMode).toBe('replace');
  act(() => publishHeldCombineMode(null));
  expect(lit()).toBe('New');
});

describe('ToolOptionsBar overflow into More', () => {
  const GROUP_WIDTH = 100;
  const FIXED_WIDTH = 400;
  const MORE_WIDTH = 60;

  /**
   * jsdom lays nothing out, so the row's geometry is modelled: every movable
   * group is 100 px, everything else in the row is 400 px, and the More button
   * is 60 px. The bar measures the real elements it rendered, so a group that
   * left for More stops counting toward the row the moment it leaves.
   */
  function layOutRow(viewportWidth: () => number) {
    const region = screen.getByRole('region', { name: /tool options$/u });
    const viewport = region.querySelector<HTMLElement>('[class*="overflow-x-auto"]');
    const content = viewport?.firstElementChild as HTMLElement | null;
    expect(viewport).not.toBeNull();
    expect(content).not.toBeNull();
    Object.defineProperty(viewport!, 'clientWidth', { configurable: true, get: viewportWidth });
    const rect = (width: number) => ({ bottom: 28, height: 28, left: 0, right: width, top: 0, width, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    return vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === content) {
        return rect(FIXED_WIDTH + content.querySelectorAll('[data-options-group]').length * GROUP_WIDTH);
      }
      if (this.hasAttribute('data-options-more')) {
        return rect(MORE_WIDTH);
      }
      return rect(this.hasAttribute('data-options-group') && content?.contains(this) ? GROUP_WIDTH : 0);
    });
  }

  function barGroups(): string[] {
    const region = screen.getByRole('region', { name: /tool options$/u });
    return [...region.querySelectorAll('[class*="overflow-x-auto"] [data-options-group]')].map((element) => element.getAttribute('data-options-group') ?? '');
  }

  it('moves whole groups into one More popover, rarest first, and brings them back when they fit', async () => {
    const user = userEvent.setup();
    let width = 600;
    renderReadyBar('brush');
    const rect = layOutRow(() => width);

    try {
      act(() => ResizeObserverMock.notify());

      // At 600 only two of the movable groups fit beside the fixed controls.
      const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Brush') });
      expect(barGroups()).toEqual(['paint-hardness', 'paint-opacity']);
      expect(within(region).getByRole('slider', { name: 'Brush size' })).not.toBeNull();
      expect(within(region).getByRole('button', { name: brushTipTriggerName() })).not.toBeNull();
      expect(within(region).queryByRole('slider', { name: 'Brush flow' })).toBeNull();
      expect(within(region).queryByRole('button', { name: /previous tool options|next tool options/u })).toBeNull();

      const more = within(region).getByRole('button', { name: toolOptionsBarCopy.more });
      expect(more.textContent).toContain(toolOptionsBarCopy.moreVisible);
      await user.click(more);
      expect(document.activeElement?.getAttribute('data-options-more-content')).toBe('');

      // Same names, inside the same region, each group whole and labelled, in bar order.
      const popover = within(region).getByRole('dialog', { name: toolOptionsBarCopy.moreLabel('Brush') });
      const groups = within(popover).getAllByRole('group');
      expect(groups.map((element) => element.getAttribute('data-options-group'))).toEqual([
        'paint-blend-mode',
        'paint-symmetry',
        'paint-flow',
        'paint-pressure',
        'paint-spacing',
        'paint-smoothing',
      ]);
      expect(groups.map((element) => element.getAttribute('aria-label'))).toEqual(['Mode', 'Symmetry', 'Flow', toolOptionsBarCopy.brushPressure, 'Spacing', 'Smoothing']);
      // Each More row names itself once: slider rows leave the left caption empty (the slider prints its own
      // label) and select rows hide their inline caption inside More.
      const captionOf = (id: string) => popover.querySelector(`[data-options-group="${id}"] > span`)?.textContent;
      expect(captionOf('paint-flow')).toBe('');
      expect(captionOf('paint-spacing')).toBe('');
      expect(captionOf('paint-smoothing')).toBe('');
      expect(captionOf('paint-symmetry')).toBe('Symmetry');
      expect(captionOf('paint-blend-mode')).toBe('Mode');
      for (const id of ['paint-blend-mode', 'paint-symmetry']) {
        const inline = popover.querySelector(`[data-options-group="${id}"] > :not(span)`)?.querySelector('span');
        expect(inline?.className, id).toContain('[[data-options-more-content]_&]:hidden');
      }
      const flow = within(popover).getByRole('slider', { name: 'Brush flow' });
      expect(within(popover).getByRole('combobox', { name: 'Symmetry painting mode' })).not.toBeNull();
      expect(within(popover).getByRole('spinbutton', { name: 'Brush spacing' })).not.toBeNull();
      expect(within(popover).getByRole('combobox', { name: toolOptionsBarCopy.brushPressure })).not.toBeNull();

      // Reachable and usable from the keyboard; Escape hands focus back to More.
      act(() => flow.focus());
      const before = useEditorStore.getState().toolOptions.brushFlow;
      fireEvent.keyDown(flow, { key: 'ArrowRight' });
      expect(useEditorStore.getState().toolOptions.brushFlow).toBe(before + 1);
      // The panel takes focus on open (not a control whose tooltip would take
      // the first Escape), so one Escape closes it and returns to More.
      act(() => popover.focus());
      await user.keyboard('{Escape}');
      expect(within(region).queryByRole('dialog')).toBeNull();
      expect(globalThis.document.activeElement).toBe(more);

      // Room again: the groups come back, last out first in, and More goes.
      width = 1300;
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).toEqual([
        'paint-blend-mode',
        'paint-symmetry',
        'paint-hardness',
        'paint-opacity',
        'paint-flow',
        'paint-pressure',
        'paint-spacing',
        'paint-smoothing',
      ]);
      expect(within(region).queryByRole('button', { name: toolOptionsBarCopy.more })).toBeNull();
    } finally {
      rect.mockRestore();
    }
  });

  it('never moves a group out while More is open, and starts each tool from a full bar', async () => {
    const user = userEvent.setup();
    let width = 1100;
    renderReadyBar('brush');
    const rect = layOutRow(() => width);

    try {
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).not.toContain('paint-guide');
      await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.more }));

      width = 500;
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).toHaveLength(7);

      setTool('text');
      expect(screen.queryByRole('dialog')).toBeNull();
      // Text's own list, measured afresh: text-color is the last group to leave.
      expect(barGroups()).toEqual(['text-color']);
      width = 1000;
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).toEqual(['text-font', 'text-color', 'text-emphasis', 'text-alignment', 'text-line-height', 'text-style-preset']);
      // Text size never leaves; the placeholder default is the first thing to go.
      expect(screen.queryByRole('textbox', { name: textPlacementCopy.newTextDefaults })).toBeNull();
      expect(screen.getByRole('spinbutton', { name: 'Text font size' })).not.toBeNull();
    } finally {
      rect.mockRestore();
    }
  });

  it('names the Gradient Reverse and Dither rows once inside More: the button carries the word', async () => {
    const user = userEvent.setup();
    renderReadyBar('gradient');
    const rect = layOutRow(() => 0);

    try {
      act(() => ResizeObserverMock.notify());
      await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.more }));
      const popover = screen.getByRole('dialog', { name: toolOptionsBarCopy.moreLabel('Gradient') });
      for (const [id, word] of [['gradient-reverse', 'Reverse'], ['gradient-dither', 'Dither']] as const) {
        const row = popover.querySelector(`[data-options-group="${id}"]`);
        expect(row?.getAttribute('aria-label')).toBe(word);
        expect(row?.querySelector(':scope > span')?.textContent, id).toBe('');
        expect(row?.querySelector('button')?.textContent).toBe(word);
      }
    } finally {
      rect.mockRestore();
    }
  });

  it('keeps active symmetry controls on the bar when selecting Radial widens the row', () => {
    let width = 950;
    renderReadyBar('brush');
    const rect = layOutRow(() => width);

    try {
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).toContain('paint-symmetry');

      setOptions({ symmetryMode: 'radial' });
      width = 600;
      act(() => ResizeObserverMock.notify());

      const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Brush') });
      expect(barGroups()).toContain('paint-symmetry');
      expect(within(region).getByRole('spinbutton', { name: 'Radial symmetry segments' })).not.toBeNull();

      setOptions({ symmetryMode: 'off' });
      width = 500;
      act(() => ResizeObserverMock.notify());
      expect(barGroups()).toEqual(['paint-hardness']);
    } finally {
      rect.mockRestore();
    }
  });
});

describe('ToolOptionsBar identity block density', () => {
  // The block sits in the row the controls share, so anything it carries is
  // width a control cannot have. It names the tool; the shortcut is in its
  // name, its tooltip and aria-keyshortcuts. The "Options" chip restated the
  // region's own name and the 178 px floor only aligned an empty column.
  it('names the tool and nothing else the region or tooltip already says', () => {
    renderReadyBar('brush');

    const identity = screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`);
    expect(identity.className).toContain('min-w-0');
    expect(identity.className).not.toMatch(/min-w-\[/u);
    expect(within(identity).getByText(TOOL_LABELS.brush).className).toContain('truncate');
    expect(identity.textContent).toBe(TOOL_LABELS.brush);
    expect(within(identity).queryByText('Options')).toBeNull();
    expect(identity.querySelector('kbd')).toBeNull();
    expect(identity.getAttribute('aria-keyshortcuts')).not.toBeNull();
  });

  it('renders the same block whether or not a document is open', () => {
    useEditorStore.getState().setActiveTool('brush');
    const empty = renderBar();
    const emptyText = screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`).textContent;
    empty.unmount();

    renderReadyBar('brush');
    const readyIdentity = screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`);

    expect(readyIdentity.textContent).toBe(emptyText);
    expect(readyIdentity.querySelector('kbd')).toBeNull();
  });
});

describe('ToolOptionsBar accessible names', () => {
  // ARIA 1.2 maps a roleless div to role=generic, where naming is PROHIBITED:
  // the browser discards the label and exposes the element unnamed. jsdom does
  // not implement the prohibition, so a getByLabelText passes on exactly the
  // markup that fails in a browser -- the guard has to be structural.
  it('carries the tool identity name on a host a browser will honour', () => {
    renderReadyBar('brush');

    const identity = screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`);
    expect(identity.getAttribute('role')).not.toBeNull();
    expect(identity.getAttribute('aria-keyshortcuts')).not.toBeNull();

    // Scoped to the cluster: the roleless names Radix's own slider and toggle
    // spans carry are the wider sweep, and they are follow-up work.
    expect(identity.querySelectorAll('[aria-label]:not([role])')).toHaveLength(0);
  });

  it('carries it on the no-document branch too', () => {
    useEditorStore.getState().setActiveTool('brush');
    renderBar();

    const identity = screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`);
    expect(identity.getAttribute('role')).not.toBeNull();

    expect(identity.querySelectorAll('[aria-label]:not([role])')).toHaveLength(0);
  });

  // Five pills in this bar expand an abbreviated readout -- "Hard edge",
  // "FG/BG", a swatch, "No pixel layer selected" -- into the sentence that says
  // what it means, and all five used to carry that sentence as an aria-label on
  // a bare div, where a browser drops it. The visible text is unchanged; only
  // the host of the sentence moved.
  it('speaks the locked edge behind the Pencil hardness chip', () => {
    renderReadyBar('pencil');

    expectPillSentence('Pencil always paints with a hard edge; hardness is locked at 100%');
  });

  it('drops the picker intent pill: the target toggle carries its sentence, and the row reads Sets, Sample, Area, then the last pick', () => {
    renderReadyBar('picker');
    // Installing a document clears the last pick, so this has to land after it.
    act(() => {
      useEditorStore.setState({
        lastPickedColor: { hex: '#12abef', sampleSize: 3, source: 'merged', target: 'foreground', x: 4, y: 5 },
      });
    });

    expect(screen.queryByText(/^Color picker intent:/)).toBeNull();
    expect(screen.getByRole('radio', { name: 'Sample into foreground swatch' }).textContent).toBe('Foreground');
    expect(screen.getByRole('radio', { name: 'Sample into background swatch' }).textContent).toBe('Background');
    const captions = ['Sets', 'Sample', 'Area'].map((word) => screen.getByText(word));
    for (let index = 1; index < captions.length; index += 1) {
      expect(captions[index - 1]!.compareDocumentPosition(captions[index]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const lastPick = screen.getByText(/^Last color picker sample/);
    expect(captions[2]!.compareDocumentPosition(lastPick) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expectPillSentence('Last color picker sample: #12ABEF into Foreground swatch from merged composite using 3×3 average at x 4, y 5');
  });

  // The intent sentence moved onto the target segments; each segment says what choosing it does,
  // not what the current target does, so hovering Background never reads "Click updates Foreground".
  it('gives each picker target segment the intent sentence for its own target', async () => {
    setOptions({ pickerTarget: 'foreground' });
    renderReadyBar('picker');
    act(() => screen.getByRole('radio', { name: 'Sample into background swatch' }).focus());
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/^Click updates Background swatch/);
  });

  it('speaks why layer sampling is unavailable while the pill keeps its named action', () => {
    const base = createBlankDocument(128, 96, 'Group sampling');
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 128, height: 96 });
    act(() => { useEditorStore.getState().setDocument({ ...base, layers: [...base.layers, group], activeLayerId: group.id }); });
    setTool('picker');
    setOptions({ pickerSampleMerged: false });
    renderBar();

    expectPillSentence('Nothing to sample: the selected layer has no pixels');
    expect(screen.getByRole('button', { name: 'Use All layers for the Color Picker' })).not.toBeNull();
  });

  it('gives no sampling warning on a locked layer, which a pick can read', () => {
    const document = createBlankDocument(128, 96, 'Locked sampling');
    const layer = activeLayerOf(document);
    if (!layer) throw new Error('Expected the blank document to have a background layer.');
    layer.locked = true;
    act(() => { useEditorStore.getState().setDocument(document); });
    setTool('picker');
    setOptions({ pickerSampleMerged: false });
    renderBar();

    expect(screen.queryByText('No pixel layer selected')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Use All layers/ })).toBeNull();
  });
});

describe('ToolOptionsBar tool-switch announcement', () => {
  const liveRegions = (root: HTMLElement): Element[] =>
    Array.from(root.querySelectorAll('[aria-live], [role="status"], [role="alert"], [role="log"]'));

  it('announces the tool it switched to, once, and stays silent for an option change', () => {
    renderReadyBar('brush');

    const bar = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Brush') });
    const identity = screen.getByLabelText(`${TOOL_LABELS.brush} tool, shortcut ${TOOL_SHORTCUTS.brush}`);

    // One channel, not a competing second sentence: pressing a tool key leaves
    // focus on the canvas, so the rail button's aria-pressed flips silently and
    // the status bar's Tool field re-renders inside a footer with no live region.
    expect(liveRegions(bar)).toEqual([identity]);
    expect(identity.getAttribute('role')).toBe('status');
    expect(identity.getAttribute('aria-live')).toBe('polite');
    expect(identity.getAttribute('aria-atomic')).toBe('true');

    // Chattiness is the hazard: an unrelated option must not re-announce. The
    // announced string derives purely from the active tool, and aria-atomic
    // makes the whole region the unit that is spoken.
    const announced = (node: Element) => `${node.getAttribute('aria-label') ?? ''}|${node.textContent ?? ''}`;
    const before = announced(identity);
    setOptions({ brushSize: 42 });
    expect(screen.getByRole('slider', { name: 'Brush size' }).getAttribute('aria-valuenow')).toBe('42');
    expect(announced(identity)).toBe(before);

    setTool('eraser');
    const switched = screen.getByLabelText(`${TOOL_LABELS.eraser} tool, shortcut ${TOOL_SHORTCUTS.eraser}`);
    expect(liveRegions(bar)).toEqual([switched]);
    expect(announced(switched)).not.toBe(before);
  });

  it('announces a tool switch with no document open from the one identity region', () => {
    useEditorStore.getState().setActiveTool('brush');
    renderBar();

    const bar = screen.getByRole('region', { name: 'Tool options unavailable without a document' });
    const identity = screen.getByLabelText(`${TOOL_LABELS.brush} tool, shortcut ${TOOL_SHORTCUTS.brush}`);

    // The status bar already says how to start; this bar keeps only the dimmed tool identity.
    expect(liveRegions(bar)).toEqual([identity]);
    expect(bar.textContent).not.toContain('Open, paste, or create a document');

    setTool('eraser');
    expect(
      screen.getByLabelText(`${TOOL_LABELS.eraser} tool, shortcut ${TOOL_SHORTCUTS.eraser}`).getAttribute('role'),
    ).toBe('status');
  });
});

describe('ToolOptionsBar branch routing', () => {
  it('explains why every tool option is unavailable until a document is open', () => {
    useEditorStore.getState().setActiveTool('brush');
    renderBar();

    const region = screen.getByRole('region', { name: 'Tool options unavailable without a document' });
    expect(region.getAttribute('aria-disabled')).toBe('true');
    expect(region.getAttribute('data-document-state')).toBe('empty');
    // The instruction lives once, in the status bar; the options bar says it no second time.
    expect(region.textContent).not.toContain('to use tool options');
    expect(screen.getByLabelText(`Brush tool, shortcut ${TOOL_SHORTCUTS.brush}`)).not.toBeNull();
    expect(screen.queryByRole('button', { name: brushTipTriggerName() })).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Brush size' })).toBeNull();
  });

  it('marks the ready options bar region for canvas Space-pan handoff', () => {
    renderReadyBar('brush');

    const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Brush') });
    expect(region.getAttribute('data-document-state')).toBe('ready');
    expect(region.getAttribute('data-tool-options-bar')).toBe('true');
  });

  it('routes every registered tool to its own controls without leaking a neighboring branch', () => {
    renderReadyBar('move');

    expect(Object.keys(branchExpectations)).toHaveLength(TOOL_IDS.length);
    for (const tool of TOOL_IDS) {
      setTool(tool);
      expect(screen.getByLabelText(`${TOOL_LABELS[tool]} tool, shortcut ${TOOL_SHORTCUTS[tool]}`)).not.toBeNull();
      expect(branchExpectations[tool].present()).not.toBeNull();
      expect(branchExpectations[tool].absent()).toBeNull();
      for (const family of Object.keys(branchFamilyMarkers) as BranchFamily[]) {
        const marker = branchFamilyMarkers[family]();

        if (family === expectedBranchFamily[tool]) {
          expect(marker, `${tool} should render its ${family} controls`).not.toBeNull();
        } else {
          expect(marker, `${tool} should not leak ${family} controls`).toBeNull();
        }
      }
    }
  });

  // The "Ready" fallback is the else-branch of a hand-maintained exclusion list, so every tool
  // added since it was written had to remember to opt out of it. `liquify` did not, and shipped
  // its own controls with a stray "Ready" underneath them until this file existed (IMP58).
  //
  // Pinning the general invariant rather than the one tool: the fallback appears for exactly the
  // tools that have no branch of their own, which `expectedBranchFamily` already declares as
  // `null`. A tool added tomorrow with controls but no exclusion fails here, which is the drift
  // that actually happens.
  it('shows the tool hint fallback for exactly the tools that have no controls of their own', () => {
    renderReadyBar('move');

    for (const tool of TOOL_IDS) {
      setTool(tool);
      const fallback = screen.getByRole('region', { name: /^.+ options$/u }).querySelector('div.min-w-0.truncate.text-secondary');

      if (expectedBranchFamily[tool] === null) {
        expect(fallback, `${tool} has no controls, so it should show the hint fallback`).not.toBeNull();
      } else {
        expect(fallback, `${tool} renders its own ${expectedBranchFamily[tool]} controls and must not also show the hint fallback`).toBeNull();
      }
    }
  });
});

describe('ToolOptionsBar Quick Mask truth', () => {
  it('names mask paint Hide and Reveal and lets the person swap them', () => {
    const document = createBlankDocument(32, 32, 'Mask');
    document.layers[0]!.hasMask = true;
    useEditorStore.setState({ document, activeTool: 'brush', maskForegroundWhite: false,
      activeEditTarget: { kind: 'mask', layerId: document.activeLayerId! } });
    render(<TooltipProvider><ToolOptionsBar /></TooltipProvider>);
    const chosen = () => within(screen.getByRole('radiogroup', { name: toolOptionsBarCopy.maskPaint }))
      .getAllByRole('radio').filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.textContent);
    expect(chosen()).toEqual([toolOptionsBarCopy.maskHide]);
    fireEvent.click(screen.getByRole('radio', { name: toolOptionsBarCopy.maskReveal }));
    expect(chosen()).toEqual([toolOptionsBarCopy.maskReveal]);
    expect(useEditorStore.getState().maskForegroundWhite).toBe(true);
    // Choosing the pressed side again changes nothing.
    fireEvent.click(screen.getByRole('radio', { name: toolOptionsBarCopy.maskReveal }));
    expect(useEditorStore.getState().maskForegroundWhite).toBe(true);
    // On an inverted mask the same white paint hides.
    act(() => useEditorStore.getState().setLayerMaskProperties(document.activeLayerId!, { inverted: true }));
    expect(chosen()).toEqual([toolOptionsBarCopy.maskHide]);
    act(() => useEditorStore.getState().setActiveTool('eraser'));
    expect(screen.queryByRole('radiogroup', { name: toolOptionsBarCopy.maskPaint })).toBeNull();
  });

  it('names selection-mask painting before brush settings and removes settings that do not apply to a mask stroke', () => {
    renderReadyBar('brush');
    act(() => useEditorStore.setState({ quickMaskActive: true }));

    expect(screen.getByText(toolOptionsBarCopy.quickMaskPaintState)).not.toBeNull();
    expect(screen.getByRole('slider', { name: 'Brush size' })).not.toBeNull();
    expect(screen.queryByLabelText('Tool blend mode')).toBeNull();
    expect(screen.queryByLabelText('Symmetry painting mode')).toBeNull();
    expect(screen.queryByText(/^Brush ·/)).toBeNull();
  });

  it('uses the paused registry family for the recovery state and removes clone source setup while it cannot act', () => {
    renderReadyBar('clone');
    act(() => useEditorStore.setState({ quickMaskActive: true }));

    expect(screen.getByText(toolOptionsBarCopy.quickMaskPausedState)).not.toBeNull();
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).toBeNull();
    expect(screen.queryByLabelText('Clone source alignment')).toBeNull();
    expect(screen.queryByLabelText('Clone sample')).toBeNull();
    expect(screen.queryByText(/^Clone ·/)).toBeNull();

    for (const tool of QUICK_MASK_REFUSED_TOOL_IDS) {
      setTool(tool);
      expect(screen.getByText(toolOptionsBarCopy.quickMaskPausedState), tool).not.toBeNull();
    }
  });

  it('does not invent a Quick Mask state for tools whose registered behavior is unchanged', () => {
    renderReadyBar('move');
    act(() => useEditorStore.setState({ quickMaskActive: true }));

    expect(screen.getByLabelText('Move auto-select')).not.toBeNull();
    expect(screen.queryByText(/^Quick Mask ·/)).toBeNull();
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.exitQuickMask })).toBeNull();
    expect(useEditorStore.getState().quickMaskActive).toBe(true);
  });

  it('exits Quick Mask mode from the Exit Quick Mask button on both paint and paused pills without writing History', async () => {
    const user = userEvent.setup();
    renderReadyBar('brush');
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    act(() => useEditorStore.setState({ quickMaskActive: true }));
    const paintExit = screen.getByRole('button', { name: toolOptionsBarCopy.exitQuickMask });
    await user.click(paintExit);

    expect(useEditorStore.getState().quickMaskActive).toBe(false);
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.exitQuickMask })).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);

    setTool('clone');
    act(() => useEditorStore.setState({ quickMaskActive: true }));
    const pausedExit = screen.getByRole('button', { name: toolOptionsBarCopy.exitQuickMask });
    await user.click(pausedExit);

    expect(useEditorStore.getState().quickMaskActive).toBe(false);
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.exitQuickMask })).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);
  });
});

describe('Direct Selection guide pill', () => {
  const SQUARE = {
    shapes: [{
      id: 'shape-1',
      path: {
        subpaths: [{
          closed: true,
          anchors: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 40 }, { x: 0, y: 40 }],
        }],
      },
      fill: { color: '#ff0000', alpha: 1, enabled: true },
      stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
    }],
  };

  // `vectorSelection` is outside the shared beforeEach reset, so this describe
  // puts back what it sets rather than leaking an anchor into later files.
  afterEach(() => {
    useEditorStore.setState({ vectorSelection: null });
  });

  function renderDirectSelect(vector?: typeof SQUARE): void {
    const document = createBlankDocument(128, 96, 'Anchors');
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected the blank document to have a background layer.');
    if (vector) layer.vector = vector;
    act(() => { useEditorStore.getState().setDocument(document); });
    setTool('directSelect');
    renderBar();
  }

  it('states the precondition instead of reading Ready on a raster layer', () => {
    renderDirectSelect();

    expect(screen.getByText('Edit anchors · Select a shape or path layer first')).not.toBeNull();
    expect(screen.queryByText('Ready')).toBeNull();
  });

  it('never prints the bare word Ready for Zoom or Hand: the tool hint fills the bar', () => {
    renderReadyBar('zoom');
    expect(screen.queryByText('Ready')).toBeNull();
    expect(screen.getByText(/^Click to zoom in, /u).className).toContain('truncate');
  });

  it('names the vector layer it is acting on and the live anchor selection', () => {
    renderDirectSelect(SQUARE);

    expect(screen.getByText('Edit anchors · Shape layer · Background · 4 anchors · none selected')).not.toBeNull();

    act(() => { useEditorStore.setState({ vectorSelection: { shapeIndex: 0, subpathIndex: 0, anchorIndex: 2 } }); });

    expect(screen.getByText('Edit anchors · Shape layer · Background · Anchor 3 of 4 · corner')).not.toBeNull();
  });
});

describe('the Move bar asks the question its toggle answers', () => {
  // The first options bar a new user sees offered one real control: three
  // buttons reading Off / Layer / Group, answers to a question the bar never
  // asked. The words were already in the manual and in the aria-label; only the
  // eye was left out.
  it('renders a visible "Auto-select" label beside the group that carries the name', () => {
    renderReadyBar('move');

    const group = screen.getByLabelText('Move auto-select');
    const label = screen.getByText('Auto-select');

    expect(label.className).toContain('text-secondary');
    expect(label.nextElementSibling).toBe(group);
    expect(group.getAttribute('aria-label')).toBe('Move auto-select');
  });
});

describe('the Gradient bar labels its controls instead of echoing them', () => {
  // Five controls, none labelled, then a 230 px chip reading their six values
  // back in order -- so "Linear" was on screen twice, 200 px apart, meaning the
  // gradient shape in one place and the blend space in the other. Each visible
  // label is the last word of its control's own accessible name, which is what
  // keeps Label in Name (WCAG 2.5.3) true.
  it('shows Shape, Color and Space beside their controls and echoes no values', () => {
    renderReadyBar('gradient');

    for (const [visible, accessibleName] of [
      ['Shape', 'Gradient shape'],
      ['Color', 'Gradient color'],
      ['Space', 'Gradient blend space'],
    ] as const) {
      const label = screen.getByText(visible);

      expect(label.className).toContain('text-secondary');
      expect(accessibleName.endsWith(visible.toLowerCase())).toBe(true);
    }

    expect(screen.getByRole('combobox', { name: 'Gradient shape' })).not.toBeNull();
    expect(screen.getByLabelText('Gradient color')).not.toBeNull();
    expect(screen.getByLabelText('Gradient blend space')).not.toBeNull();
    expect(screen.queryByText(/Opac 100%$/)).toBeNull();
  });
});

describe('the Crop bar leaves the gesture to the Hint', () => {
  // The bar's 360 px chip could only telegraph the sentence the status bar's
  // Hint says whole 26 px below -- "Draw crop · Free ratio · Resize
  // handles/fields · Enter apply · Esc…", cut mid-word. One sentence, once.
  it('renders the aspect ratio control and no fragment of the crop gesture', () => {
    renderReadyBar('crop');

    expect(screen.getByRole('combobox', { name: 'Crop aspect ratio' })).not.toBeNull();
    for (const fragment of ['Enter apply', 'Esc cancel', 'Draw crop', 'Resize handles/fields']) {
      expect(screen.queryByText(new RegExp(fragment))).toBeNull();
    }
  });
});

describe('selection and fill controls', () => {
  it('switches marquee modes, clamps exact dimensions, and reflects store changes back into controls', async () => {
    const user = userEvent.setup();
    renderReadyBar('marquee');

    expect(screen.getByRole('combobox', { name: 'Marquee aspect ratio' })).not.toBeNull();
    expect(screen.queryByRole('spinbutton', { name: 'Fixed size marquee width' })).toBeNull();

    await clickEnabled(user, 'Fixed size marquee style');
    expect(useEditorStore.getState().toolOptions.marqueeStyle).toBe('fixed-size');
    expect(screen.queryByRole('combobox', { name: 'Marquee aspect ratio' })).toBeNull();

    const width = screen.getByRole('spinbutton', { name: 'Fixed size marquee width' }) as HTMLInputElement;
    const height = screen.getByRole('spinbutton', { name: 'Fixed size marquee height' }) as HTMLInputElement;
    expect(width.value).toBe('200');
    expect(height.value).toBe('200');

    fireEvent.change(width, { target: { value: '0' } });
    fireEvent.blur(width);
    expect(useEditorStore.getState().toolOptions.marqueeFixedWidth).toBe(1);
    expect(width.value).toBe('1');
    fireEvent.change(height, { target: { value: '20000' } });
    fireEvent.blur(height);
    expect(useEditorStore.getState().toolOptions.marqueeFixedHeight).toBe(16384);
    expect(height.value).toBe('16384');

    fireEvent.change(width, { target: { value: '' } });
    fireEvent.blur(width);
    expect(useEditorStore.getState().toolOptions.marqueeFixedWidth).toBe(1);

    setOptions({ marqueeFixedWidth: 640, selectionMode: 'add' });
    expect(width.value).toBe('640');
    expect(screen.getByRole('radio', { name: 'Add to the current selection' }).getAttribute('aria-checked')).toBe('true');
  });

  it('hides wand connectivity outside contiguous mode and keeps threshold and preview wiring separate', async () => {
    const user = userEvent.setup();
    renderReadyBar('wand');

    expect(screen.getByLabelText('Magic wand contiguous connectivity')).not.toBeNull();
    await clickEnabled(user, 'Select all matching pixels');
    expect(useEditorStore.getState().toolOptions.wandContiguous).toBe(false);
    expect(screen.queryByLabelText('Magic wand contiguous connectivity')).toBeNull();

    await clickEnabled(user, 'Select only contiguous matching pixels');
    await clickEnabled(user, 'Use 8-way diagonal connectivity');
    await clickEnabled(user, 'Preview');
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      wandContiguous: true,
      wandDiagonal: true,
      wandPreview: false,
    });

    const threshold = screen.getByRole('spinbutton', { name: 'Magic wand threshold' }) as HTMLInputElement;
    fireEvent.change(threshold, { target: { value: '999' } });
    fireEvent.blur(threshold);
    expect(useEditorStore.getState().toolOptions.wandThreshold).toBe(255);
    expect(threshold.value).toBe('255');

    setOptions({ wandThreshold: 42, wandPreview: true });
    expect(threshold.value).toBe('42');
    expect(screen.getByRole('button', { name: 'Preview' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('keeps bucket and gradient opacity shared while routing their branch-specific toggles independently', async () => {
    const user = userEvent.setup();
    renderReadyBar('bucket');

    await clickEnabled(user, 'Fill all similar pixels');
    expect(useEditorStore.getState().toolOptions.bucketContiguous).toBe(false);
    expect(screen.queryByLabelText('Bucket fill contiguous connectivity')).toBeNull();

    const threshold = screen.getByRole('spinbutton', { name: 'Bucket fill threshold' }) as HTMLInputElement;
    fireEvent.change(threshold, { target: { value: '-5' } });
    fireEvent.blur(threshold);
    expect(useEditorStore.getState().toolOptions.bucketThreshold).toBe(0);

    const bucketOpacity = screen.getByRole('slider', { name: 'Fill opacity' });
    fireEvent.keyDown(bucketOpacity, { key: 'Home' });
    expect(useEditorStore.getState().toolOptions.fillOpacity).toBe(0);

    setTool('gradient');
    expect(screen.getByRole('slider', { name: 'Fill opacity' }).getAttribute('aria-valuenow')).toBe('0');
    expect(screen.getByRole('button', { name: 'Reverse gradient' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Dither' }).getAttribute('aria-pressed')).toBe('true');
    await clickEnabled(user, 'Reverse gradient');
    await clickEnabled(user, 'Dither');
    expect(screen.getByRole('button', { name: 'Reverse gradient' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Dither' }).getAttribute('aria-pressed')).toBe('false');
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      bucketContiguous: false,
      gradientDither: false,
      gradientReverse: true,
    });

    setOptions({ fillOpacity: 64 });
    expect(screen.getByRole('slider', { name: 'Fill opacity' }).getAttribute('aria-valuenow')).toBe('64');
  });
});

describe('paint controls', () => {
  it('offers automatic Spot Healing and a manually sampled Healing Brush', async () => {
    const user = userEvent.setup();
    renderReadyBar('heal');
    expect(screen.getByRole('radio', { name: toolOptionsBarCopy.healAutomaticLabel }).getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByRole('radio', { name: toolOptionsBarCopy.healSampledLabel }));
    expect(useEditorStore.getState().toolOptions.healAutomatic).toBe(false);
    expect(screen.getByRole('radio', { name: toolOptionsBarCopy.healSampledLabel }).getAttribute('data-state')).toBe('on');
    await user.click(screen.getByRole('radio', { name: toolOptionsBarCopy.healAutomaticLabel }));
    expect(useEditorStore.getState().toolOptions.healAutomatic).toBe(true);
    expect(screen.getByRole('slider', { name: 'Brush size' }).getAttribute('aria-valuemax')).toBe('96');
  });

  it('prints the unit in each slider readout: px for sizes, % for strengths, ° for the tip angle', () => {
    renderReadyBar('brush');
    setOptions({ brushSize: 48, brushHardness: 80, brushOpacity: 100, brushFlow: 35 });
    const readout = (name: string) => document.querySelector('[data-scrub-readout="' + name + '"]')?.textContent;
    expect(readout('Brush size')).toBe('48 px');
    expect(readout('Brush hardness')).toBe('80%');
    expect(readout('Brush opacity')).toBe('100%');
    expect(readout('Brush flow')).toBe('35%');
    cleanup();

    renderReadyBar('liquify');
    expect(readout('Liquify brush size')).toMatch(/^\d+ px$/u);
    expect(readout('Liquify strength')).toMatch(/^\d+%$/u);
    // The slider's visible word is the one its accessible name and tooltip use.
    expect(screen.getByText('Strength')).toBeTruthy();
    expect(screen.queryByText('Force')).toBeNull();
    cleanup();

    renderReadyBar('shape');
    setOptions({ shapeKind: 'polygon', shapeSides: 7 });
    expect(readout('Polygon sides')).toBe('7');
  });

  it('shows and adjusts the actual healing diameter even after selecting a larger brush', () => {
    renderReadyBar('heal');
    setOptions({ brushSize: 512, healAutomatic: false });
    const slider = screen.getByRole('slider', { name: 'Brush size' });
    expect(slider.getAttribute('aria-valuenow')).toBe('192');
    expect(slider.getAttribute('aria-valuemax')).toBe('192');
    expect(document.querySelector('[data-scrub-readout="Brush size"]')?.textContent).toBe('192 px');
    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(191);
  });

  it('updates brush size from the keyboard, clamps at both ends, and resets through the scrub readout', () => {
    renderReadyBar('brush');

    const slider = screen.getByRole('slider', { name: 'Brush size' });
    // The scrub grip is `pointerOnly` now: the Slider beside it owns the keyboard
    // and the accessible name, so the grip is reached by its data handle.
    const readout = document.querySelector('[data-scrub-readout="Brush size"]');
    expect(readout).not.toBeNull();
    expect(slider.getAttribute('aria-valuenow')).toBe('48');
    expect(readout?.getAttribute('role')).toBeNull();
    expect(readout?.getAttribute('aria-hidden')).toBe('true');

    // The slider's end is the range the `[`/`]` keys also clamp to. It used to
    // stop at 256 while the keys ran to 512, which is what made the readout show
    // values this control could not represent.
    fireEvent.keyDown(slider, { key: 'End' });
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(BRUSH_SIZE_MAX);
    expect(slider.getAttribute('aria-valuenow')).toBe(BRUSH_SIZE_MAX.toString());

    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(BRUSH_SIZE_MAX - 10);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(BRUSH_SIZE_MIN);

    // The double-click reset is a pointer gesture and stays on the grip.
    fireEvent.doubleClick(readout!);
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(48);
    setOptions({ brushSize: 73 });
    expect(slider.getAttribute('aria-valuenow')).toBe('73');
    expect(readout?.textContent).toBe('73 px');
  });

  // The keyboard walked brush size to 512 while this control was built to 256,
  // so ScrubValue's arrow path clamped the store value into its own range: one
  // ArrowDown at 512 dropped to 256 and silently halved the brush.
  it('nudges from the top of the brush-size range instead of halving it', () => {
    renderReadyBar('brush');
    setOptions({ brushSize: BRUSH_SIZE_MAX });

    const slider = screen.getByRole('slider', { name: 'Brush size' });
    expect(slider.getAttribute('aria-valuenow')).toBe(BRUSH_SIZE_MAX.toString());
    expect(slider.getAttribute('aria-valuemax')).toBe(BRUSH_SIZE_MAX.toString());

    fireEvent.keyDown(slider, { key: 'ArrowDown' });
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(BRUSH_SIZE_MAX - 1);
  });

  it('represents every size the brush-size keys can reach', () => {
    renderReadyBar('brush');

    const slider = screen.getByRole('slider', { name: 'Brush size' });
    expect(slider.getAttribute('aria-valuemax')).toBe(BRUSH_SIZE_MAX.toString());
    expect(slider.getAttribute('aria-valuemin')).toBe(BRUSH_SIZE_MIN.toString());
    expect(clampBrushSize(Number.POSITIVE_INFINITY)).toBe(BRUSH_SIZE_MAX);
  });

  it('keeps Brush and Eraser image-tip selections independent and replaces procedural hardness only when needed', async () => {
    const restoreCanvas = stubCanvas2D();
    const user = userEvent.setup();
    const [firstTip, secondTip] = getStarterBrushTips();
    expect(firstTip).toBeDefined();
    expect(secondTip).toBeDefined();

    try {
      renderReadyBar('brush');
      await clickEnabled(user, brushTipTriggerName());
      await clickEnabled(user, firstTip?.name ?? 'Missing first starter tip');
      expect(useEditorStore.getState().toolOptions).toMatchObject({
        brushTipId: firstTip?.id,
        eraserTipId: null,
      });
      expect(screen.queryByRole('slider', { name: 'Brush hardness' })).toBeNull();
      expect(screen.getByText(toolOptionsBarCopy.tipEdgePill.label)).not.toBeNull();
      expect(screen.getByRole('slider', { name: 'Brush tip angle' })).not.toBeNull();

      await user.keyboard('{Escape}');
      setTool('eraser');
      expect(screen.getByRole('button', { name: brushTipTriggerName() }).textContent).toContain('Round');
      await clickEnabled(user, brushTipTriggerName());
      await clickEnabled(user, secondTip?.name ?? 'Missing second starter tip');
      expect(useEditorStore.getState().toolOptions).toMatchObject({
        brushTipId: firstTip?.id,
        eraserTipId: secondTip?.id,
      });
      expect(screen.queryByRole('slider', { name: 'Brush hardness' })).toBeNull();
      expect(screen.getByText(toolOptionsBarCopy.tipEdgePill.label)).not.toBeNull();

      await user.keyboard('{Escape}');
      await clickEnabled(user, 'Follows stroke');
      expect(useEditorStore.getState().toolOptions.eraserTipFollowDirection).toBe(true);
      expect(useEditorStore.getState().toolOptions.brushTipFollowDirection).toBe(false);
    } finally {
      restoreCanvas();
    }
  });

  it('opens Brush tips on the tip in use and moves through them with the arrow keys', async () => {
    const restoreCanvas = stubCanvas2D();
    const user = userEvent.setup();
    const tips = getStarterBrushTips();
    try {
      renderReadyBar('brush');
      act(() => useEditorStore.getState().updateToolOptions({ brushTipId: tips[1]!.id }));
      await clickEnabled(user, brushTipTriggerName(tips[1]!.name));
      const row = (name: string) => screen.getByRole('button', { name });
      expect(document.activeElement).toBe(row(tips[1]!.name));
      await user.keyboard('{ArrowDown}');
      expect(document.activeElement).toBe(row(tips[2]!.name));
      expect(useEditorStore.getState().toolOptions.brushTipId).toBe(tips[1]!.id);
      await user.keyboard('{Enter}');
      expect(useEditorStore.getState().toolOptions.brushTipId).toBe(tips[2]!.id);
      // The pick closes the list over the photo and hands focus back to its button.
      const trigger = screen.getByRole('button', { name: brushTipTriggerName(tips[2]!.name) });
      await waitFor(() => expect(screen.queryByRole('dialog', { name: toolOptionsBarCopy.brushTipsHeading })).toBeNull());
      expect(document.activeElement).toBe(trigger);
      await user.click(trigger);
      await user.keyboard('{Home}{ArrowUp}');
      expect(document.activeElement).toBe(row('Round'));
    } finally {
      restoreCanvas();
    }
  });

  it('keeps the latest custom brush-tip choice when decodes finish out of order', async () => {
    const restoreCanvas = stubCanvas2D();
    const user = userEvent.setup();
    const baseTip = getStarterBrushTips()[0];
    if (!baseTip) throw new Error('Expected a starter brush tip fixture.');
    const firstStored = { id: 'custom:first', name: 'First custom tip', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' };
    const secondStored = { id: 'custom:second', name: 'Second custom tip', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' };
    let resolveFirst!: (tip: typeof baseTip) => void;
    let resolveSecond!: (tip: typeof baseTip) => void;
    const firstDecode = new Promise<typeof baseTip>((resolve) => { resolveFirst = resolve; });
    const secondDecode = new Promise<typeof baseTip>((resolve) => { resolveSecond = resolve; });
    const decode = vi.spyOn(brushTipLibrary, 'decodeStoredBrushTip').mockImplementation((stored) => (
      stored.id === firstStored.id ? firstDecode : secondDecode
    ));

    try {
      useEditorStore.setState({ customBrushTips: [firstStored, secondStored], decodedBrushTips: {} });
      renderReadyBar('brush');
      await clickEnabled(user, brushTipTriggerName());
      await clickEnabled(user, firstStored.name);
      await clickEnabled(user, brushTipTriggerName());
      await clickEnabled(user, secondStored.name);
      expect(decode.mock.calls.map(([stored]) => stored.id)).toEqual([firstStored.id, secondStored.id]);

      await act(async () => {
        resolveSecond({ ...baseTip, id: secondStored.id, name: secondStored.name });
        await secondDecode;
      });
      expect(useEditorStore.getState().toolOptions.brushTipId).toBe(secondStored.id);

      await act(async () => {
        resolveFirst({ ...baseTip, id: firstStored.id, name: firstStored.name });
        await firstDecode;
      });
      expect(useEditorStore.getState().toolOptions.brushTipId).toBe(secondStored.id);
      expect(useEditorStore.getState().decodedBrushTips[firstStored.id]).toBeUndefined();
    } finally {
      decode.mockRestore();
      restoreCanvas();
    }
  });

  it.each([
    { control: 'Aligned source', field: 'cloneAligned', initialControl: 'Same spot source', initialValue: false, nextValue: true, tool: 'clone' },
    { control: 'Sample all layers', field: 'cloneSampleMerged', initialControl: 'Sample this layer', initialValue: false, nextValue: true, tool: 'heal' },
    { control: 'Burn', field: 'dodgeBurnMode', initialControl: 'Dodge', initialValue: 'dodge', nextValue: 'burn', tool: 'dodgeBurn' },
    { control: 'Desaturate', field: 'spongeMode', initialControl: 'Saturate', initialValue: 'saturate', nextValue: 'desaturate', tool: 'sponge' },
    { control: 'Sharpen', field: 'blurSharpenMode', initialControl: 'Blur', initialValue: 'blur', nextValue: 'sharpen', tool: 'blurSharpen' },
  ] as const)('round-trips the $tool-specific $field control', async ({ control, field, initialControl, initialValue, nextValue, tool }) => {
    const user = userEvent.setup();
    renderReadyBar(tool);

    await clickEnabled(user, control);
    expect(useEditorStore.getState().toolOptions[field]).toBe(nextValue);
    expect(screen.getByRole('radio', { name: control }).getAttribute('aria-checked')).toBe('true');

    setOptions({ [field]: initialValue });
    expect(screen.getByRole('radio', { name: initialControl }).getAttribute('aria-checked')).toBe('true');
  });

  it.each([
    { field: 'dodgeBurnExposure', label: 'Dodge and burn exposure', max: 100, min: 0, tool: 'dodgeBurn' },
    { field: 'spongeRate', label: 'Sponge rate', max: 100, min: 0, tool: 'sponge' },
    { field: 'blurSharpenRate', label: 'Blur and sharpen rate', max: 100, min: 0, tool: 'blurSharpen' },
    { field: 'smudgeRate', label: 'Smudge rate', max: 100, min: 0, tool: 'smudge' },
    { field: 'liquifyStrength', label: 'Liquify strength', max: 100, min: 1, tool: 'liquify' },
  ] as const)('routes the $tool $label scrubber only to $field', ({ field, label, max, min, tool }) => {
    renderReadyBar(tool);
    const slider = screen.getByRole('slider', { name: label });

    fireEvent.keyDown(slider, { key: 'End' });
    expect(useEditorStore.getState().toolOptions[field]).toBe(max);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(useEditorStore.getState().toolOptions[field]).toBe(min);
  });

  // Text bar: Font, Size, Color, Bold/Italic, Alignment, Line height, Letter spacing, then Style and the placeholder field.
  it('orders the Text bar with Style after Letter spacing, the placeholder field last, and the unmatched preset named "None"', () => {
    renderReadyBar('text');
    const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Text') });
    const all = Array.from(region.querySelectorAll('*'));
    const order = [
      screen.getByRole('button', { name: 'Text color' }),
      screen.getByRole('spinbutton', { name: compactToolNumberMeta('text-line-height').ariaLabel }),
      screen.getByRole('spinbutton', { name: compactToolNumberMeta('text-letter-spacing').ariaLabel }),
      screen.getByText('Style'),
      screen.getByRole('combobox', { name: 'Type style preset' }),
      screen.getByRole('textbox', { name: textPlacementCopy.newTextDefaults }),
    ].map((element) => all.indexOf(element));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(screen.getByRole('combobox', { name: 'Type style preset' }).textContent).toContain('None');
    expect(screen.getByRole('combobox', { name: 'Type style preset' }).textContent).not.toContain('No preset');
  });

  // Crop's equal-weight text controls: Ratio, Flip, then one "Start from" pair in photo words.
  it('puts the crop start buttons behind a Start from caption in photo words, keeping full accessible names', () => {
    renderReadyBar('crop');
    const whole = screen.getByRole('button', { name: 'Start from whole photo' });
    const selection = screen.getByRole('button', { name: 'Start from selection' });
    expect(whole.textContent).toBe('Whole photo');
    expect(selection.textContent).toBe('Selection');
    expect(whole.parentElement?.textContent).toBe('Start fromWhole photoSelection');
    expect(screen.getByRole('button', { name: 'Flip' }).textContent).toBe('Flip');
    expect(toolOptionsBarCopy.cropStartCanvasHint).toContain('the whole photo');
    expect(toolOptionsBarCopy.cropStartCanvasHint).not.toMatch(/canvas/iu);
    const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Crop') });
    const all = Array.from(region.querySelectorAll('*'));
    expect(all.indexOf(screen.getByRole('button', { name: 'Flip' }))).toBeLessThan(all.indexOf(whole));
  });

  // Gradient: Shape, Color, Opacity, Space, then Reverse and Dither as two on/off buttons.
  it('orders the gradient bar Opacity before Space, with Reverse and Dither as pressed buttons', () => {
    renderReadyBar('gradient');
    const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Gradient') });
    const at = (element: HTMLElement) => Array.from(region.querySelectorAll('*')).indexOf(element);
    const opacity = screen.getByRole('slider', { name: 'Fill opacity' });
    const space = screen.getByRole('radio', { name: 'Blend gradient colors in sRGB space' });
    const reverse = screen.getByRole('button', { name: 'Reverse gradient' });
    const dither = screen.getByRole('button', { name: 'Dither' });
    expect(at(opacity)).toBeLessThan(at(space));
    expect(at(space)).toBeLessThan(at(reverse));
    expect(at(reverse)).toBeLessThan(at(dither));
    expect(screen.getByRole('radio', { name: 'Blend gradient colors in linear light' }).textContent).toBe('Linear light');
    expect(screen.queryByRole('radio', { name: 'Use normal gradient direction' })).toBeNull();
  });

  it('captions the wand and bucket scope and connectivity rows in plain words, and every sample source Sample', () => {
    const captions = toolOptionsBarCopy.moreGroupLabels;
    expect([captions['wand-contiguous'], captions['bucket-contiguous']]).toEqual(['Area', 'Area']);
    expect([captions['wand-connectivity'], captions['bucket-connectivity']]).toEqual(['Touching by', 'Touching by']);
    expect([
      captions['wand-sample-source'],
      captions['magnetic-edge-source'],
      captions['bucket-sample-source'],
    ]).toEqual(['Sample', 'Sample', 'Sample']);
  });

  // One option, one name: the wand preview is one pressed Preview button and its number is a threshold.
  it('draws the wand preview as one pressed Preview button, and the Magnetic Lasso number as Contrast', () => {
    renderReadyBar('wand');
    const preview = screen.getByRole('button', { name: 'Preview' });
    expect(preview.textContent).toBe('Preview');
    expect(preview.getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('No preview')).toBeNull();
    expect(screen.getByRole('button', { name: 'Smooth edge' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.body.innerHTML).not.toMatch(/tolerance/iu);
    cleanup();

    renderReadyBar('magneticLasso');
    expect(compactToolNumberMeta('magnetic-contrast').label).toBe('Contrast');
  });

  // Marquee's nine controls overflowed 1280 px: short visible words, the full names stay the accessible names.
  it('prints the Marquee subject, background and shape buttons in short words under a Select caption', () => {
    renderReadyBar('marquee');

    const subject = screen.getByRole('button', { name: 'Select Subject' });
    const background = screen.getByRole('button', { name: 'Select Background' });
    expect(subject.textContent).toBe('Subject');
    expect(background.textContent).toBe('Background');
    expect(subject.parentElement?.textContent).toBe('SelectSubjectBackground');
    const shape = screen.getByRole('button', { name: 'Exact size selection…' });
    expect(shape.textContent).toBe('Exact size…');
    expect(screen.queryByText('Create Shape Selection…')).toBeNull();
    // The tool's own settings come first; Subject and Background start a different selection, so they close the row.
    for (const setting of [shape, screen.getByRole('spinbutton', { name: 'Selection feather radius' })]) {
      expect(setting.compareDocumentPosition(subject) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(shape.className).toBe(subject.className);
  });

  // The guide pills that repeated the controls beside them are gone: Liquify, Text and Color Picker.
  it('shows no repeated-value guide pill on Liquify, Text or Color Picker', () => {
    renderReadyBar('liquify');
    expect(screen.queryByText(/^Liquify · /)).toBeNull();
    cleanup();

    renderReadyBar('text');
    expect(screen.queryByText(/ · Line | · Track /u)).toBeNull();
    cleanup();

    renderReadyBar('picker');
    expect(screen.queryByText(/samples foreground/u)).toBeNull();
  });
});

describe('ToolOptionsBar identity icon', () => {
  it.each([['brush', 'lucide-brush'], ['zoom', 'lucide-zoom-in'], ['marquee', 'lucide-square-dashed']] as const)('shows the %s tool icon, not the generic sliders glyph', (tool, iconClass) => {
    renderReadyBar(tool);
    const identity = screen.getAllByRole('status').find((el) => el.getAttribute('aria-label')?.startsWith(TOOL_LABELS[tool] + ' tool'))!;

    expect(identity.querySelector('svg')?.getAttribute('class')).toContain(iconClass);
    expect(identity.querySelector('.lucide-sliders-horizontal')).toBeNull();
  });
});

describe('ToolOptionsBar selection recipe pill', () => {
  it.each(['marquee', 'lasso', 'magneticLasso', 'wand'] as const)('does not restate the %s sliders in a recipe pill', (tool) => {
    renderReadyBar(tool);

    expect(screen.queryByText(/Edge contrast /)).toBeNull();
    expect(screen.queryByText(/^Selection ·/)).toBeNull();
    expect(screen.queryByText(/^Wand ·/)).toBeNull();
  });
});

describe('Tool Options numeric identity', () => {
  it.each(['essentials', 'pro'] as const)('shows whole labels in %s without changing tool values or history', (experienceMode) => {
    useEditorStore.setState({ experienceMode });
    renderReadyBar('brush');
    const before = useEditorStore.getState();
    expect(screen.getByText('Opacity')).not.toBeNull();
    expect(screen.getByText('Spacing')).not.toBeNull();
    expect(screen.queryByText('Opac')).toBeNull();
    expect(screen.queryByText('Spc')).toBeNull();
    setTool('bucket');
    expect(screen.getByText(compactToolNumberMeta('bucket-threshold').label)).not.toBeNull();
    expect(screen.queryByText('Thr')).toBeNull();
    setTool('marquee');
    expect(screen.getByRole('radio', { name: 'Subtract from the current selection' }).textContent).toBe('Subtract');
    expect(screen.getByRole('radio', { name: 'Intersect with the current selection' }).textContent).toBe('Intersect');
    expect(screen.queryByText('Sub')).toBeNull();
    expect(screen.queryByText('Int')).toBeNull();
    expect(useEditorStore.getState().toolOptions).toBe(before.toolOptions);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  // The compact control rendered the figure twice inside 118px (now 96px) -- a role="slider"
  // span that swallows typing, then the input that accepts it -- with a three
  // letter abbreviation wedged between them. Only the right copy was typeable and
  // it was the narrower of the two.
  it('prints a compact tool number once, in the field that accepts typing', () => {
    renderReadyBar('wand');

    const grip = document.querySelector('[data-scrub-readout="Magic wand threshold"]');
    expect(grip).not.toBeNull();

    const row = grip?.parentElement;
    expect(row?.className).toContain('min-w-[96px]');
    // The whole row's text is the label: the figure lives in the input,
    // which contributes no textContent.
    expect(row?.textContent).toBe(compactToolNumberMeta('wand-threshold').label);

    const field = screen.getByRole('spinbutton', { name: 'Magic wand threshold' }) as HTMLInputElement;
    expect(field.value).toBe(useEditorStore.getState().toolOptions.wandThreshold.toString());

    // The grip fronts a differently-named input and has no sibling Slider, so it
    // keeps its keyboard identity -- it is the only route across the full range.
    expect(grip?.getAttribute('role')).toBe('slider');
    expect(grip?.getAttribute('aria-label')).toBe('Magic wand threshold value');
  });

  // Every SliderField renders a real Slider and a scrub readout for one value.
  // The readout used to publish its own role="slider" and tabIndex=0, so one
  // parameter was two adjacent tab stops carrying the same aria-valuenow.
  it('gives each Tool Options parameter exactly one slider tab stop', () => {
    renderReadyBar('brush');

    const names = screen.getAllByRole('slider').map((el) => el.getAttribute('aria-label') ?? '');
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);

    // The falsifiable half: a SliderField that loses `pointerOnly` republishes
    // its readout as `<name> value` beside the Slider named `<name>`.
    for (const name of names) {
      expect(names).not.toContain(name + ' value');
    }
  });
});

describe('preset and specialist controls', () => {
  it('edits the custom gradient stop list without mutating non-gradient options', async () => {
    const user = userEvent.setup();
    setOptions({ gradientColorMode: 'custom' });
    renderReadyBar('gradient');

    const trigger = screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' });
    expect((trigger as HTMLButtonElement).disabled).toBe(false);
    await user.click(trigger);
    expect(screen.getByLabelText(toolOptionsBarCopy.gradientStopColor(1))).not.toBeNull();
    // The handles load with the first gradient edited.
    expect(await screen.findByRole('slider', { name: toolOptionsBarCopy.gradientStopPosition(2) })).not.toBeNull();
    expect(screen.getByLabelText(toolOptionsBarCopy.gradientStopOpacity(3))).not.toBeNull();
    expect(screen.getAllByRole('button', { name: /Delete gradient stop \d/ })).toHaveLength(3);

    await clickEnabled(user, 'Add stop');
    expect(useEditorStore.getState().toolOptions.gradientStops).toHaveLength(4);
    expect(useEditorStore.getState().toolOptions.gradientStops.map((stop) => stop.offset)).toEqual([0, 0.26, 0.52, 1]);
    // The new stop takes the color already there, so adding one changes nothing until it is edited.
    const [start, added, middle] = useEditorStore.getState().toolOptions.gradientStops;
    const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);
    for (const at of [1, 3, 5]) {
      expect(Math.abs(channel(added.color, at) - (channel(start.color, at) + channel(middle.color, at)) / 2)).toBeLessThanOrEqual(1);
    }
    expect(added.opacity).toBeCloseTo((start.opacity + middle.opacity) / 2);
    expect(screen.getAllByRole('button', { name: /Delete gradient stop \d/ })).toHaveLength(4);

    await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(2) }));
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(2) }));

    await clickEnabled(user, 'Reset custom gradient');
    expect(useEditorStore.getState().toolOptions.gradientStops).toEqual(baselineToolOptions.gradientStops);
    expect(useEditorStore.getState().toolOptions.gradientColorMode).toBe('custom');
  });

  it('previews the colors the next gradient drag will use, reversed when Reverse is on', () => {
    act(() => {
      useEditorStore.getState().setForegroundColor('#112233');
      useEditorStore.getState().setBackgroundColor('#445566');
    });
    renderReadyBar('gradient');
    const ramp = () => document.querySelector<HTMLElement>('[data-gradient-strip] > span')!.style.backgroundImage;
    expect(ramp()).toMatch(/^linear-gradient\(90deg, (#112233|rgb\(17, 34, 51\)), (#445566|rgb\(68, 85, 102\))\)$/);
    setOptions({ gradientReverse: true });
    expect(ramp()).toMatch(/^linear-gradient\(270deg/);
    setOptions({ gradientColorMode: 'fg-transparent' });
    expect(ramp()).toMatch(/#11223300|rgba\(17, 34, 51, 0\)/);
  });

  it('explains the custom gradient Reset and the two-stop minimum in tooltips, and adds a % to opacity', async () => {
    const user = userEvent.setup();
    setOptions({ gradientColorMode: 'custom' });
    renderReadyBar('gradient');
    await user.click(screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' }));

    const reset = screen.getByRole('button', { name: 'Reset custom gradient' });
    act(() => reset.focus());
    expect((await screen.findByRole('tooltip')).textContent).toBe(toolOptionsBarCopy.resetGradient);
    expect(toolOptionsBarCopy.resetGradient).toBe('Reset gradient');

    const opacityField = screen.getByLabelText(toolOptionsBarCopy.gradientStopOpacity(1));
    expect(opacityField.closest('[data-gradient-stop-opacity]')?.textContent).toContain('%');

    await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(3) }));
    expect(useEditorStore.getState().toolOptions.gradientStops).toHaveLength(2);
    const blocked = screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(1) });
    expect(blocked.getAttribute('aria-disabled')).toBe('true');
    act(() => blocked.focus());
    await waitFor(() => expect(screen.getByRole('tooltip').textContent).toBe(toolOptionsBarCopy.gradientMinimumStops));
    expect(toolOptionsBarCopy.gradientMinimumStops).toBe('A gradient needs at least 2 stops');
    await user.click(blocked);
    expect(useEditorStore.getState().toolOptions.gradientStops).toHaveLength(2);
  });

  it('keeps gradient stop identities distinct when two additions share a clock tick', async () => {
    const user = userEvent.setup();
    setOptions({ gradientColorMode: 'custom' });
    renderReadyBar('gradient');
    await user.click(screen.getByRole('button', { name: 'Edit custom gradient with 3 color stops' }));

    const originalIds = new Set(useEditorStore.getState().toolOptions.gradientStops.map((stop) => stop.id));
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(1_726_000_000_000);
    await clickEnabled(user, 'Add stop');
    await clickEnabled(user, 'Add stop');
    dateNow.mockRestore();

    const addedStops = useEditorStore.getState().toolOptions.gradientStops.filter((stop) => !originalIds.has(stop.id));
    expect(addedStops).toHaveLength(2);
    expect(new Set(addedStops.map((stop) => stop.id)).size).toBe(2);

    const [editedStop, deletedStop] = addedStops;
    if (!editedStop || !deletedStop) throw new Error('Expected two distinct added gradient stops.');
    const deletedColor = deletedStop.color;
    const ordinalFor = (id: string) => useEditorStore.getState().toolOptions.gradientStops.findIndex((stop) => stop.id === id) + 1;

    // The stop swatch opens the in-app picker; type the hex there.
    fireEvent.click(screen.getByRole('button', { name: toolOptionsBarCopy.gradientStopColor(ordinalFor(editedStop.id)) }));
    const stopHex = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(stopHex, { target: { value: '#123456' } });
    fireEvent.keyDown(stopHex, { key: 'Enter' });
    expect(useEditorStore.getState().toolOptions.gradientStops.find((stop) => stop.id === editedStop.id)?.color).toBe('#123456');
    expect(useEditorStore.getState().toolOptions.gradientStops.find((stop) => stop.id === deletedStop.id)?.color).toBe(deletedColor);

    // The stop position is the shared Slider now: End moves the thumb to the top of the track.
    (await screen.findByRole('slider', { name: toolOptionsBarCopy.gradientStopPosition(ordinalFor(editedStop.id)) })).focus();
    await user.keyboard('{End}');
    expect(ordinalFor(editedStop.id)).toBeGreaterThan(ordinalFor(deletedStop.id));

    await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(ordinalFor(deletedStop.id)) }));
    expect(useEditorStore.getState().toolOptions.gradientStops.some((stop) => stop.id === deletedStop.id)).toBe(false);
    expect(useEditorStore.getState().toolOptions.gradientStops.find((stop) => stop.id === editedStop.id)?.color).toBe('#123456');
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: toolOptionsBarCopy.deleteGradientStop(ordinalFor(editedStop.id)) }));
  });

  // The chip names the tool and the fields show x and y, so the readout
  // beside them is the size alone -- until the fields cannot edit the layer,
  // when it says why.
  it('shows the Move readout as the layer size only, and the reason once the layer locks', () => {
    renderReadyBar('move');
    const layer = activeLayerOf(useEditorStore.getState().document);
    if (!layer) throw new Error('Expected a raster layer fixture.');
    const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Move') });

    expect(within(region).getByText('128 × 96 px').className).toContain('text-secondary');
    // The bare figure carries a caption, so it is not read as a stray number.
    expect(within(region).getByText('Size').nextElementSibling?.textContent).toBe('128 × 96 px');
    expect(region.textContent).not.toContain('Move · ');
    expect(region.textContent).not.toContain('x 0, y 0');

    act(() => useEditorStore.getState().setLayerLocked(layer.id, true));
    expect(within(region).getByText('Locked Raster layer · ' + layer.name)).not.toBeNull();
    expect(within(region).queryByText('128 × 96 px')).toBeNull();
  });

  it('writes transform geometry in document units and exposes a focusable reason when the raster layer locks', () => {
    renderReadyBar('transform');
    const layer = activeLayerOf(useEditorStore.getState().document);
    expect(layer?.type).toBe('raster');
    if (!layer) throw new Error('Expected a raster layer fixture.');

    const x = screen.getByRole('spinbutton', { name: `Set X position for ${layer.name}` }) as HTMLInputElement;
    const y = screen.getByRole('spinbutton', { name: `Set Y position for ${layer.name}` }) as HTMLInputElement;
    const angle = screen.getByRole('spinbutton', { name: `Set rotation angle for ${layer.name}` }) as HTMLInputElement;

    fireEvent.change(x, { target: { value: '23' } });
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual(layer.offset);
    fireEvent.blur(x);
    fireEvent.change(y, { target: { value: '-7' } });
    fireEvent.blur(y);
    fireEvent.change(angle, { target: { value: '90' } });
    fireEvent.keyDown(angle, { key: 'Enter' });
    const updated = activeLayerOf(useEditorStore.getState().document);
    expect(updated?.offset).toEqual({ x: 23, y: -7 });
    expect(updated?.rotation).toBeCloseTo(Math.PI / 2);

    act(() => useEditorStore.getState().setLayerOffset(layer.id, { x: -12, y: 8 }));
    // The layer is now turned 90 degrees, so the fields show the visible box: the 128 × 96 layer
    // stands 96 wide and 128 tall around the same centre.
    expect(x.value).toBe('4');
    expect(y.value).toBe('-8');

    act(() => useEditorStore.getState().setLayerLocked(layer.id, true));
    const disabledX = screen.getByRole('spinbutton', { name: new RegExp(`Unlock ${layer.name} to edit X position`) });
    expect(disabledX.getAttribute('aria-disabled')).toBe('true');
    expect(disabledX.tabIndex).toBe(0);
    expect(screen.getByRole('spinbutton', { name: new RegExp(`Unlock ${layer.name} to edit rotation angle`) }).getAttribute('aria-disabled')).toBe('true');
  });

  it('shows pixel size and scale inline and buffers shifted arrow steps until settlement', () => {
    renderReadyBar('transform');
    const layer = activeLayerOf(useEditorStore.getState().document)!;
    expect(screen.getByRole('spinbutton', { name: transformGeometryCopy.width })).not.toBeNull();
    expect(screen.getByRole('spinbutton', { name: transformGeometryCopy.height })).not.toBeNull();
    expect(screen.getByRole('spinbutton', { name: transformGeometryCopy.scalePercent })).not.toBeNull();
    const x = screen.getByRole('spinbutton', { name: `Set X position for ${layer.name}` });
    const depth = useEditorStore.getState().history.undoStack.length;
    fireEvent.keyDown(x, { key: 'ArrowUp' });
    fireEvent.keyDown(x, { key: 'ArrowUp', shiftKey: true });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
    fireEvent.keyDown(x, { key: 'Enter' });
    expect(activeLayerOf(useEditorStore.getState().document)?.offset.x).toBe(11);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  });

  it.each(['move', 'transform'] as const)('sets the visible quad position from the %s toolbar', (tool) => {
    renderReadyBar(tool);
    const state = useEditorStore.getState();
    const document = state.document!;
    const layer = activeLayerOf(document)!;
    const corners = [
      { x: 120, y: 50 }, { x: 248, y: 50 }, { x: 248, y: 146 }, { x: 120, y: 146 },
    ] as const;
    const before = updateLayer(document, layer.id, (current) => ({ ...current, quad: { corners } }));
    act(() => state.previewDocument(before));
    const y = screen.getByRole('spinbutton', { name: `Set Y position for ${layer.name}` }) as HTMLInputElement;
    expect(y.value).toBe('50');

    const depth = state.history.undoStack.length;
    fireEvent.change(y, { target: { value: '-10.25' } });
    expect(useEditorStore.getState().document).toBe(before);
    fireEvent.keyDown(y, { key: 'Enter' });
    // The field shows one decimal; the stored corners below stay exact.
    expect(y.value).toBe('-10.2');
    expect(y.getAttribute('aria-describedby')).toBeNull();
    expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners)
      .toEqual(corners.map((corner) => ({ x: corner.x, y: corner.y - 60.25 })));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
    act(() => state.undo());
    expect(useEditorStore.getState().document).toEqual(before);
  });

  it('rotates the authoritative corners when Angle is entered after perspective', () => {
    renderReadyBar('transform');
    const layer = activeLayerOf(useEditorStore.getState().document);
    if (!layer) throw new Error('Expected a raster layer fixture.');

    act(() => useEditorStore.setState((state) => ({
      document: state.document && {
        ...state.document,
        layers: state.document.layers.map((candidate) => candidate.id === layer.id ? {
          ...candidate,
          quad: { corners: [{ x: 0, y: 0 }, { x: 128, y: 0 }, { x: 128, y: 96 }, { x: 0, y: 96 }] },
        } : candidate),
      },
    })));

    const angle = screen.getByRole('spinbutton', { name: new RegExp('rotation angle', 'i') });
    expect(angle.getAttribute('aria-disabled')).not.toBe('true');
    const before = useEditorStore.getState().document;
    const depth = useEditorStore.getState().history.undoStack.length;
    fireEvent.focus(angle);
    fireEvent.change(angle, { target: { value: '30' } });
    fireEvent.keyDown(angle, { key: 'Enter' });
    expect(activeLayerOf(useEditorStore.getState().document)?.rotation).toBeCloseTo(Math.PI / 6);
    expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners[0]?.x).not.toBe(0);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toEqual(before);
  });

  it('shows alignment for Sampled healing, which follows it, and not for Spot Healing', () => {
    renderReadyBar('heal');
    expect(screen.queryByLabelText('Healing source alignment')).toBeNull();
    setOptions({ healAutomatic: false });
    expect(screen.getByLabelText('Healing source alignment')).toBeTruthy();
    setOptions({ cloneAligned: true });
    expect(screen.getByRole('radio', { name: 'Aligned healing source' }).getAttribute('aria-checked')).toBe('true');
  });

  it.each(['clone', 'heal'] as const)('starts a Retouch layer for %s with All layers on, one Undo away', async (tool) => {
    const user = userEvent.setup();
    renderReadyBar(tool);
    const photo = useEditorStore.getState().document!.activeLayerId;
    await user.click(screen.getByRole('button', { name: toolOptionsBarCopy.retouchLayerAction }));
    const { document, history, toolOptions } = useEditorStore.getState();
    expect(document!.activeLayerId).not.toBe(photo);
    expect(document!.layers.find((layer) => layer.id === document!.activeLayerId)?.name).toBe(toolOptionsBarCopy.retouchLayerName);
    expect(toolOptions.cloneSampleMerged).toBe(true);
    expect(history.undoStack.map((command) => command.label)).toEqual(['Add layer']);
    // Already on it: nothing to start.
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.retouchLayerAction })).toBeNull();
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document!.activeLayerId).toBe(photo);
  });

  it('puts Clone and Heal source setup before every adjustable paint option', () => {
    renderReadyBar('clone');
    const cloneSource = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    const cloneAlignment = screen.getByLabelText('Clone source alignment');
    expect(cloneSource.compareDocumentPosition(cloneAlignment) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    setTool('heal');
    setOptions({ healAutomatic: false });
    const healMode = screen.getByLabelText(toolOptionsBarCopy.healModeLabel);
    const healSource = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    const healSampleSource = screen.getByLabelText('Heal sample');
    expect(healMode.compareDocumentPosition(healSource) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(healSource.compareDocumentPosition(healSampleSource) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('round-trips text content, styling, alignment, and fractional numeric limits', async () => {
    const user = userEvent.setup();
    renderReadyBar('text');

    const content = screen.getByRole('textbox', { name: textPlacementCopy.newTextDefaults }) as HTMLInputElement;
    fireEvent.change(content, { target: { value: 'A precise title' } });
    await clickEnabled(user, 'Turn bold text off');
    await clickEnabled(user, 'Center text');
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      textAlign: 'center',
      textBold: false,
      textContent: 'A precise title',
    });
    expect(screen.getByRole('button', { name: 'Turn bold text on' }).getAttribute('aria-pressed')).toBe('false');

    const lineHeight = screen.getByRole('spinbutton', { name: 'Text line height' }) as HTMLInputElement;
    const tracking = screen.getByRole('spinbutton', { name: 'Letter spacing' }) as HTMLInputElement;
    fireEvent.change(lineHeight, { target: { value: '0.1' } });
    fireEvent.blur(lineHeight);
    fireEvent.change(tracking, { target: { value: '81' } });
    fireEvent.blur(tracking);
    expect(useEditorStore.getState().toolOptions).toMatchObject({ textLineHeight: 0.5, textLetterSpacing: 80 });
    expect(lineHeight.value).toBe('0.5');
    expect(tracking.value).toBe('80');

    setOptions({ textContent: 'Store-authored copy', textLineHeight: 1.35 });
    expect(content.value).toBe('Store-authored copy');
    expect(lineHeight.value).toBe('1.35');
  });

  it('applies alignment, bold, italic and size to the selected committed text layer, one History entry each, as the Inspector does', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Committed text options test'));
    act(() => useEditorStore.getState().addTextLayer({ align: 'left', bold: false, content: 'Hello', fontSize: 48, italic: false }));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.getState().updateToolOptions({ textAlign: 'right', textBold: true, textFontSize: 30, textItalic: true });
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    const layerText = () => activeLayerOf(useEditorStore.getState().document)?.text;
    const undoLabels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);
    const before = undoLabels().length;

    // The bar shows the selected layer, not the tool defaults underneath it.
    expect(screen.getByRole('radio', { name: 'Align text left' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: 'Turn bold text on' }).getAttribute('aria-pressed')).toBe('false');

    await clickEnabled(user, 'Align text right');
    expect(layerText()?.align).toBe('right');
    expect(undoLabels().length).toBe(before + 1);
    await clickEnabled(user, 'Turn bold text on');
    expect(layerText()?.bold).toBe(true);
    await clickEnabled(user, 'Turn italic text on');
    expect(layerText()?.italic).toBe(true);
    const size = screen.getByRole('spinbutton', { name: 'Text font size' }) as HTMLInputElement;
    expect(size.value).toBe('48');
    fireEvent.change(size, { target: { value: '64' } });
    fireEvent.blur(size);
    expect(layerText()?.fontSize).toBe(64);
    expect(undoLabels().slice(before)).toEqual(['Edit text', 'Edit text', 'Edit text', 'Edit text']);
  });

  it('shows and edits the selected text layer\'s line height and letter spacing, one Undo step per scrub', () => {
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Committed text spacing test'));
    act(() => useEditorStore.getState().addTextLayer({ content: 'Hello', fontSize: 24, letterSpacing: 2, lineHeight: 1.5 }));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.getState().updateToolOptions({ textLetterSpacing: 0, textLineHeight: 1 });
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    const layerText = () => activeLayerOf(useEditorStore.getState().document)?.text;
    const undoDepth = () => useEditorStore.getState().history.undoStack.length;
    const before = undoDepth();
    const field = (name: string) => screen.getByRole('spinbutton', { name }) as HTMLInputElement;
    const lineHeight = compactToolNumberMeta('text-line-height').ariaLabel;
    const spacing = compactToolNumberMeta('text-letter-spacing').ariaLabel;

    expect(field(lineHeight).value).toBe('1.5');
    expect(field(spacing).value).toBe('2');

    fireEvent.change(field(lineHeight), { target: { value: '2' } });
    fireEvent.blur(field(lineHeight));
    expect(layerText()?.lineHeight).toBe(2);
    expect(undoDepth()).toBe(before + 1);

    const grip = screen.getByRole('slider', { name: spacing + ' value' });
    grip.setPointerCapture = vi.fn();
    grip.hasPointerCapture = vi.fn(() => false);
    const pointer = (type: string, clientX: number) => fireEvent(grip, new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointermove', 40);
    // The figure follows the drag; the layer waits for the release.
    expect(Number(field(spacing).value)).toBeGreaterThan(2);
    expect(layerText()?.letterSpacing).toBe(2);
    pointer('pointerup', 40);
    expect(layerText()?.letterSpacing).toBe(Number(field(spacing).value));
    expect(layerText()?.letterSpacing).toBeGreaterThan(2);
    expect(undoDepth()).toBe(before + 2);
  });

  it('shows the selected text layer\'s colour and style, and applies each as one History entry', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Committed text colour test'));
    act(() => useEditorStore.getState().addTextLayer({ color: '#336633', content: 'Hello' }));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, foregroundColor: '#aa0000', hubOpen: false });
    renderBar();
    const layerText = () => activeLayerOf(useEditorStore.getState().document)?.text;
    const undoLabels = () => useEditorStore.getState().history.undoStack.map((entry) => entry.label);
    const before = undoLabels().length;

    await user.click(screen.getByRole('button', { name: 'Text color' }));
    const hex = screen.getByRole('textbox', { name: 'Hex' }) as HTMLInputElement;
    expect(hex.value.toLowerCase()).toContain('336633');
    fireEvent.change(hex, { target: { value: '#111111' } });
    fireEvent.keyDown(hex, { key: 'Enter' });
    expect(layerText()?.color).toBe('#336633');
    // Escape drops the pick; Enter with nothing left to apply closes the picker and keeps it.
    fireEvent.keyDown(hex, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBeNull();
    expect(layerText()?.color).toBe('#336633');
    expect(undoLabels()).toHaveLength(before);
    await user.click(screen.getByRole('button', { name: 'Text color' }));
    const again = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(again, { target: { value: '#111111' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() => expect(layerText()?.color).toBe('#111111'));
    expect(useEditorStore.getState().foregroundColor).toBe('#111111');
    expect(undoLabels().slice(before)).toEqual(['Edit text']);

    await user.click(screen.getByRole('combobox', { name: 'Type style preset' }));
    await user.click(await screen.findByRole('option', { name: 'Caption' }));
    expect(undoLabels().slice(before)).toEqual(['Edit text', 'Apply Caption text style']);
    expect(screen.getByRole('combobox', { name: 'Type style preset' }).textContent).toContain('Caption');
  });

  it('shows a selected layer whose letters differ as mixed, and one choice gives all of them the same style', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Mixed text options test'));
    act(() => useEditorStore.getState().addTextLayer({ bold: false, color: '#336633', content: 'Big sale', fontSize: 24, italic: false,
      runs: [{ start: 0, end: 3, style: { bold: true, color: '#cc2200', fontSize: 48, fontWeight: 700 } }] }));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    const layerText = () => activeLayerOf(useEditorStore.getState().document)?.text;
    const before = useEditorStore.getState().history.undoStack.length;
    const size = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Text font size' });
    expect([size.value, size.placeholder, size.getAttribute('aria-valuetext')]).toEqual(['', '—', 'Mixed']);
    const bold = screen.getByRole('button', { name: 'Turn bold text on' });
    expect(bold.getAttribute('aria-pressed')).toBe('mixed');
    expect(screen.getByRole('button', { name: 'Turn italic text on' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Text color' }).textContent).toBe('—');
    expect(screen.getByRole('combobox', { name: 'Type style preset' }).textContent).toContain('None');

    // The text's own size is a real change here: it is not what the first word has.
    fireEvent.change(size, { target: { value: '24' } });
    fireEvent.blur(size);
    expect(layerText()).toMatchObject({ fontSize: 24, runs: [{ start: 0, end: 3, style: { bold: true, color: '#cc2200', fontWeight: 700 } }] });
    expect(size.value).toBe('24');
    await user.click(bold);
    expect(layerText()).toMatchObject({ bold: true, runs: [{ start: 0, end: 3, style: { color: '#cc2200' } }] });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before + 2);
  });

  it('offers Weight for text whose font has weights, and none for a font Bold already covers', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Weight test'));
    act(() => useEditorStore.getState().addTextLayer({ bold: false, content: 'Sale', fontFamily: 'Inter, system-ui, sans-serif' }));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    const layerText = () => activeLayerOf(useEditorStore.getState().document)?.text;
    const weight = screen.getByRole('combobox', { name: 'Text weight' });
    expect(weight.textContent).toContain('Regular');
    await user.click(weight);
    await user.click(await screen.findByRole('option', { name: 'Semibold' }));
    expect(layerText()).toMatchObject({ bold: true, fontWeight: 600 });
    act(() => useEditorStore.getState().setTextContent(useEditorStore.getState().document!.activeLayerId!, { fontFamily: 'Georgia, "Times New Roman", serif' }));
    expect(screen.queryByRole('combobox', { name: 'Text weight' })).toBeNull();
  });

  it('shows the style of the letters selected in the open edit, not of the whole text', () => {
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Selected letters test'));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    const draft = { ...createTextContent(240, 160), bold: false, content: 'Big sale', fontSize: 24, fontWeight: 400,
      runs: [{ start: 0, end: 3, style: { bold: true, fontSize: 48, fontWeight: 700 } }] };
    let publish!: ReturnType<typeof useCanvasActionsRegistry>['publishInlineTextStyle'];
    function Publisher() { publish = useCanvasActionsRegistry().publishInlineTextStyle; return null; }
    render(<CanvasActionsProvider><TooltipProvider><Publisher /><ToolOptionsBar /></TooltipProvider></CanvasActionsProvider>);
    const shown = () => [screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Text font size' }).value,
      screen.getByRole('button', { name: /^Turn bold text/ }).getAttribute('aria-pressed')];
    act(() => publish(draft, { layerId: 'text', range: { start: 0, end: 3 } }));
    expect(shown()).toEqual(['48', 'true']);
    act(() => publish(draft, { layerId: 'text', range: { start: 4, end: 8 } }));
    expect(shown()).toEqual(['24', 'false']);
    act(() => publish(draft, { layerId: 'text', range: { start: 2, end: 5 } }));
    expect(shown()).toEqual(['', 'mixed']);
    act(() => publish(draft, { layerId: 'text', range: null }));
    expect(shown()).toEqual(['', 'mixed']);
  });

  function renderTwoTextLayers() {
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Two text layers test'));
    act(() => useEditorStore.getState().addTextLayer({ color: '#336633', content: 'Second', fontSize: 24, letterSpacing: 2 }));
    const other = useEditorStore.getState().document!.activeLayerId!;
    act(() => useEditorStore.getState().addTextLayer({ color: '#336633', content: 'First', fontSize: 24, letterSpacing: 2 }));
    const picked = useEditorStore.getState().document!.activeLayerId!;
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    renderBar();
    // As on the canvas: the press on other text selects it before the picker or field hears of the press.
    const canvas = window.document.body.appendChild(window.document.createElement('div'));
    canvas.addEventListener('pointerdown', () => act(() => useEditorStore.getState().setActiveLayer(other)));
    const text = (id: string) => useEditorStore.getState().document?.layers.find((layer) => layer.id === id)?.text;
    const depth = useEditorStore.getState().history.undoStack.length;
    return { canvas, other, picked, text, added: () => useEditorStore.getState().history.undoStack.length - depth };
  }

  async function pickColour(user: ReturnType<typeof userEvent.setup>, value: string) {
    await user.click(screen.getByRole('button', { name: 'Text color' }));
    const hex = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(hex, { target: { value } });
    fireEvent.keyDown(hex, { key: 'Enter' });
  }

  it('settles a colour pick and a typed figure on their own layer when the next press selects other text', async () => {
    const user = userEvent.setup();
    const { added, canvas, other, picked, text } = renderTwoTextLayers();
    const spacing = screen.getByRole('spinbutton', { name: 'Letter spacing' });
    act(() => spacing.focus());
    fireEvent.change(spacing, { target: { value: '7' } });
    fireEvent.pointerDown(canvas);
    expect([text(picked)?.letterSpacing, text(other)?.letterSpacing, added()]).toEqual([7, 2, 1]);

    act(() => useEditorStore.getState().setActiveLayer(picked));
    await pickColour(user, '#111111');
    fireEvent.pointerDown(canvas);
    expect([text(picked)?.color, text(other)?.color, added()]).toEqual(['#111111', '#336633', 2]);
    canvas.remove();
  });

  it('settles an open colour pick once when a shortcut changes the tool, and Undo and Redo carry it', async () => {
    const user = userEvent.setup();
    const { added, picked, text } = renderTwoTextLayers();
    const before = text(picked);
    await pickColour(user, '#111111');
    act(() => useEditorStore.getState().setActiveTool('move'));
    await waitFor(() => expect(text(picked)?.color).toBe('#111111'));
    expect(added()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(text(picked)).toEqual(before);
    act(() => useEditorStore.getState().redo());
    expect(text(picked)?.color).toBe('#111111');
  });

  it('drops a scrub whose layer stopped being the selected one, and Undo and Redo carry a finished one', () => {
    const { added, other, picked, text } = renderTwoTextLayers();
    const grip = () => screen.getByRole('slider', { name: 'Text font size value' });
    const pointer = (type: string, clientX: number) => {
      grip().setPointerCapture = vi.fn();
      grip().hasPointerCapture = vi.fn(() => false);
      fireEvent(grip(), new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    };
    const before = useEditorStore.getState().document?.layers;
    pointer('pointerdown', 0);
    pointer('pointermove', 40);
    act(() => useEditorStore.getState().setActiveLayer(other));
    pointer('pointerup', 40);
    expect([text(picked)?.fontSize, text(other)?.fontSize, added()]).toEqual([24, 24, 0]);

    act(() => useEditorStore.getState().setActiveLayer(picked));
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointermove', 40);
    pointer('pointerup', 40);
    const size = text(picked)!.fontSize;
    expect(size).toBeGreaterThan(24);
    expect(added()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.layers).toEqual(before);
    act(() => useEditorStore.getState().redo());
    expect(text(picked)?.fontSize).toBe(size);
  });

  it('leaves a selected text layer inside a locked group alone and sets the tool default only', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Locked group text test'));
    act(() => useEditorStore.getState().addTextLayer({ align: 'left', bold: false, content: 'Hello' }));
    const open = useEditorStore.getState().document!;
    const group = { ...createGroupLayer({ id: 'lockup', name: 'Lockup', width: 240, height: 160 }), locked: true };
    const layers = [...open.layers.map((layer) => layer.text ? { ...layer, parentId: group.id } : layer), group];
    useEditorStore.setState({ document: { ...open, layers }, canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.getState().updateToolOptions({ textAlign: 'center', textBold: false });
    renderBar();
    const before = useEditorStore.getState();
    expect(activeLayerOf(before.document)?.text?.content).toBe('Hello');

    await clickEnabled(user, 'Align text right');
    await clickEnabled(user, 'Turn bold text on');

    expect(useEditorStore.getState().toolOptions).toMatchObject({ textAlign: 'right', textBold: true });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('only sets the tool default when no text layer is selected', async () => {
    const user = userEvent.setup();
    renderReadyBar('text');
    const document = useEditorStore.getState().document;
    const historyBefore = useEditorStore.getState().history;
    await clickEnabled(user, 'Align text right');
    expect(useEditorStore.getState().toolOptions.textAlign).toBe('right');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history).toBe(historyBefore);
  });

  it('applies Bold, Italic, Align, and Font directly to an active inline text draft without closing or committing when using the Font dropdown', async () => {
    const user = userEvent.setup();
    const document = createBlankDocument(240, 160, 'Inline text options test');
    useEditorStore.getState().setDocument(document);
    useEditorStore.getState().setActiveTool('text');
    // Set tool defaults different from the inline draft to prove the bar reflects and edits the live draft.
    useEditorStore.getState().updateToolOptions({
      textAlign: 'left',
      textBold: true,
      textFontFamily: 'Inter, system-ui, sans-serif',
      textItalic: false,
    });
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });

    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const onDraftHistory = vi.fn();
    const liveEditRef = { current: null as InlineTextEditState | null };
    const liveSessionRef = { current: null as TextDraftSession | null };

    function InlineHarness() {
      const { publishInlineTextStyle } = useCanvasActionsRegistry();
      const inputRef = useRef<HTMLTextAreaElement | null>(null);
      const editRef = useRef<InlineTextEditState | null>(null);
      const sessionRef = useRef<TextDraftSession | null>(null);
      const [edit, setEditState] = useState<InlineTextEditState | null>(null);
      const setEdit = (next: InlineTextEditState) => {
        editRef.current = next;
        liveEditRef.current = next;
        liveSessionRef.current = sessionRef.current;
        setEditState(next);
      };
      const inlineTextBox = useInlineTextBox({ editRef, sessionRef, setEdit });
      canvasActionsMock.updateInlineTextStyle = inlineTextBox.changeLayout;
      canvasActionsMock.focusInlineText = useInlineTextFocus({ active: edit !== null, inputRef, onHistoryIntent: onDraftHistory });

      useEffect(() => {
        inlineTextBox.beginPlacement({ x: 12, y: 16, w: 140, h: 60 }, true);
        inlineTextBox.changeLayout({
          align: 'center',
          bold: false,
          fontFamily: 'Georgia, "Times New Roman", serif',
          italic: true,
        });
      // eslint-disable-next-line react-hooks/exhaustive-deps -- Mount one live draft for the test.
      }, []);

      useLayoutEffect(() => {
        publishInlineTextStyle(edit?.currentText ?? null);
      }, [edit, publishInlineTextStyle]);

      return (
        <>
          <ToolOptionsBar />
          {edit ? (
            <div data-inline-text-editor="true">
              <InlineTextInput
                ariaLabel="Edit text"
                inputRef={inputRef}
                onCancel={onCancel}
                onCommit={onCommit}
                onInputMutation={() => ({ ok: true as const })}
                origin={{ x: 12, y: 16 }}
                value={edit.draft}
              >
                <span data-testid="live-style">
                  {`${edit.currentText.fontFamily}|${String(edit.currentText.bold)}|${String(edit.currentText.fontWeight)}|${String(edit.currentText.italic)}|${edit.currentText.align}`}
                </span>
              </InlineTextInput>
            </div>
          ) : null}
        </>
      );
    }

    render(
      <CanvasActionsProvider>
        <TooltipProvider>
          <InlineHarness />
        </TooltipProvider>
      </CanvasActionsProvider>,
    );

    // Bar reflects the live inline draft rather than stale toolOptions defaults.
    expect(screen.getByRole('button', { name: 'Turn bold text on' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Turn italic text off' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Center text' }).getAttribute('aria-checked')).toBe('true');

    // Bold, Italic, and Align update the inline draft immediately.
    const draftInput = screen.getByRole('textbox', { name: 'Edit text' });
    const expectTypingInDraft = async () => {
      await waitFor(() => expect(globalThis.document.activeElement).toBe(draftInput));
      // The next letter goes to the draft, not the Brush shortcut; Cmd+Z undoes draft typing, not the document.
      await user.keyboard('b');
      await user.keyboard('{Meta>}z{/Meta}');
      expect(useEditorStore.getState().activeTool).toBe('text');
    };
    await clickEnabled(user, 'Turn bold text on');
    await expectTypingInDraft();
    await clickEnabled(user, 'Turn italic text off');
    await expectTypingInDraft();
    await clickEnabled(user, 'Align text left');
    await expectTypingInDraft();
    // Focus stranded on a control (Tab, a click that changes nothing) still never runs tool shortcuts or document Undo.
    screen.getByRole('button', { name: 'Turn bold text off' }).focus();
    const historyCallsBefore = onDraftHistory.mock.calls.length;
    await user.keyboard('{Meta>}z{/Meta}');
    expect(onDraftHistory.mock.calls.length).toBe(historyCallsBefore + 1);
    await user.keyboard('v');
    expect(useEditorStore.getState().activeTool).toBe('text');
    expect(globalThis.document.activeElement).toBe(draftInput);

    expect(liveEditRef.current?.currentText).toMatchObject({
      align: 'left',
      bold: true,
      fontWeight: 700,
      italic: false,
    });

    // Opening and choosing from the Font browser updates the inline draft (even when choosing
    // the font already stored in toolOptions) without committing or closing the inline edit.
    const fontTrigger = screen.getByRole('button', { name: 'Font: Serif' });
    await user.click(fontTrigger);
    await user.click(await screen.findByRole('option', { name: /Use Sans \(Inter\)/ }));
    await waitFor(() => expect(globalThis.document.activeElement).toBe(draftInput));

    expect(liveEditRef.current?.currentText.fontFamily).toBe('Inter, system-ui, sans-serif');
    expect(screen.getByTestId('live-style').textContent).toBe('Inter, system-ui, sans-serif|true|700|false|left');
    expect(screen.getByRole('textbox', { name: 'Edit text' })).not.toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // The size field keeps focus while the person types in it and hands it back on Enter.
    const sizeField = screen.getByRole('spinbutton', { name: 'Text font size' });
    await user.click(sizeField);
    await user.keyboard('{Control>}a{/Control}36');
    expect(globalThis.document.activeElement).toBe(sizeField);
    await user.keyboard('{Enter}');
    expect(liveEditRef.current?.currentText.fontSize).toBe(36);
    await waitFor(() => expect(globalThis.document.activeElement).toBe(draftInput));

    // A style preset applies to the draft and typing continues in the text.
    await user.click(screen.getByRole('combobox', { name: 'Type style preset' }));
    await user.click(await screen.findByRole('option', { name: 'Caption' }));
    await waitFor(() => expect(globalThis.document.activeElement).toBe(draftInput));
    expect(onCommit).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // Changing the options-bar Text color swatch updates the live draft and foregroundColor
    // in one draft undo frame without writing History.
    const pastBeforeColorPick = liveSessionRef.current!.past.length;
    const colorBeforePick = liveEditRef.current!.currentText.color;
    const colorSwatch = screen.getByRole('button', { name: 'Text color' });
    await user.click(colorSwatch);
    const hexInput = screen.getByRole('textbox', { name: 'Hex' });
    fireEvent.change(hexInput, { target: { value: '#111111' } });
    fireEvent.keyDown(hexInput, { key: 'Enter' });

    expect(liveEditRef.current?.currentText.color).toBe('#111111');
    expect(useEditorStore.getState().foregroundColor).toBe('#111111');
    expect(liveSessionRef.current!.past.length).toBe(pastBeforeColorPick + 1);
    // Neither key reaches the draft through the picker's portal: Enter leaves the picker open, the first Escape reverts
    // the half-typed value, and the next one puts the old color back.
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBe(hexInput);
    fireEvent.change(hexInput, { target: { value: '#22' } });
    fireEvent.keyDown(hexInput, { key: 'Escape' });
    expect((screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' })).value).toBe('#111111');
    fireEvent.keyDown(hexInput, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBeNull();
    expect(liveEditRef.current?.currentText.color).toBe(colorBeforePick);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // The Justify alignment radio renders a distinct icon from Left.
    const leftSvg = screen.getByRole('radio', { name: 'Align text left' }).querySelector('svg');
    const justifySvg = screen.getByRole('radio', { name: 'Justify text' }).querySelector('svg');
    expect(leftSvg).not.toBeNull();
    expect(justifySvg).not.toBeNull();
    expect(justifySvg?.innerHTML).not.toBe(leftSvg?.innerHTML);
  });

  it('leaves the colors of mixed draft letters alone until a pick is kept', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(240, 160, 'Mixed draft'));
    useEditorStore.getState().setActiveTool('text');
    useEditorStore.setState({ canvasSize: { width: 1200, height: 800, dpr: 1 }, hubOpen: false });
    const updateInlineTextStyle = vi.fn();
    canvasActionsMock.updateInlineTextStyle = updateInlineTextStyle;
    const text = { ...createTextContent(240, 160), color: '#336633', content: 'Big sale', runs: [{ start: 0, end: 3, style: { color: '#cc2200' } }] };
    function MixedDraft() {
      const { publishInlineTextStyle } = useCanvasActionsRegistry();
      useLayoutEffect(() => { publishInlineTextStyle(text); }, [publishInlineTextStyle]);
      return <ToolOptionsBar />;
    }
    render(<CanvasActionsProvider><TooltipProvider><MixedDraft /></TooltipProvider></CanvasActionsProvider>);
    const swatch = screen.getByRole('button', { name: 'Text color' });
    expect(swatch.textContent).toBe('—');
    const pick = async () => {
      await user.click(swatch);
      const hex = screen.getByRole('textbox', { name: 'Hex' });
      fireEvent.change(hex, { target: { value: '#111111' } });
      fireEvent.keyDown(hex, { key: 'Enter' });
      expect(updateInlineTextStyle).not.toHaveBeenCalled();
      return hex;
    };
    fireEvent.keyDown(await pick(), { key: 'Escape' });
    expect(updateInlineTextStyle).not.toHaveBeenCalled();
    expect(swatch.textContent).toBe('—');
    fireEvent.keyDown(await pick(), { key: 'Enter' });
    expect(updateInlineTextStyle).toHaveBeenCalledExactlyOnceWith({ color: '#111111' });
  });

  it('uses FontBrowser in the Text options bar with all built-in fonts and session-cached opt-in local fonts', async () => {
    const user = userEvent.setup();
    const queryLocalFonts = vi.fn(async () => [
      { family: 'Brand Headline', fullName: 'Brand Headline Bold', postscriptName: 'BrandHeadline-Bold', style: 'Bold' },
    ]);
    const originalQueryLocalFonts = (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
    Object.defineProperty(window, 'queryLocalFonts', { configurable: true, value: queryLocalFonts });
    resetLocalFontSessionForTests();

    try {
      const first = renderReadyBar('text');
      expect(queryLocalFonts).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Font: Sans (Inter)' }));
      // Exposes built-in fonts beyond the legacy 4-entry Select list and does not prompt until clicked.
      expect(screen.getByRole('option', { name: /Use Verdana/ })).toBeTruthy();
      expect(queryLocalFonts).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Load Installed Fonts' }));
      expect(await screen.findByRole('option', { name: /Use Brand Headline/ })).toBeTruthy();
      expect(queryLocalFonts).toHaveBeenCalledTimes(1);

      // Remounting keeps the loaded local fonts immediately available without re-prompting.
      first.unmount();
      renderReadyBar('text');
      await user.click(screen.getByRole('button', { name: 'Font: Sans (Inter)' }));
      const brandOption = screen.getByRole('option', { name: /Use Brand Headline/ });
      expect(screen.queryByRole('button', { name: 'Load Installed Fonts' })).toBeNull();
      await user.click(brandOption);

      expect(useEditorStore.getState().toolOptions.textFontFamily).toContain('Brand Headline');
      expect(queryLocalFonts).toHaveBeenCalledTimes(1);
    } finally {
      if (originalQueryLocalFonts === undefined) {
        delete (window as unknown as { queryLocalFonts?: unknown }).queryLocalFonts;
      } else {
        Object.defineProperty(window, 'queryLocalFonts', { configurable: true, value: originalQueryLocalFonts });
      }
      resetLocalFontSessionForTests();
    }
  });

  it('routes picker targeting and last-sample actions to the intended swatches and palette', async () => {
    const user = userEvent.setup();
    useEditorStore.getState().setDocument(createBlankDocument(128, 96, 'Picker options test'));
    useEditorStore.getState().setActiveTool('picker');
    useEditorStore.setState({
      backgroundColor: '#445566',
      foregroundColor: '#112233',
      lastPickedColor: {
        hex: '#A1B2C3',
        sampleSize: 3,
        source: 'merged',
        target: 'foreground',
        x: 10,
        y: 20,
      },
    });
    renderBar();

    await clickEnabled(user, 'Send last picked color #A1B2C3 to the background swatch');
    await clickEnabled(user, 'Save last picked color #A1B2C3 to the saved palette');
    await clickEnabled(user, 'Sample into background swatch');
    await clickEnabled(user, 'Sample active layer color');
    await clickEnabled(user, '5 by 5 average color sample');

    expect(useEditorStore.getState()).toMatchObject({
      backgroundColor: '#a1b2c3',
      savedColors: ['#a1b2c3'],
      toolOptions: {
        pickerSampleMerged: false,
        pickerSampleSize: 5,
        pickerTarget: 'background',
      },
    });

    setOptions({ pickerSampleMerged: true, pickerSampleSize: 1, pickerTarget: 'foreground' });
    expect(screen.getByRole('radio', { name: 'Sample into foreground swatch' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Point color sample' }).getAttribute('aria-checked')).toBe('true');
  });

  it('shows only shape-relevant geometry and reveals stroke width when vector stroke is enabled', async () => {
    const user = userEvent.setup();
    renderReadyBar('shape');

    expect(screen.getByRole('slider', { name: 'Rectangle corner radius' })).not.toBeNull();
    expect(screen.queryByRole('slider', { name: 'Polygon sides' })).toBeNull();
    await clickEnabled(user, 'Draw regular polygon shapes');
    expect(useEditorStore.getState().toolOptions.shapeKind).toBe('polygon');
    expect(screen.queryByRole('slider', { name: 'Rectangle corner radius' })).toBeNull();

    const sides = screen.getByRole('slider', { name: 'Polygon sides' });
    fireEvent.keyDown(sides, { key: 'End' });
    expect(useEditorStore.getState().toolOptions.shapeSides).toBe(12);

    await clickEnabled(user, 'Stroke');
    await clickEnabled(user, 'Fill');
    expect(useEditorStore.getState().toolOptions).toMatchObject({
      vectorFillEnabled: false,
      vectorStrokeEnabled: true,
    });
    expect(screen.getByRole('slider', { name: 'Vector stroke width' })).not.toBeNull();
    expectPillSentence(/^New vector layer colors: stroke .* \(background\)$/i);

    expect(screen.getByText('Background')).not.toBeNull();
    expect(screen.queryByText('Foreground / Background')).toBeNull();

    setOptions({ shapeKind: 'star', shapeSides: 7, vectorStrokeWidth: 9 });
    expect(screen.getByRole('slider', { name: 'Star points' }).getAttribute('aria-valuenow')).toBe('7');
    expect(screen.getByRole('slider', { name: 'Vector stroke width' }).getAttribute('aria-valuenow')).toBe('9');
  });

  it('says a shape needs Fill or Stroke before the drag, and not for the Pen, which adds its own stroke', () => {
    renderReadyBar('shape');
    setOptions({ shapeKind: 'rect', vectorFillEnabled: false, vectorStrokeEnabled: false });
    expect(screen.getByText(toolOptionsBarCopy.shapeNeedsPaint).getAttribute('role')).toBe('status');

    setTool('pen');
    expect(screen.queryByText(toolOptionsBarCopy.shapeNeedsPaint)).toBeNull();
    expect(screen.getByRole('slider', { name: 'Vector stroke width' })).not.toBeNull();
    setOptions({ vectorFillEnabled: true });
    expect(screen.queryByRole('slider', { name: 'Vector stroke width' })).toBeNull();
  });

  it('shows Stroke pressed when the Pen will add it, and swaps to Fill when that is turned off', async () => {
    const user = userEvent.setup();
    renderReadyBar('pen');
    setOptions({ vectorFillEnabled: false, vectorStrokeEnabled: false });
    expect(screen.getByRole('button', { name: 'Stroke' }).getAttribute('aria-pressed')).toBe('true');

    await clickEnabled(user, 'Stroke');
    expect(useEditorStore.getState().toolOptions).toMatchObject({ vectorFillEnabled: true, vectorStrokeEnabled: false });
    expect(screen.getByRole('button', { name: 'Fill' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Stroke' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('offers a line only its width: Fill and Stroke cannot change it', () => {
    renderReadyBar('shape');
    setOptions({ shapeKind: 'line', vectorFillEnabled: true, vectorStrokeEnabled: false });
    expect(screen.queryByRole('button', { name: 'Fill' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Stroke' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'Vector stroke width' })).not.toBeNull();
    expectPillSentence(/^New vector layer colors: stroke .* \(background\)$/i);

    setTool('pen');
    expect(screen.getByRole('button', { name: 'Fill' })).not.toBeNull();
  });

  it('leaves zoom to the view bar: Zoom and Hand carry no zoom cluster', () => {
    renderReadyBar('zoom');
    for (const tool of ['zoom', 'hand'] as const) {
      setTool(tool);
      expect(screen.queryByRole('spinbutton', { name: 'Canvas zoom percentage' })).toBeNull();
      expect(screen.queryByRole('button', { name: /zoom in|zoom out|fit|100%/i })).toBeNull();
    }
  });
});

describe('the brush-tip picker says which tip is chosen', () => {
  it('carries the visible tip name in its accessible name and marks the chosen row pressed', async () => {
    const restoreCanvas = stubCanvas2D();
    const user = userEvent.setup();
    const [firstTip] = getStarterBrushTips();
    expect(firstTip).toBeDefined();

    try {
      renderReadyBar('brush');
      const trigger = screen.getByRole('button', { name: brushTipTriggerName() });

      // WCAG 2.5.3 Label in Name: a voice-control user says what they can read,
      // so the visible tip name has to sit inside the accessible name. It used
      // to be the bare category, identical for every tip.
      expect(trigger.textContent?.trim()).toBe('Round');
      expect(trigger.getAttribute('aria-label')).toContain('Round');

      await user.click(trigger);
      // The slot count matters only once something has been imported.
      expect(screen.queryByText(/ imported$/)).toBeNull();
      // The list said which row was chosen in `bg-active` alone — a colour no
      // screen reader reads.
      expect(screen.getByRole('button', { name: 'Round' }).getAttribute('aria-pressed')).toBe('true');
      const tipRow = screen.getByRole('button', { name: firstTip?.name ?? 'Missing first starter tip' });
      expect(tipRow.getAttribute('aria-pressed')).toBe('false');

      await user.click(tipRow);
      expect(useEditorStore.getState().toolOptions.brushTipId).toBe(firstTip?.id);
      // The name follows the selection, so the control can be addressed by what
      // it now shows.
      await user.click(screen.getByRole('button', { name: brushTipTriggerName(firstTip?.name ?? '') }));
      expect(screen.getByRole('button', { name: 'Round' }).getAttribute('aria-pressed')).toBe('false');
      expect(
        screen.getByRole('button', { name: firstTip?.name ?? '' }).getAttribute('aria-pressed'),
      ).toBe('true');

      await user.keyboard('{Escape}');
    } finally {
      restoreCanvas();
    }
  });
});

describe('clone and healing say the source state in the same words', () => {
  it('reads "No source yet" then "Source set" for both tools, with the key hint as Healing\'s tooltip', () => {
    expect(toolOptionsBarCopy.cloneSourceNeeded).toBe('No source yet');
    expect(toolOptionsBarCopy.healSourceNeeded).toBe('No source yet');
    expect(toolOptionsBarCopy.cloneSourceReady).toBe('Source set');
    expect(toolOptionsBarCopy.healSourceReady).toBe('Source set');
    expect(toolOptionsBarCopy.healSampledLabel).toBe('Sampled');
    // The hint names the platform's own key (Option on a Mac), not a fixed "Alt".
    expect(toolOptionsBarCopy.healSourceHint('MacIntel')).toBe('Option+click to set source');
    expect(toolOptionsBarCopy.healSourceHint('Win32')).toBe('Alt+click to set source');
    // The Brush summary uses the word every other tool uses; History keeps "Recipe" for recorded steps.
    expect(toolOptionsBarCopy.moreGroupLabels['paint-guide']).toBe('Summary');
  });
});

describe('the clone and healing source have a control, not only a key', () => {
  it('shows the source state before painting and checks the active sample space', async () => {
    const user = userEvent.setup();
    renderReadyBar('clone');
    const editor = useEditorStore.getState();
    const document = editor.document!;
    const layer = activeLayerOf(document)!;
    const toggle = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    const status = screen.getByText(toolOptionsBarCopy.cloneSourceNeeded);
    expect(status.getAttribute('role')).toBe('status');
    // The widest state is always laid out, so setting a source never moves the controls after it.
    expect(status.dataset.reserve).toBe(toolOptionsBarCopy.cloneSourcePicking);
    expect(toggle.getAttribute('aria-describedby')).toBe(status.id);

    toggle.focus();
    await user.keyboard(' ');
    expect(screen.getByText(toolOptionsBarCopy.cloneSourcePicking).getAttribute('role')).toBe('status');
    act(() => {
      editor.setCloneSource({ documentId: document.id, point: { x: 12, y: 12 } });
      editor.updateToolOptions({ cloneSourceArmed: false });
    });
    expect(screen.getByText(toolOptionsBarCopy.cloneSourceReady).getAttribute('role')).toBe('status');

    act(() => editor.setDocument(updateLayer(document, layer.id, (current) => ({
      ...current, offset: { x: 24, y: 0 },
    }))));
    expect(screen.getByText(toolOptionsBarCopy.cloneSourceInvalid).getAttribute('role')).toBe('status');
    setOptions({ cloneSampleMerged: true });
    expect(screen.getByText(toolOptionsBarCopy.cloneSourceReady).getAttribute('role')).toBe('status');
    act(() => editor.setDocument(updateLayer(document, layer.id, (current) => ({ ...current, locked: true }))));
    expect(screen.getByText(toolOptionsBarCopy.cloneTargetNeeded).getAttribute('role')).toBe('status');
    const disabledToggle = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    expect(disabledToggle.hasAttribute('disabled')).toBe(true);
    expect(disabledToggle.getAttribute('aria-describedby')).toBe(status.id);

    act(() => editor.setDocument(createBlankDocument(128, 96, 'Another photo')));
    expect(screen.getByText(toolOptionsBarCopy.cloneSourceNeeded).getAttribute('role')).toBe('status');
    act(() => editor.setCloneSource(null));
  });

  it('renders an armable Set source toggle for both tools and keeps it at the touch floor', async () => {
    const user = userEvent.setup();
    renderReadyBar('clone');

    const toggle = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    // The control a finger has to hit: 40 px on a coarse pointer, the tallest
    // the 40 px options bar can hold. `h-7` alone is the 28 px defect.
    expect(toggle.className).toContain('[@media(pointer:coarse)]:h-10');

    await user.click(toggle);
    expect(useEditorStore.getState().toolOptions.cloneSourceArmed).toBe(true);
    expect(
      screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm }).getAttribute('aria-pressed'),
    ).toBe('true');

    // Spot Healing finds texture automatically and hides Set source; switching
    // to sampled Healing Brush reveals the same touch-sized toggle.
    setTool('heal');
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).toBeNull();
    setOptions({ healAutomatic: false });
    expect(screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).not.toBeNull();

    // And nowhere else: a brush press must never arm a clone source.
    setTool('brush');
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).toBeNull();
  });

  it('leads Healing with Spot Healing / Healing Brush and shows live source status only in sampled mode', async () => {
    const user = userEvent.setup();
    renderReadyBar('heal');
    const editor = useEditorStore.getState();
    const document = editor.document!;

    // Default Spot Healing hides Set source and source status.
    const modeGroup = screen.getByRole('radiogroup', { name: toolOptionsBarCopy.healModeLabel });
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).toBeNull();
    expect(screen.queryByText(toolOptionsBarCopy.healSourceNeeded)).toBeNull();

    // Switching to sampled Healing Brush reveals Set source after the mode toggle plus live status.
    await user.click(screen.getByRole('radio', { name: toolOptionsBarCopy.healSampledLabel }));
    const toggle = screen.getByRole('button', { name: toolOptionsBarCopy.cloneSourceArm });
    const status = screen.getByText(toolOptionsBarCopy.healSourceNeeded);
    expect(modeGroup.compareDocumentPosition(toggle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(status.getAttribute('role')).toBe('status');
    expect(toggle.getAttribute('aria-describedby')).toBe(status.id);

    // Arming Set source updates status, and setting a clone source updates it to Source set.
    await user.click(toggle);
    expect(screen.getByText(toolOptionsBarCopy.cloneSourcePicking).getAttribute('role')).toBe('status');
    act(() => {
      editor.setCloneSource({ documentId: document.id, point: { x: 12, y: 12 } });
      editor.updateToolOptions({ cloneSourceArmed: false });
    });
    expect(screen.getByText(toolOptionsBarCopy.healSourceReady).getAttribute('role')).toBe('status');

    // Switching back to Spot Healing hides Set source and status again.
    await user.click(screen.getByRole('radio', { name: toolOptionsBarCopy.healAutomaticLabel }));
    expect(screen.queryByRole('button', { name: toolOptionsBarCopy.cloneSourceArm })).toBeNull();
    expect(screen.queryByText(toolOptionsBarCopy.healSourceReady)).toBeNull();
    act(() => editor.setCloneSource(null));
  });

  it('states both routes in one sentence everywhere it asks for a source', () => {
    // Sentence case, no trailing period: single-sentence tooltips.
    for (const tooltip of [toolOptionsBarCopy.cloneSourceArmTooltip, toolOptionsBarCopy.healSourceArmTooltip]) {
      expect(tooltip.endsWith('.')).toBe(false);
      expect(tooltip.slice(1)).toBe(tooltip.slice(1).toLowerCase());
    }

    const asksForASource = [
      toolOptionsBarCopy.cloneSourceRefusal,
      toolOptionsBarCopy.healCheckedSourceRefusal,
      toolOptionsBarCopy.healBoundedSourceRefusal,
      toolOptionsBarCopy.healRecipeTooltip,
    ];

    for (const sentence of asksForASource) {
      // The keyboard route and the pointer route, named together. A sentence
      // that offers only Alt is a sentence a tablet cannot act on.
      expect(sentence).toContain('Alt-click the canvas');
      expect(sentence).toContain(toolOptionsBarCopy.cloneSourceArm);
      expect(sentence).toContain('Tool Options');
      // Curly quotes around the control's name, as every echoed name takes.
      expect(sentence).toContain('“');
      expect(sentence).not.toContain('"');
    }
  });
});

/*
 * `sr-only` is `position: absolute`, and a static ancestor is not a containing
 * block — so without `relative` on the host the full sentence is laid out at its
 * static position, escapes the `truncate`/`overflow-hidden` ancestor entirely,
 * and pushes the document's scroll width past the viewport. `StatusBar` carries
 * the same `relative` for the same reason. jsdom applies no stylesheet, so the
 * containing block is not observable here; the class literal is.
 */
describe('sr-only hosts are containing blocks', () => {
  const HOSTS: readonly (readonly [string, string])[] = [
    ['src/ui/layout/ToolOptionsBar.tsx', 'flex h-7 min-w-0 items-center gap-2 overflow-hidden rounded'],
    ['src/ui/layout/ToolOptionsBar.tsx', 'flex h-7 max-w-[248px] items-center overflow-hidden rounded'],
  ];

  it('positions every clipping host that wraps an sr-only sentence', () => {
    for (const [path, host] of HOSTS) {
      const source = readFileSync(path, 'utf8');
      const index = source.indexOf(host);

      expect(index, path + ' still declares ' + host).toBeGreaterThan(-1);
      expect(source.slice(Math.max(0, index - 40), index)).toContain('relative');
    }
  });
});


it('choosing Square by hand and running its command prepare the same frame without history', async () => {
  const user = userEvent.setup();
  const frames: ReturnType<typeof centeredCropRect>[] = [];
  const start = vi.fn(() => {
    const trigger = screen.getByRole('combobox', { name: toolOptionsBarCopy.cropAspectRatio, hidden: true });
    expect(trigger.closest('[aria-hidden="true"]')).toBeNull();
    const state = useEditorStore.getState();
    frames.push(centeredCropRect(state.toolOptions.cropAspectRatio, state.document!));
    return true;
  });
  canvasActionsMock.startCropPreview = start;
  try {
    renderReadyBar('crop');
    const before = useEditorStore.getState();
    screen.getByRole('combobox', { name: toolOptionsBarCopy.cropAspectRatio }).focus();
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(useEditorStore.getState().toolOptions.cropAspectRatio).toBe('1:1');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    act(() => { cropPresetCommands(start).find(command => command.id === 'tool-options:crop:square')!.run(); });
    expect(frames).toHaveLength(2);
    expect(frames[1]).toEqual(frames[0]);
    expect(useEditorStore.getState().history).toBe(before.history);
  } finally {
    canvasActionsMock.startCropPreview = undefined;
  }
});

it('leaves the size to the W and H fields in Free Transform', () => {
  renderReadyBar('transform');
  const region = screen.getByRole('region', { name: toolOptionsBarCopy.controlsLabel('Free Transform') });
  expect(within(region).getByRole('spinbutton', { name: 'Layer width' })).not.toBeNull();
  expect(within(region).queryByText(toolOptionsBarCopy.geometrySizeCaption)).toBeNull();
});

it('offers Custom in the crop Ratio list, which shows it and opens the two side fields', async () => {
  const user = userEvent.setup();
  const start = vi.fn(() => true);
  canvasActionsMock.startCropPreview = start;
  try {
    renderReadyBar('crop');
    const ratio = () => screen.getByRole('combobox', { name: toolOptionsBarCopy.cropAspectRatio });
    ratio().focus();
    await user.keyboard('{ArrowDown}');
    await user.keyboard('{End}{Enter}');
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(useCropSession.getState().custom).toBe(true);
    expect(ratio().textContent).toContain('Custom');
    expect(screen.getByRole('spinbutton', { name: 'Custom aspect width' })).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Custom' })).toBeNull();
  } finally {
    canvasActionsMock.startCropPreview = undefined;
    act(() => { useCropSession.setState({ custom: false }); });
  }
});

describe('options bar copy reads as plain words', () => {
  it('says what Alt does to each Liquify mode that has an opposite, in the platform\'s key name', () => {
    const tips = (platform: string) => Object.fromEntries(toolOptionsBarCopy.liquifyModes(platform).map((mode) => [mode.value, mode.tooltip]));
    expect(tips('MacIntel')).toEqual({
      push: 'Push pixels along the drag',
      grow: 'Swell pixels out from the brush center; hold Option to shrink',
      shrink: 'Pinch pixels in to the brush center; hold Option to grow',
      twirl: 'Turn pixels counterclockwise; hold Option to turn clockwise',
    });
    expect(tips('Win32').grow).toContain('hold Alt');
  });

  const SINGLE_PHRASE_TOOLTIPS = [
    toolOptionsBarCopy.blurSharpenRateTooltip,
    toolOptionsBarCopy.smudgeRateTooltip,
    toolOptionsBarCopy.liquifySizeTooltip,
    toolOptionsBarCopy.liquifyStrengthTooltip,
    toolOptionsBarCopy.shapeCornerRadiusTooltip,
    toolOptionsBarCopy.vectorStrokeWidthTooltip,
  ];

  it('says what Blur/Sharpen and Smudge Rate do, without engine names', () => {
    expect(toolOptionsBarCopy.blurSharpenRateTooltip).toBe('How much each stroke blurs or sharpens');
    expect(toolOptionsBarCopy.smudgeRateTooltip).toBe('How far each stroke drags color');
    for (const tooltip of SINGLE_PHRASE_TOOLTIPS) {
      expect(tooltip).not.toMatch(/GIMP|Convolve|matrix|buffer|pickup|clamped|document pixels/i);
    }
  });

  it('names the Blur/Sharpen and Sponge modes in plain words, in the copy and the bar', () => {
    const modeTooltips = [...toolOptionsBarCopy.blurSharpenModes, ...toolOptionsBarCopy.spongeModes].map((mode) => mode.tooltip);
    expect(modeTooltips).toEqual(['Soften detail', 'Bring out detail', 'Add color', 'Remove color']);
    const source = readFileSync('src/ui/layout/ToolOptionsBar.tsx', 'utf8');
    for (const text of [...modeTooltips, source]) {
      expect(text).not.toMatch(/GIMP Convolve|Convolve (blur|sharpen) matrix|HSL saturation/);
    }
  });

  it('spells out every Select by and Fill by criterion and keeps the stored keys', () => {
    expect(toolOptionsBarCopy.selectCriteria.map((criterion) => criterion.value))
      .toEqual(['composite', 'red', 'green', 'blue', 'alpha', 'hue', 'saturation', 'value']);
    expect(toolOptionsBarCopy.selectCriteria.map((criterion) => criterion.label))
      .toEqual(['Composite', 'Red', 'Green', 'Blue', 'Transparency', 'Hue', 'Saturation', 'Brightness']);
    for (const criterion of toolOptionsBarCopy.selectCriteria) expect(criterion.label.length).toBeGreaterThan(1);
    const source = readFileSync('src/ui/layout/ToolOptionsBar.tsx', 'utf8');
    expect(source).not.toMatch(/label: '[A-Z]'/);
  });

  it('names the gradient colors, the tip edge and the picker guide without abbreviations', () => {
    expect(toolOptionsBarCopy.gradientColorModes.map((mode) => [mode.value, mode.label])).toEqual([
      ['fg-bg', 'Foreground to background'],
      ['fg-transparent', 'Foreground to transparent'],
      ['custom', 'Custom colors'],
    ]);
    expect(toolOptionsBarCopy.tipEdgePill).toEqual({ label: 'Edge comes from the tip', tooltip: 'Image tips have their own edge; Hardness applies to the round tip only' });
    expect(toolOptionsBarCopy.pickerGuide.startsWith('Color Picker:')).toBe(true);
    const source = readFileSync('src/ui/layout/ToolOptionsBar.tsx', 'utf8');
    expect(source).not.toMatch(/FG to|Custom ramp|Tip-defined|procedural round tip|picker recipe:/);
  });

  it('ends no single-phrase tooltip with a period, in the copy or inline in the bar', () => {
    for (const tooltip of SINGLE_PHRASE_TOOLTIPS) expect(tooltip.endsWith('.')).toBe(false);
    const source = readFileSync('src/ui/layout/ToolOptionsBar.tsx', 'utf8');
    expect(source.match(/tooltip="[^"]*\."/g) ?? []).toEqual([]);
  });

  it('names the modifier key the keyboard shows: Option on a Mac, Alt elsewhere', () => {
    expect(toolOptionsBarCopy.altModifier('MacIntel')).toBe('Option');
    expect(toolOptionsBarCopy.altModifier('Win32')).toBe('Alt');
    expect(toolOptionsBarCopy.directSelectGuide('MacIntel')).toContain('Option-drag breaks a tangent');
    expect(toolOptionsBarCopy.directSelectGuide('MacIntel')).not.toContain('Alt');
    expect(toolOptionsBarCopy.directSelectGuide('Linux x86_64')).toContain('Alt-drag breaks a tangent');
  });

  it('calls automatic healing Spot Healing everywhere it names it', () => {
    expect(toolOptionsBarCopy.healAutomaticLabel).toBe('Spot Healing');
    expect(toolOptionsBarCopy.healRecipeTooltip).toContain('Spot Healing finds');
    expect(toolOptionsBarCopy.healRecipeTooltip).not.toMatch(/Spot Heal\b/);
  });

  it('heads the brush-tip popover in sentence case', () => {
    expect(toolOptionsBarCopy.brushTipsHeading).toBe('Brush tips');
  });
});
