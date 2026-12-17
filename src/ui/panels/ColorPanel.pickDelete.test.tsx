// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { PinnedColorSampler } from '@/lib/color/colorSamplers';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import { ColorPanel } from './ColorPanel';

function sampler(id: string, name: string, hex: string): PinnedColorSampler {
  return {
    capturedAt: 1,
    documentId: null,
    documentName: null,
    documentRevision: null,
    hex,
    id,
    layerId: null,
    layerName: null,
    name,
    sampleSize: 1,
    source: 'merged',
    target: 'foreground',
    updatedAt: 1,
    x: 1,
    y: 2,
  };
}

function seed(records: PinnedColorSampler[]): void {
  useEditorStore.setState({
    collapsedPanels: { ...useEditorStore.getState().collapsedPanels, color: false },
    document: null,
    experienceMode: 'pro',
    hubOpen: false,
    lastPickedColor: null,
    lastPickedColorContext: null,
    pinnedColorSamplers: records,
    recentColors: [],
    savedColors: [],
    showPanels: true,
    zenMode: false,
  });
}

function renderPanel(): void {
  render(<CanvasActionsProvider><TooltipProvider><ColorPanel /></TooltipProvider></CanvasActionsProvider>);
}

const deleteButton = (name: string) => screen.getByRole('button', { name: 'Delete saved pick ' + name });

const THREE = [sampler('a', 'Alpha', '#110000'), sampler('b', 'Bravo', '#002200'), sampler('c', 'Charlie', '#000033')];

beforeEach(() => seed(THREE));

afterEach(() => {
  cleanup();
  seed([]);
});

describe('ColorPanel saved pick delete keeps keyboard focus', () => {
  it('moves focus to the next row when the middle row is deleted from the keyboard', async () => {
    const user = userEvent.setup();
    renderPanel();

    deleteButton('Bravo').focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().pinnedColorSamplers.map((record) => record.id)).toEqual(['a', 'c']);
    expect(document.activeElement).toBe(deleteButton('Charlie'));
  });

  it('moves focus to the previous row when the last row is deleted', async () => {
    const user = userEvent.setup();
    renderPanel();

    deleteButton('Charlie').focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().pinnedColorSamplers.map((record) => record.id)).toEqual(['a', 'b']);
    expect(document.activeElement).toBe(deleteButton('Bravo'));
  });

  it('moves focus to the section heading when the only row goes and there is no last pick', async () => {
    seed([sampler('a', 'Alpha', '#110000')]);
    const user = userEvent.setup();
    renderPanel();

    deleteButton('Alpha').focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(0);
    const heading = document.getElementById('color-panel-pinned-readouts-heading');
    expect(heading).not.toBeNull();
    expect(document.activeElement).toBe(heading);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('moves focus to "Save the last pick" when the only row goes and a last pick exists', async () => {
    seed([sampler('a', 'Alpha', '#110000')]);
    useEditorStore.setState({ lastPickedColor: { hex: '#123456', sampleSize: 1, source: 'merged', target: 'foreground', x: 4, y: 5 } });
    const user = userEvent.setup();
    renderPanel();

    deleteButton('Alpha').focus();
    await user.keyboard('{Enter}');

    expect(useEditorStore.getState().pinnedColorSamplers).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Save the last pick' }));
  });

  it('leaves focus on the page on a pointer delete when nothing had focus', () => {
    renderPanel();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    fireEvent.click(deleteButton('Bravo'));

    expect(useEditorStore.getState().pinnedColorSamplers.map((record) => record.id)).toEqual(['a', 'c']);
    expect(document.activeElement).toBe(document.body);
  });

  it('leaves focus alone on a pointer delete when another control had focus', () => {
    renderPanel();
    const other = screen.getByRole('textbox', { name: 'Rename saved pick Alpha' });
    other.focus();

    fireEvent.click(deleteButton('Bravo'));

    expect(useEditorStore.getState().pinnedColorSamplers.map((record) => record.id)).toEqual(['a', 'c']);
    expect(document.activeElement).toBe(other);
  });
});
