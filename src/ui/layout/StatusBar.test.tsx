// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | { renderPrecision: 'float16' | 'uint8' | null; readProjectSaveDestination: () => null },
}));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children, content }: { children: ReactNode; content?: ReactNode }) => (
    isValidElement(children) && typeof content === 'string'
      ? cloneElement(children as ReactElement<Record<string, unknown>>, { 'data-tooltip': content })
      : <>{children}</>
  ),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => canvasActionsMock.current,
  useCanvasActionsView: () => canvasActionsMock.current,
}));
vi.mock('@/ui/layout/AutosaveProtectionIndicator', () => ({
  AutosaveProtectionIndicator: () => null,
}));

import { documentMemoryStatusMeta } from '@/lib/document/documentStats';
import {
  DIRECT_SELECT_LAYER_REQUIRED_HINT,
  QUICK_MASK_PAINT_HINT,
  QUICK_MASK_REFUSAL_HINT,
  askAreaHintText,
  toolHintText,
} from '@/lib/shell/toolHints';
import { SHORTCUTS, shortcutDisplayLabel, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { statusBarLayerMeta } from '@/lib/shell/statusBar';
import { createBlankDocument, updateLayer } from '@/model/Document';
import { createTextContent, type Layer } from '@/model/Layer';
import { toolPressBlockCopy } from '@/ui/canvas/hooks/toolPressBlockCopy';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { publishCanvasPointer } from '@/state/canvasPointerStore';
import { createHistoryState } from '@/state/history';
import { StatusBar } from './StatusBar';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { resetAskAreaState, setAskAreaFinding, setAskAreaToolMode, setAskMarkedArea } from '@/ui/automation/agentRun/creative/partner/area/askAreaState';
import { endAskAreaSelectorDownload, noteAskAreaSelectorProgress } from '@/ui/automation/agentRun/creative/partner/area/askAreaSelectorDownload';
import { PROJECT_SAVE_DETAILS_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';

beforeEach(() => {
  canvasActionsMock.current = null;
  publishCanvasPointer(null);
  useEditorStore.setState({
    activeTool: 'move',
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    document: null,
    dirty: false,
    experienceMode: 'pro',
    history: createHistoryState(),
    lastPickedColor: null,
    quickMaskActive: false,
    savedProjectDestination: null,
    savedProjectName: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
});

afterEach(() => {
  cleanup();
  canvasActionsMock.current = null;
  useEditorStore.setState({
    activeTool: 'move',
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    document: null,
    dirty: false,
    experienceMode: 'pro',
    history: createHistoryState(),
    lastPickedColor: null,
    quickMaskActive: false,
    savedProjectDestination: null,
    savedProjectName: null,
    viewport: { panX: 0, panY: 0, zoom: 1 },
  });
  vi.clearAllMocks();
});

/**
 * A status field's sentence is read from its sr-only node, not from an
 * aria-label: a bare span maps to role=generic, where ARIA prohibits naming,
 * so a label there is discarded by the browser even though jsdom reports it.
 * Asserting through the node is what makes these pins test what they claim.
 */
function expectStatusField(sentence: string | RegExp, visible?: string): HTMLElement {
  if (typeof sentence === 'string' && sentence.startsWith('Document save state:')) {
    const control = screen.getByRole('button', { name: sentence + ' ' + PROJECT_SAVE_DETAILS_COPY.entry });
    if (visible !== undefined) expect(control.textContent).toBe(visible);
    return control;
  }
  const spoken = screen.getByText(sentence);

  expect(spoken.className).toContain('sr-only');

  if (visible !== undefined) {
    expect(spoken.previousElementSibling?.textContent).toBe(visible);
  }

  return spoken;
}

/**
 * UX11 B1: the view bar holds the zoom, the document tab the name, and the
 * tool rail the tool, so the status bar states none of them -- not visibly and
 * not as an sr-only sentence. The save-state control is what reports unsaved
 * work, so the name's old `*` marker is not needed here either.
 */
function expectNoRepeatedChromeFacts(footer: HTMLElement, documentName: string) {
  expect(footer.textContent).not.toContain(documentName);
  expect(footer.textContent).not.toContain('Viewport zoom');
  expect(footer.textContent).not.toContain('Tool:');
  expect(footer.textContent).not.toContain('Active tool:');
}

/** The smallest shape sidecar a raster-family layer can carry. */
const SQUARE = {
  shapes: [{
    id: 'shape-1',
    path: {
      subpaths: [{
        closed: true,
        anchors: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 8 }, { x: 0, y: 8 }],
      }],
    },
    fill: { color: '#ff0000', alpha: 1, enabled: true },
    stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
  }],
};

describe('StatusBar', () => {
  it('shows the empty-workspace guidance without document-only readouts or the tool', () => {
    useEditorStore.setState({ activeTool: 'brush', experienceMode: 'essentials' });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(footer.getAttribute('data-document-state')).toBe('empty');
    expect(footer.getAttribute('data-experience-mode')).toBe('essentials');
    expect(footer.textContent).toContain('No document');
    const openKey = shortcutGlyphLabel(SHORTCUTS.open);
    const pasteKey = shortcutGlyphLabel(shortcutDisplayLabel('Cmd+V'));
    const newKey = shortcutGlyphLabel(SHORTCUTS.newDocument);
    expect(footer.textContent).toContain(SHORTCUTS.open);
    expect(footer.textContent).toContain(SHORTCUTS.newDocument);
    expect(footer.textContent).toContain(`Open (${openKey}), paste (${pasteKey}), or create (${newKey}) a document to start editing.`);
    // UX11 B1: the tool rail names the tool; the bar does not repeat it.
    expect(footer.textContent).not.toContain('Tool:');
    expect(footer.textContent).not.toContain('Brush');
    expect(footer.textContent).not.toContain('Mem:');
  });

  it('composes the Essentials save, hint, and selection readouts and follows store updates', () => {
    const selection = rasterizeRectangle(
      { x: 2, y: 1, w: 10, h: 5 },
      { antialias: false, height: 10, width: 20 },
    );
    const document = { ...createBlankDocument(20, 10, 'Poster', 144), selection };
    useEditorStore.setState({
      activeTool: 'move',
      canvasSize: { dpr: 1, height: 240, width: 400 },
      document,
      dirty: true,
      experienceMode: 'essentials',
      savedProjectDestination: 'on-disk',
      savedProjectName: 'poster.gimpshop',
      viewport: { panX: 5, panY: 6, zoom: 0.5 },
    });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(footer.getAttribute('data-document-state')).toBe('ready');
    expect(footer.getAttribute('data-experience-mode')).toBe('essentials');
    expectNoRepeatedChromeFacts(footer, 'Poster');
    expect(footer.textContent).not.toContain('50%');
    const saveField = expectStatusField('Document save state: Unsaved changes. Saved to poster.gimpshop on disk', 'Unsaved changes');
    // Unsaved changes read in full-strength text behind the tab's accent dot, so saving is the visible next step.
    expect(saveField.className).toContain('text-primary');
    expect(saveField.className).not.toContain('text-muted');
    expect(saveField.querySelector('span.bg-accent')?.className).toBe('mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-accent align-middle');
    expectStatusField('Tool hint: Drag, or nudge with arrows (Shift: 10 px).');
    const sizeField = expectStatusField('Image size: 20 × 10 px', '20 × 10 px');
    const sizeCell = sizeField.parentElement!.parentElement!;
    expect(sizeCell.className).toContain('min-[1024px]:inline');
    // The photo's facts end the row, the size last; the middot stands only between the two of them.
    expect(sizeCell).toBe(footer.lastElementChild);
    expect(sizeCell.className).toContain("min-[1120px]:before:content-['·']");
    act(() => useEditorStore.setState({ document: { ...document, selection: null } }));
    expect(footer.lastElementChild!.className).not.toContain('before:content');
    act(() => useEditorStore.setState({ document }));
    expectStatusField('Selection bounds: 10 × 5 px, bounding box covers 25% of the canvas at x 2, y 1');

    act(() => {
      useEditorStore.setState({
        dirty: false,
        viewport: { panX: 5, panY: 6, zoom: 1.25 },
      });
    });

    expectNoRepeatedChromeFacts(footer, 'Poster');
    expectStatusField('Document save state: Saved to disk. Saved to poster.gimpshop on disk', 'Saved to disk');
  });

  it('prints a non-integer dpi as a whole number', () => {
    useEditorStore.setState({ document: createBlankDocument(20, 10, 'Odd dpi', 72.009), experienceMode: 'pro' });
    render(<StatusBar />);
    expectStatusField('Print resolution: 72 dpi', '72 dpi');
  });

  it('renders Pro dimensions, precision, comparison, memory, layer, picker, cursor, and selection state live', async () => {
    const selection = rasterizeRectangle(
      { x: 1, y: 2, w: 4, h: 2 },
      { antialias: false, height: 10, width: 20 },
    );
    const document = { ...createBlankDocument(20, 10, 'Color study', 300), selection };
    const history = { ...createHistoryState(), estimatedMemoryBytes: 2048 };
    canvasActionsMock.current = { renderPrecision: 'uint8', readProjectSaveDestination: () => null };
    useEditorStore.setState({
      activeTool: 'picker',
      canvasSize: { dpr: 2, height: 300, width: 500 },
      compareEffectsEnabled: true,
      compareEffectsSplit: 0.25,
      document,
      experienceMode: 'pro',
      history,
      lastPickedColor: {
        hex: '#12abef',
        sampleSize: 3,
        source: 'merged',
        target: 'foreground',
        x: 4,
        y: 5,
      },
      viewport: { panX: 12, panY: 14, zoom: 0.75 },
    });
    publishCanvasPointer({ x: 7, y: 8 });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expectNoRepeatedChromeFacts(footer, 'Color study');
    expect(footer.textContent).toContain('20 × 10 px');
    expect(footer.textContent).toContain('300 dpi');
    expect(footer.textContent).toContain('x 7, y 8');
    const cursorCell = screen.getByText('x 7, y 8');
    expect(cursorCell.className).toContain('min-[1440px]:inline');
    expect(cursorCell.className).toContain("before:content-['·']");
    // A floor, visible while the pointer is on the photo, and the footer's last field so its width
    // changes never push the selection field beside it.
    expect(cursorCell.className).toContain('min-w-[112px]');
    expect(cursorCell.className).not.toContain('invisible');
    expect(footer.lastElementChild).toBe(cursorCell);
    expectStatusField(/Color pipeline: .*8-bit GPU fallback/, 'RGB/Linear U8');
    expectStatusField('Without effects and with effects comparison, split at 25%', 'Without effects 25% · With effects');
    expectStatusField(/^Active layer: Background · Raster layer/);
    const targetField = expectStatusField('Editing pixels for Background', 'Pixels');
    expect(targetField.parentElement!.parentElement!.className).toContain('min-[1440px]:inline');
    expectStatusField('Layer geometry for Background: x 0, y 0 · 20 × 10 px');
    const pickerField = expectStatusField('Last picked color #12ABEF into the foreground swatch from the visible merged composite using a 3 by 3 average at x 4, y 5');
    expect(pickerField.parentElement!.parentElement!.className).toContain('min-[1440px]:flex');
    const selectionField = expectStatusField('Selection bounds: 4 × 2 px, bounding box covers 4% of the canvas at x 1, y 2');
    expect(selectionField.parentElement!.parentElement!.className).toContain('min-[1440px]:flex');
    expect(selectionField.parentElement!.parentElement!.className).toContain('max-w-[180px]');

    const initialMemoryLabel = documentMemoryStatusMeta(document, history).ariaLabel;
    expectStatusField(initialMemoryLabel);
    const nextHistory = { ...history, estimatedMemoryBytes: 4096 };

    act(() => {
      useEditorStore.setState({
        history: nextHistory,
        viewport: { panX: 12, panY: 14, zoom: 2 },
      });
    });
    await act(async () => {
      publishCanvasPointer(null);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    });

    expect(screen.queryByText(initialMemoryLabel)).toBeNull();
    expectStatusField(documentMemoryStatusMeta(document, nextHistory).ariaLabel);
    expect(screen.queryByText(/^Viewport zoom/)).toBeNull();
    expect(footer.textContent).toContain('x -, y -');
    const idleCursor = screen.getByText('x -, y -');
    expect(idleCursor.className).toContain('invisible');
    expect(idleCursor.className).toContain('min-w-[112px]');
    expect(footer.lastElementChild).toBe(idleCursor);
  });

  it('omits the Pro selection cell when idle so 1440 px status bar stays clean', () => {
    const document = createBlankDocument(20, 10, 'Idle selection', 300);
    useEditorStore.setState({ document, experienceMode: 'pro' });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(footer.textContent).not.toContain('No selection');
  });

  it('gives the Pro image size and print resolution readouts tooltips as plain text', () => {
    const document = createBlankDocument(1200, 800, 'Print study', 300);
    useEditorStore.setState({ document, experienceMode: 'pro' });
    render(<StatusBar />);

    const sizeSpoken = expectStatusField('Image size: 1200 × 800 px', '1200 × 800 px');
    const sizeHost = sizeSpoken.parentElement!;
    expect(sizeHost.getAttribute('data-tooltip')).toBe(
      `Image size — change with Image → Image Size (${shortcutGlyphLabel(SHORTCUTS.imageSize)})`,
    );
    expect(sizeHost.hasAttribute('title')).toBe(false);
    expect(sizeHost.closest('button')).toBeNull();

    const dpiSpoken = expectStatusField('Print resolution: 300 dpi', '300 dpi');
    const dpiHost = dpiSpoken.parentElement!;
    expect(dpiHost.getAttribute('data-tooltip')).toContain('Print resolution');
    // Image → Image Size edits pixel dimensions only, not DPI, so the tooltip must not send users there.
    expect(dpiHost.getAttribute('data-tooltip')).not.toContain('Image Size');
    expect(dpiHost.hasAttribute('title')).toBe(false);
    expect(dpiHost.closest('button')).toBeNull();
  });

  it('marks the ambiguous Pro facts with a hidden icon and leaves the spoken sentence alone', () => {
    const document = createBlankDocument(20, 10, 'Icons', 300);
    useEditorStore.setState({ document, experienceMode: 'pro' });
    const pro = render(<StatusBar />);

    const iconBeside = (sentence: string | RegExp, iconClass: string) => {
      const spoken = expectStatusField(sentence);
      const icon = spoken.parentElement!.querySelector('svg');
      expect(icon).not.toBeNull();
      expect(icon!.getAttribute('class')).toContain(iconClass);
      expect(icon!.getAttribute('aria-hidden')).toBe('true');
      expect(icon!.getAttribute('width')).toBe('14');
    };
    iconBeside(/^Approximate document memory: /, 'lucide-memory-stick');
    iconBeside(/^Document structure: /, 'lucide-layers');
    iconBeside('Layer geometry for Background: x 0, y 0 · 20 × 10 px', 'lucide-move');
    iconBeside('Editing pixels for Background', 'lucide-brush');
    // The layer name, the hint and the selection are not ambiguous: no icon.
    expect(expectStatusField(/^Active layer: /).parentElement!.querySelector('svg')).toBeNull();
    pro.unmount();

    useEditorStore.setState({ quickMaskActive: true });
    render(<StatusBar />);
    iconBeside('Editing the selection mask in Quick Mask', 'lucide-square-dashed');
    expect(screen.getByRole('contentinfo', { name: 'Editor status' }).querySelector('svg.lucide-brush')).toBeNull();
  });

  it('prints no label: no Hint caption and no Label: keys, only middot-led facts', () => {
    const document = createBlankDocument(20, 10, 'Keys', 300);
    useEditorStore.setState({ document, experienceMode: 'pro' });
    const pro = render(<StatusBar />);

    const proFooter = screen.getByRole('contentinfo', { name: 'Editor status' });
    for (const key of ['Hint', 'State:', 'Mem:', 'Layer:', 'Target:', 'Geom:', 'Selection:']) {
      expect(proFooter.textContent).not.toContain(key);
    }
    // Each fact after the save state leads with a middot that hides with it.
    expect(proFooter.innerHTML).toContain("before:content-['·']");
    pro.unmount();

    useEditorStore.setState({ experienceMode: 'essentials' });
    render(<StatusBar />);

    const essentialsFooter = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(essentialsFooter.textContent).not.toContain('Hint');
    expect(essentialsFooter.textContent).not.toContain('Selection:');
  });

  /*
    G2: the Pro Hint field's 380 px floor made the DOCUMENT scroll sideways at
    1024 px with a long hint active — measured 2026-09-16 at 1024x768 coarse
    with the transform tool: the row's min-content came to 1041 px against a
    1024 px viewport, and the census counted `hOverflow` on both Ask surfaces.
    jsdom lays nothing out, so the guard is on the class string: a floor the
    row cannot honour must not exist below the width where it fits.
  */
  it('floors the Pro Hint field only from the width the whole row fits at', () => {
    const document = createBlankDocument(20, 10, 'Hint floor', 300);
    useEditorStore.setState({ activeTool: 'transform', document, experienceMode: 'pro' });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    const hint = footer.querySelector<HTMLElement>('[class*="min-[1280px]:min-w-[380px]"]')!;
    expect(hint).not.toBeNull();

    // Below 1280 the sentence truncates like every other field...
    expect(hint.className).toContain('min-w-0');
    // ...and from 1280 up the floor that keeps a typical hint whole returns.
    expect(hint.className).toContain('min-[1280px]:min-w-[380px]');
    // An ungated 380 px floor is the defect itself; it must not come back.
    expect(hint.className).not.toMatch(/(?:^| )min-w-\[380px\]/u);
    // The field ends where its sentence ends: a grow share stretched the box and left the next
    // fact's middot stranded mid-bar, far from the hint it separates.
    expect(hint.className).toContain('flex-[0_1_auto]');
    expect(hint.className).not.toContain('flex-[3_1_0%]');
    expect(hint.className).toContain('max-w-[640px]');
  });

  it('lands every readout sentence on a host that is allowed to carry it', () => {
    const selection = rasterizeRectangle(
      { x: 1, y: 2, w: 4, h: 2 },
      { antialias: false, height: 10, width: 20 },
    );
    const document = { ...createBlankDocument(20, 10, 'Named readouts', 300), selection };
    useEditorStore.setState({ activeTool: 'picker', document, experienceMode: 'pro' });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });

    // ARIA 1.2 maps a roleless span to role=generic, where naming is
    // PROHIBITED: the browser discards the label and exposes the element
    // unnamed. jsdom does not implement that, so the guard has to be
    // structural -- a getByLabelText would pass on exactly the markup that
    // fails in a browser.
    expect(footer.querySelectorAll('span[aria-label]:not([role])')).toHaveLength(0);
    expect(footer.querySelectorAll('[aria-label]:not([role]):not(button)')).toHaveLength(0);

    // And the sentences are actually present, as content.
    const spoken = Array.from(footer.querySelectorAll('.sr-only'), (node) => node.textContent);
    expect(spoken).not.toContain('Active tool: Color Picker, shortcut I');
    expect(spoken).toContain('Selection bounds: 4 × 2 px, bounding box covers 4% of the canvas at x 1, y 2');
    expect(spoken.length).toBeGreaterThan(5);
  });

  it('shows Quick Mask as the live paint target ahead of the active layer target', () => {
    const document = createBlankDocument(20, 10, 'Mask study', 300);
    const layer = document.layers[0];
    if (!layer) throw new Error('Expected the blank document to have a background layer.');
    layer.hasMask = true;
    useEditorStore.setState({
      activeEditTarget: { kind: 'mask', layerId: layer.id },
      document,
      experienceMode: 'pro',
      quickMaskActive: true,
    });
    render(<StatusBar />);

    expectStatusField('Editing the selection mask in Quick Mask', 'Quick Mask');
    expect(screen.queryByText('Editing layer mask for Background')).toBeNull();
    expect(screen.queryByText('Editing pixels for Background')).toBeNull();
  });

  // The `Target: Quick Mask` field above is gated at 1440 px, and quick mask
  // replaces the marching ants with a tint. Below that width the Hint — visible
  // from 1024 px — is the only sentence about the current tool, so it says the
  // stroke paints the selection mask instead of pixels.
  it('says the brush writes the selection mask while quick mask is on', () => {
    const document = createBlankDocument(20, 10, 'Mask study', 300);
    useEditorStore.setState({ activeTool: 'brush', document, experienceMode: 'pro', quickMaskActive: true });
    render(<StatusBar />);

    expectStatusField('Tool hint: ' + QUICK_MASK_PAINT_HINT);
    expect(screen.queryByText(/Drag to paint pixels/)).toBeNull();
  });

  it('tells a paused tool why it is paused and how to leave', () => {
    const document = createBlankDocument(20, 10, 'Mask study', 300);
    useEditorStore.setState({ activeTool: 'clone', document, experienceMode: 'pro', quickMaskActive: true });
    render(<StatusBar />);

    expectStatusField('Tool hint: ' + QUICK_MASK_REFUSAL_HINT);
  });

  it('restores the ordinary hint when quick mask is off', () => {
    const document = createBlankDocument(20, 10, 'Mask study', 300);
    useEditorStore.setState({ activeTool: 'brush', document, experienceMode: 'pro', quickMaskActive: false });
    render(<StatusBar />);

    expectStatusField('Tool hint: ' + toolHintText('brush', { activeLayer: { type: document.layers[0]!.type, locked: document.layers[0]!.locked, vector: Boolean(document.layers[0]!.vector) }, editingMask: false, hasDocument: true, hasSelection: false }));
  });

  describe('while Ask marks the photo', () => {
    const MOVE_HINT = 'Tool hint: Drag, or nudge with arrows (Shift: 10 px).';

    afterEach(() => {
      act(() => {
        setAskAreaFinding(false);
        setAskAreaToolMode('idle');
        resetAskAreaState();
      });
      useAgentWorkspaceStore.setState({ open: false, retained: false });
    });

    it.each(['pro', 'essentials'] as const)('in %s, Point and Brush leave the Hint field empty (the options bar owns that sentence) and idle gives the tool hint back', async (experienceMode) => {
      const document = createBlankDocument(20, 10, 'Ask marking', 300);
      useEditorStore.setState({ activeTool: 'move', document, experienceMode });
      useAgentWorkspaceStore.setState({ open: true });
      const { container } = render(<StatusBar />);
      expectStatusField(MOVE_HINT);

      for (const mode of ['point', 'brush'] as const) {
        act(() => setAskAreaToolMode(mode));
        await waitFor(() => expect(screen.queryByText(/^Tool hint:/)).toBeNull());
        // The Ask sentence is not repeated here in any of its states, and no accent dot stands in for it.
        expect(container.textContent).not.toContain(askAreaHintText(mode));
        expect(container.textContent).not.toMatch(/for Ask|Esc to finish|Esc cancels/);
        expect(container.querySelector('[data-ask-area-hint-dot]')).toBeNull();
      }

      act(() => setAskAreaToolMode('idle'));
      expectStatusField(MOVE_HINT);
    });

    it('does not repeat the finding, download or refine sentences either', async () => {
      const document = createBlankDocument(20, 10, 'Ask marking', 300);
      useEditorStore.setState({ activeTool: 'move', document, experienceMode: 'pro' });
      useAgentWorkspaceStore.setState({ open: true });
      const { container } = render(<StatusBar />);
      expect(screen.getByText(/^Tool hint:/)).toBeTruthy();
      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(screen.queryByText(/^Tool hint:/)).toBeNull());

      act(() => setAskAreaFinding(true));
      expect(container.textContent).not.toContain(askAreaHintText('point', { finder: 'finding' }));
      act(() => setAskAreaFinding(false));

      act(() => setAskAreaToolMode('brush'));
      const token = {};
      act(() => noteAskAreaSelectorProgress(token, { loaded: 10, total: 100 }, () => undefined));
      expect(container.textContent).not.toContain(askAreaHintText('brush', { finder: 'downloading' }));
      act(() => endAskAreaSelectorDownload(token));

      act(() => setAskMarkedArea({ documentId: document.id, revision: document.revision, width: 20, height: 10 }, new Float32Array(200).fill(1)));
      expect(container.textContent).not.toContain(askAreaHintText('brush', { hasMark: true }));
      expect(screen.queryByText(/^Tool hint:/)).toBeNull();
    });

    it('gives the tool hint back once Ask is closed, and keeps the field in place while armed', async () => {
      const document = createBlankDocument(20, 10, 'Ask marking', 300);
      useEditorStore.setState({ activeTool: 'brush', document, experienceMode: 'pro' });
      useAgentWorkspaceStore.setState({ open: true });
      render(<StatusBar />);
      const fieldsBefore = screen.getByRole('contentinfo').children.length;
      expect(screen.getByText(/^Tool hint:/)).toBeTruthy();

      act(() => setAskAreaToolMode('point'));
      await waitFor(() => expect(screen.queryByText(/^Tool hint:/)).toBeNull());
      expect(screen.getByRole('contentinfo').children.length).toBe(fieldsBefore);
      // An empty hint field leads with no middot: it would separate nothing.
      expect(screen.getByRole('contentinfo').querySelector('[class*="min-[1280px]:min-w-[380px]"]')!.className).not.toContain('before:content');

      // Closing Ask unmounts its shell, which never resets the leftover mode; the bar must not keep claiming it.
      act(() => useAgentWorkspaceStore.setState({ open: false, retained: false }));
      await waitFor(() => expect(screen.getByText(/^Tool hint:/)).toBeTruthy());
    });
  });

  // The hint used to promise "Drag to paint pixels" over a layer the press
  // refuses. It now says the same reason the canvas cursor shows.
  it.each([
    ['a hidden layer', 'brush', (layer: Layer) => ({ ...layer, visible: false }), null, toolPressBlockCopy.hidden],
    ['a text layer', 'brush', (layer: Layer) => ({ ...layer, text: createTextContent(20, 10) }), null, toolPressBlockCopy.text],
    ['a layer mask', 'smudge', (layer: Layer) => ({ ...layer, hasMask: true }), 'mask', toolPressBlockCopy.mask],
    ['a layer mask', 'heal', (layer: Layer) => ({ ...layer, hasMask: true }), 'mask', toolPressBlockCopy.mask],
  ] as const)('over %s the %s hint says why the press is refused', (_name, activeTool, change, target, reason) => {
    const base = createBlankDocument(20, 10, 'Refusal', 300);
    const document = updateLayer(base, base.activeLayerId!, change);
    useEditorStore.setState({
      activeTool, document, experienceMode: 'pro', quickMaskActive: false,
      activeEditTarget: target ? { kind: target, layerId: base.activeLayerId! } : null,
    });
    render(<StatusBar />);

    expectStatusField('Tool hint: ' + reason + '.');
    expect(screen.queryByText(/Drag/)).toBeNull();
  });

  // A shape or path layer is `type: 'raster'` with a sidecar, so the hint's
  // `ToolHintLayer.type` cannot tell Direct Selection's precondition from its
  // gesture. The status bar has to read the sidecar and pass it through, or the
  // Hint states the precondition on the very layer the gesture works on.
  it('switches the Direct Selection hint on the sidecar the active layer carries', () => {
    const raster = createBlankDocument(20, 10, 'Anchors', 300);
    useEditorStore.setState({ activeTool: 'directSelect', document: raster, experienceMode: 'pro' });
    const rasterBar = render(<StatusBar />);

    expectStatusField('Tool hint: ' + DIRECT_SELECT_LAYER_REQUIRED_HINT);
    rasterBar.unmount();

    const vector = createBlankDocument(20, 10, 'Anchors', 300);
    const layer = vector.layers[0];
    if (!layer) throw new Error('Expected the blank document to have a background layer.');
    layer.vector = SQUARE;
    act(() => { useEditorStore.setState({ document: vector }); });
    render(<StatusBar />);

    expect(screen.queryByText('Tool hint: ' + DIRECT_SELECT_LAYER_REQUIRED_HINT)).toBeNull();
    expectStatusField(/^Tool hint: Drag anchors or handles/);
  });
});


