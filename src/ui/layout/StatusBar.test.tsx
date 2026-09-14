// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | { renderPrecision: 'float16' | 'uint8' | null },
}));

vi.mock('@/ui/primitives', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => canvasActionsMock.current,
}));
vi.mock('@/ui/layout/AutosaveProtectionIndicator', () => ({
  AutosaveProtectionIndicator: () => null,
}));

import { documentMemoryStatusMeta } from '@/lib/document/documentStats';
import { createBlankDocument } from '@/model/Document';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import { StatusBar } from './StatusBar';

beforeEach(() => {
  canvasActionsMock.current = null;
  useEditorStore.setState({
    activeTool: 'move',
    compareEffectsEnabled: false,
    compareEffectsPeek: false,
    compareEffectsSplit: 0.5,
    cursor: null,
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
    cursor: null,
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

describe('StatusBar', () => {
  it('shows the empty-workspace guidance and current tool without document-only readouts', () => {
    useEditorStore.setState({ activeTool: 'brush', experienceMode: 'essentials' });
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(footer.getAttribute('data-document-state')).toBe('empty');
    expect(footer.getAttribute('data-experience-mode')).toBe('essentials');
    expect(footer.textContent).toContain('No document');
    expect(footer.textContent).toContain('Open, paste, or create a document to start editing.');
    expect(screen.getByLabelText('Active tool: Brush, shortcut B').textContent).toBe('Brush (B)');
    expect(footer.textContent).not.toContain('Mem:');
  });

  it('composes the Essentials zoom, save, tool, hint, and selection readouts and follows store updates', () => {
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
    expect(footer.textContent).toContain('Poster*');
    expect(screen.getByLabelText(/^Viewport zoom 50%/)).not.toBeNull();
    expect(screen.getByLabelText('Document save state: Unsaved changes. Saved to poster.gimpshop on disk').textContent).toBe('Unsaved changes');
    expect(screen.getByLabelText('Active tool: Move, shortcut V').textContent).toBe('Move (V)');
    expect(screen.getByLabelText('Tool hint: Drag the layer, or use Arrows to nudge and Shift+Arrows for 10 px.')).not.toBeNull();
    expect(screen.getByLabelText('Selection bounds: 10 x 5 px, footprint 25% of canvas at x 2, y 1')).not.toBeNull();

    act(() => {
      useEditorStore.setState({
        dirty: false,
        viewport: { panX: 5, panY: 6, zoom: 1.25 },
      });
    });

    expect(footer.textContent).not.toContain('Poster*');
    expect(screen.getByLabelText(/^Viewport zoom 125%/)).not.toBeNull();
    expect(screen.getByLabelText('Document save state: Saved to disk. Saved to poster.gimpshop on disk').textContent).toBe('Saved to disk');
  });

  it('renders Pro dimensions, precision, comparison, memory, layer, picker, cursor, and selection state live', () => {
    const selection = rasterizeRectangle(
      { x: 1, y: 2, w: 4, h: 2 },
      { antialias: false, height: 10, width: 20 },
    );
    const document = { ...createBlankDocument(20, 10, 'Color study', 300), selection };
    const history = { ...createHistoryState(), estimatedMemoryBytes: 2048 };
    canvasActionsMock.current = { renderPrecision: 'uint8' };
    useEditorStore.setState({
      activeTool: 'picker',
      canvasSize: { dpr: 2, height: 300, width: 500 },
      compareEffectsEnabled: true,
      compareEffectsSplit: 0.25,
      cursor: { x: 7, y: 8 },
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
    render(<StatusBar />);

    const footer = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(footer.textContent).toContain('20 x 10 px');
    expect(footer.textContent).toContain('300 dpi');
    expect(footer.textContent).toContain('x 7, y 8');
    expect(screen.getByLabelText(/Color pipeline: .*8-bit GPU fallback/).textContent).toBe('RGB/Linear U8');
    expect(screen.getByLabelText('Before and After effects comparison, split at 25%').textContent).toBe('Before 25% · After');
    expect(screen.getByLabelText(/^Active layer: Background · Raster layer/)).not.toBeNull();
    expect(screen.getByLabelText('Editing pixels for Background').textContent).toBe('Pixels');
    expect(screen.getByLabelText('Layer geometry for Background: x 0, y 0 · 20 x 10 px')).not.toBeNull();
    expect(screen.getByLabelText('Last picked color #12ABEF into the foreground swatch from the visible merged composite using a 3 by 3 average at x 4, y 5')).not.toBeNull();
    expect(screen.getByLabelText('Selection bounds: 4 x 2 px, footprint 4% of canvas at x 1, y 2')).not.toBeNull();

    const initialMemoryLabel = documentMemoryStatusMeta(document, history).ariaLabel;
    expect(screen.getByLabelText(initialMemoryLabel)).not.toBeNull();
    const nextHistory = { ...history, estimatedMemoryBytes: 4096 };

    act(() => {
      useEditorStore.setState({
        cursor: null,
        history: nextHistory,
        viewport: { panX: 12, panY: 14, zoom: 2 },
      });
    });

    expect(screen.queryByLabelText(initialMemoryLabel)).toBeNull();
    expect(screen.getByLabelText(documentMemoryStatusMeta(document, nextHistory).ariaLabel)).not.toBeNull();
    expect(screen.getByLabelText(/^Viewport zoom 200%/)).not.toBeNull();
    expect(footer.textContent).toContain('x -, y -');
  });

  it('spells every status key one way and keeps the Hint anchor off the state hues', () => {
    const document = createBlankDocument(20, 10, 'Keys', 300);
    useEditorStore.setState({ document, experienceMode: 'pro' });
    const pro = render(<StatusBar />);

    const proFooter = screen.getByRole('contentinfo', { name: 'Editor status' });
    // The memory key was the one readout in the row without a colon.
    expect(proFooter.textContent).toContain('Mem:');
    // The Hint is a sentence, not a value, so it takes the micro-label rather
    // than a key -- and the same one Essentials uses.
    expect(proFooter.textContent).not.toContain('Hint:');
    const proHintKeyClass = within(proFooter).getByText('Hint').className;
    pro.unmount();

    useEditorStore.setState({ experienceMode: 'essentials' });
    render(<StatusBar />);

    const essentialsFooter = screen.getByRole('contentinfo', { name: 'Editor status' });
    expect(within(essentialsFooter).getByText('Hint').className).toBe(proHintKeyClass);
    // A state hue on label text is what AGENTS.md reserves for a border, an
    // icon or a fill; the Essentials key used to wear the accent.
    expect(proHintKeyClass).toContain('text-muted');
    expect(proHintKeyClass).not.toContain('accent');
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

    expect(screen.getByLabelText('Editing the selection mask in Quick Mask').textContent).toBe('Quick Mask');
    expect(screen.queryByLabelText('Editing layer mask for Background')).toBeNull();
    expect(screen.queryByLabelText('Editing pixels for Background')).toBeNull();
  });
});
