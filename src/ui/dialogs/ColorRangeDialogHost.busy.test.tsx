// @vitest-environment jsdom
import { colorRangeSelectionFromPixels } from './colorRangeSelection';

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ColorRangeSettings } from '@/lib/color/colorRange';
import type { Selection } from '@/model/Selection';

const canvasActionsMock = vi.hoisted(() => ({
  current: null as null | {
    computeColorRangeSelectionAsync: (settings: ColorRangeSettings, signal: AbortSignal) => Promise<Selection | null>;
    previewSelectionOverlay: (selection: unknown) => void;
    sampleMergedPixels: () => null;
    showToast: (message: string, tone?: string) => void;
  },
}));

vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => canvasActionsMock.current,
}));

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { ColorRangeDialogHost } from '@/ui/dialogs/ColorRangeDialogHost';
import { COLOR_RANGE_COPY } from '@/ui/dialogs/colorRangeDialogCopy';
import { openColorRangeDialog, useColorRangeDialogStore } from '@/ui/dialogs/colorRangeDialogStore';

/** Left half red, right half white. */
function splitPixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = x < width / 2;
      data[index] = 255;
      data[index + 1] = red ? 0 : 255;
      data[index + 2] = red ? 0 : 255;
      data[index + 3] = 255;
    }
  }
  return { data, height, width };
}

/** A worker compute that never settles on its own; the test resolves each job by hand. */
function pendingCompute() {
  const jobs: Array<{ resolve: (selection: Selection | null) => void; settings: ColorRangeSettings; signal: AbortSignal }> = [];
  const compute = vi.fn((settings: ColorRangeSettings, signal: AbortSignal) => new Promise<Selection | null>((resolve) => {
    jobs.push({ resolve, settings, signal });
  }));
  return { compute, jobs };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  useColorRangeDialogStore.setState({ open: false, previewBounds: null, session: 0 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  canvasActionsMock.current = null;
  useEditorStore.setState({ document: null });
  vi.restoreAllMocks();
});

function setup() {
  const { compute, jobs } = pendingCompute();
  canvasActionsMock.current = {
    computeColorRangeSelectionAsync: compute,
    previewSelectionOverlay: vi.fn(),
    sampleMergedPixels: vi.fn(() => null),
    showToast: vi.fn(),
  };
  useEditorStore.setState({ document: createBlankDocument(16, 8, 'Busy color range') });
  useEditorStore.getState().setForegroundColor('#ff0000');
  const setSelectionDirect = vi.spyOn(useEditorStore.getState(), 'setSelectionDirect');
  act(() => {
    openColorRangeDialog();
  });
  render(<TooltipProvider><ColorRangeDialogHost /></TooltipProvider>);
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const action = screen.getByRole('button', { name: COLOR_RANGE_COPY.action });
  /** Submit compute calls: preview computes never start here (submit runs before the debounce). */
  return { action, compute, jobs, setSelectionDirect, user };
}

describe('ColorRangeDialogHost while a submit is computing', () => {
  it('refuses a second press and Enter instead of restarting the work, then applies once', async () => {
    const { action, compute, jobs, setSelectionDirect, user } = setup();

    await user.click(action);
    await user.click(action);
    expect(compute).toHaveBeenCalledTimes(1);
    expect(jobs[0]!.signal.aborted).toBe(false);
    expect(document.activeElement).toBe(action);
    expect(action.getAttribute('aria-disabled')).toBe('true');
    expect(action.getAttribute('title')).toBe(COLOR_RANGE_COPY.selecting);
    expect(screen.getByRole('status').textContent).toBe(COLOR_RANGE_COPY.selecting);

    await user.click(screen.getByRole('spinbutton', { name: COLOR_RANGE_COPY.threshold }));
    await user.keyboard('{Enter}');

    // The debounced preview stays quiet while the submit owns the compute.
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(compute).toHaveBeenCalledTimes(1);
    expect(jobs[0]!.signal.aborted).toBe(false);
    expect(useColorRangeDialogStore.getState().open).toBe(true);

    await act(async () => {
      jobs[0]!.resolve(colorRangeSelectionFromPixels(splitPixels(16, 8), jobs[0]!.settings));
    });
    expect(useColorRangeDialogStore.getState().open).toBe(false);
    expect(setSelectionDirect).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ h: 8, w: 8, x: 0, y: 0 });
  });

  it('drops the submit and turns the action back on when Threshold changes mid-compute', async () => {
    const { action, jobs, user } = setup();

    await user.click(action);
    expect(action.getAttribute('aria-disabled')).toBe('true');

    fireEvent.keyDown(screen.getByRole('slider', { name: COLOR_RANGE_COPY.threshold }), { key: 'ArrowRight' });
    expect(jobs[0]!.signal.aborted).toBe(true);
    expect(action.getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(useColorRangeDialogStore.getState().open).toBe(true);
  });
});
