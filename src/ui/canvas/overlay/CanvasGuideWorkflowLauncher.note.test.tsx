// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { CanvasGuideWorkflowLauncher } from './CanvasGuideWorkflowLauncher';
import { requestGuideEdit } from './guideEditRequest';
import { GUIDE_WORKFLOW_LAUNCHER_COPY as COPY } from './guideWorkflowLauncherCopy';

afterEach(cleanup);

describe('canvas bottom row tooltips', () => {
  it('open below the row, so none covers Keep and Discard on the Ask draft bar above it', () => {
    for (const file of ['CanvasViewBar.tsx', 'CanvasGuideWorkflowLauncher.tsx']) {
      // The zoom presets are a menu a person opens, not a hint that appears by itself, so it may open upward.
      const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/overlay', file), 'utf8').replace(/<Dropdown [^>]*\/>/gu, '');
      expect(source, file).toContain('side="bottom"');
      expect(source, file).not.toContain('side="top"');
    }
  });
});

describe('CanvasGuideWorkflowLauncher refusal note', () => {
  it('says why Guides cannot open in one short line, and takes the line away when focus leaves', () => {
    render(<TooltipProvider><CanvasGuideWorkflowLauncher hasDocument editIsActive={() => true} /></TooltipProvider>);
    const launch = screen.getByRole('button', { name: COPY.launch });

    fireEvent.click(launch);

    // The note sits inside the one-row view bar: a sentence that wraps there widens the bar and moves it off centre.
    expect(COPY.unavailable.length).toBeLessThanOrEqual(32);
    expect(screen.getByRole('status').textContent).toBe(COPY.unavailable);

    fireEvent.blur(launch);

    expect(screen.queryByRole('status')).toBeNull();
  });

  it('floats the note beside the view bar, never inside it, so the bar keeps its width', () => {
    const { container } = render(
      <TooltipProvider><div data-testid="seat"><div data-canvas-bottom-controls="true"><CanvasGuideWorkflowLauncher hasDocument editIsActive={() => true} /></div></div></TooltipProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: COPY.launch }));

    const note = screen.getByRole('status');
    expect(note.closest('[data-canvas-bottom-controls]')).toBeNull();
    expect(note.parentElement).toBe(screen.getByTestId('seat'));
    expect(note.className).toContain('absolute right-3 z-20');
    expect(note.className).not.toContain('truncate');
    expect(container.querySelector('[data-canvas-bottom-controls] [data-guide-launcher-note]')).toBeNull();
  });

  it('keeps the loading button short and its full accessible name', () => {
    expect(COPY.cancelLoading).toBe('Cancel');
    expect(COPY.cancelLoadingLabel).toBe('Cancel Opening Guides');
  });
});

describe('a double-clicked guide', () => {
  afterEach(() => { useEditorStore.getState().setDocument(null); });

  it('opens Guides on that guide, and nothing answers once the launcher is gone', async () => {
    useEditorStore.getState().newDocument(400, 300, 'white');
    useEditorStore.setState({ hubOpen: false });
    useEditorStore.getState().addGuide('vertical', 40);
    const id = useEditorStore.getState().addGuide('vertical', 120)!;
    const { unmount } = render(
      <TooltipProvider><section id="canvas-workspace" /><CanvasGuideWorkflowLauncher hasDocument editIsActive={() => false} /></TooltipProvider>,
    );
    act(() => { expect(requestGuideEdit(id)).toBe(true); });
    const field = await screen.findByRole<HTMLInputElement>('textbox', undefined, { timeout: 20_000 });
    expect(field.value).toBe('120');
    unmount();
    expect(requestGuideEdit(id)).toBe(false);
  }, 30_000);
});