describe('active layer status width', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([184, 258, 320])('keeps full detail accessible and compacts only below its measured %i px width', (width) => {
    const document = createBlankDocument(20, 10, 'Status width');
    const layer = document.layers[0]!;
    layer.name = 'A long layer name';
    useEditorStore.setState({ document, activeLayerId: layer.id });
    const meta = statusBarLayerMeta(layer);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(258);
    render(<StatusBar />);
    const spoken = expectStatusField(meta.ariaLabel, width < 258 ? layer.name : meta.label);
    // The Tooltip already carries the sentence; a native title would show a second one.
    expect(spoken.parentElement?.hasAttribute('title')).toBe(false);
    expect(spoken.parentElement?.getAttribute('aria-describedby')).toBe(spoken.id);
    expect(spoken.textContent).toBe(meta.ariaLabel);
  });

  it('restores full detail when room returns without changing the document or history', () => {
    const document = createBlankDocument(20, 10, 'Status resize');
    const layer = document.layers[0]!;
    useEditorStore.setState({ document, activeLayerId: layer.id });
    const before = useEditorStore.getState();
    const meta = statusBarLayerMeta(layer);
    let width = 184;
    let resize: (() => void) | undefined;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(258);
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const view = render(<StatusBar />);
    expectStatusField(meta.ariaLabel, layer.name);
    width = 300;
    act(() => resize?.());
    expectStatusField(meta.ariaLabel, meta.label);
    width = 184;
    act(() => resize?.());
    expectStatusField(meta.ariaLabel, layer.name);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    view.unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
