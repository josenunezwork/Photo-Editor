// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BenchmarkResult } from '@/lib/platform/perfStats';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';

import { PerfHud } from './PerfHud';

const mocks = vi.hoisted(() => ({
  copyTextToClipboard: vi.fn<(text: string) => Promise<void>>(),
  showToast: vi.fn(),
}));

vi.mock('@/lib/clipboard/clipboardText', () => ({
  clipboardErrorMessage: (_error: unknown, fallback: string) => fallback,
  copyTextToClipboard: mocks.copyTextToClipboard,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({
  useCanvasActions: () => ({ showToast: mocks.showToast }),
}));

const result: BenchmarkResult = {
  avgMs: 8,
  fps: 125,
  height: 80,
  iterations: 60,
  layerCount: 1,
  totalMs: 480,
  width: 100,
};

function bridge() {
  const runBenchmark = vi.fn(() => result);
  return {
    resource: { getPerfStats: () => null, runBenchmark } as unknown as LayerResourceBridge,
    runBenchmark,
  };
}

function HudHost() {
  const show = useEditorStore((state) => state.showPerfHud);
  return <TooltipProvider>{show ? <PerfHud /> : null}</TooltipProvider>;
}

beforeEach(() => {
  vi.useFakeTimers();
  mocks.showToast.mockReset();
  mocks.copyTextToClipboard.mockReset();
});

afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, resourceBridge: null, showPerfHud: false });
  vi.useRealTimers();
});

describe('performance HUD ownership', () => {
  it('cancels a queued benchmark after the document and bridge change, then runs for the new owner', () => {
    const first = bridge();
    const second = bridge();
    const documentA = createBlankDocument(100, 80, 'A');
    const documentB = createBlankDocument(100, 80, 'B');
    useEditorStore.setState({ document: documentA, resourceBridge: first.resource, showPerfHud: true });
    render(<HudHost />);

    fireEvent.click(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }));
    expect(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }).getAttribute('aria-busy')).toBe('true');
    act(() => useEditorStore.setState({ document: documentB, resourceBridge: second.resource }));
    act(() => vi.advanceTimersByTime(20));
    expect(first.runBenchmark).not.toHaveBeenCalled();
    expect(second.runBenchmark).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }).getAttribute('aria-busy')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }));
    act(() => vi.advanceTimersByTime(20));
    expect(second.runBenchmark).toHaveBeenCalledExactlyOnceWith(60);
    expect(screen.getByRole('button', { name: 'Copy performance benchmark summary' })).toBeTruthy();
    act(() => useEditorStore.setState({ document: documentA, resourceBridge: first.resource }));
    expect(screen.queryByRole('button', { name: 'Copy performance benchmark summary' })).toBeNull();
  });

  it('does not report a clipboard completion from a hidden and reopened HUD', async () => {
    const first = bridge();
    const documentA = createBlankDocument(100, 80, 'A');
    useEditorStore.setState({ document: documentA, resourceBridge: first.resource, showPerfHud: true });
    render(<HudHost />);
    fireEvent.click(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }));
    act(() => vi.advanceTimersByTime(20));

    let resolveCopy: (() => void) | undefined;
    mocks.copyTextToClipboard.mockImplementation(() => new Promise<void>((resolve) => { resolveCopy = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy performance benchmark summary' }));
    expect(mocks.copyTextToClipboard).toHaveBeenCalledOnce();
    act(() => useEditorStore.setState({ showPerfHud: false }));
    act(() => useEditorStore.setState({ showPerfHud: true }));
    await act(async () => resolveCopy?.());
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('does not report an old copy after switching away from and back to its document', async () => {
    const first = bridge();
    const second = bridge();
    const documentA = createBlankDocument(100, 80, 'A');
    const documentB = createBlankDocument(100, 80, 'B');
    useEditorStore.setState({ document: documentA, resourceBridge: first.resource, showPerfHud: true });
    render(<HudHost />);
    fireEvent.click(screen.getByRole('button', { name: 'Run a 60-frame composite benchmark' }));
    act(() => vi.advanceTimersByTime(20));

    let resolveCopy: (() => void) | undefined;
    mocks.copyTextToClipboard.mockImplementation(() => new Promise<void>((resolve) => { resolveCopy = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy performance benchmark summary' }));
    act(() => useEditorStore.setState({ document: documentB, resourceBridge: second.resource }));
    act(() => useEditorStore.setState({ document: documentA, resourceBridge: first.resource }));
    await act(async () => resolveCopy?.());

    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Copy performance benchmark summary' })).toBeNull();
  });
});
