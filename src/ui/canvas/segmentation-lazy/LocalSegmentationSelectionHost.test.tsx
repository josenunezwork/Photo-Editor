// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';

import type { LocalSegmentationRuntime } from './localSegmentationRuntime';
import { TooltipProvider } from '@/ui/primitives';
import { LocalSegmentationSelectionHost } from './LocalSegmentationSelectionHost';

class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
Object.defineProperty(globalThis, 'ResizeObserver', { value: ResizeObserverMock, writable: true });
afterEach(cleanup);

const source = () => ({
  document: {}, documentId: 'document-1', revision: 1, generation: 1,
  width: 2, height: 1, rgba: new Uint8Array(8).fill(255),
});

function runtime(initialize: (signal?: AbortSignal) => Promise<unknown>): LocalSegmentationRuntime {
  return {
    initialize,
    dispose: vi.fn(),
    segmentSelection: vi.fn(),
  } as unknown as LocalSegmentationRuntime;
}

function props(overrides: Partial<ComponentProps<typeof LocalSegmentationSelectionHost>> = {}) {
  return {
    initialKind: 'subject' as const,
    captureSource: vi.fn(source),
    onClose: vi.fn(),
    onPreparationFailure: vi.fn(),
    publishAcceptedSelection: vi.fn(() => true),
    ...overrides,
  };
}

describe('LocalSegmentationSelectionHost readiness fence', () => {
  it('never captures pixels when model readiness fails, then retries the complete readiness check before its first capture', async () => {
    const user = userEvent.setup();
    const capture = vi.fn(source);
    const first = runtime(async () => { throw new Error('offline'); });
    const second = runtime(async () => undefined);
    const createRuntime = vi.fn().mockReturnValueOnce(first).mockReturnValue(second);
    render(<TooltipProvider><LocalSegmentationSelectionHost {...props({ captureSource: capture, createRuntime })} /></TooltipProvider>);

    await screen.findByText(/This feature needs to load once while you’re online/);
    expect(capture).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Try Again' }));
    await waitFor(() => expect(capture).toHaveBeenCalledTimes(1));
    expect(createRuntime).toHaveBeenCalledTimes(2);
  });

  it('keeps its attempt-owned capture when a parent rerender supplies fresh callback identities', async () => {
    const firstCapture = vi.fn(source);
    const secondCapture = vi.fn(source);
    const createRuntime = vi.fn(() => runtime(async () => undefined));
    const view = render(<TooltipProvider><LocalSegmentationSelectionHost {...props({ captureSource: firstCapture, createRuntime })} /></TooltipProvider>);
    await waitFor(() => expect(firstCapture).toHaveBeenCalledTimes(1));
    view.rerender(<TooltipProvider><LocalSegmentationSelectionHost {...props({ captureSource: secondCapture, createRuntime, onClose: vi.fn(), onPreparationFailure: vi.fn(), publishAcceptedSelection: vi.fn(() => true) })} /></TooltipProvider>);
    await waitFor(() => expect(firstCapture).toHaveBeenCalledTimes(1));
    expect(secondCapture).not.toHaveBeenCalled();
    expect(createRuntime).toHaveBeenCalledTimes(1);
  });

  it('routes a post-capture digest failure to source preparation, never the no-pixels-read cold-load copy', async () => {
    const capture = vi.fn(source);
    const onPreparationFailure = vi.fn();
    const onClose = vi.fn();
    render(<TooltipProvider><LocalSegmentationSelectionHost {...props({
      captureSource: capture,
      createRuntime: () => runtime(async () => undefined),
      digestSource: async () => { throw new Error('digest unavailable'); },
      onPreparationFailure,
      onClose,
    })} /></TooltipProvider>);

    await waitFor(() => expect(onPreparationFailure).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/No image pixels were read or changed/)).toBeNull();
  });

  it('shows a Select Sky skeleton with Cancel once the wait is noticeable and disposes the runtime before capture on Cancel', async () => {
    const user = userEvent.setup();
    let resolveInitialize!: () => void;
    let initSignal = null as AbortSignal | null;
    const activeRuntime = runtime((signal) => {
      initSignal = signal ?? null;
      return new Promise<void>((resolve) => { resolveInitialize = resolve; });
    });
    const capture = vi.fn(source);
    const onClose = vi.fn();

    render(
      <TooltipProvider>
        <LocalSegmentationSelectionHost
          {...props({
            initialKind: 'sky-estimate',
            captureSource: capture,
            createRuntime: () => activeRuntime,
            onClose,
          })}
        />
      </TooltipProvider>,
    );

    expect(document.querySelector('[data-dialog-wait]')).toBeNull();
    expect((await screen.findByRole('status')).textContent).toBe('Loading Select Sky…');
    expect(capture).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel opening Select Sky' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(initSignal?.aborted).toBe(true);
    expect(activeRuntime.dispose).toHaveBeenCalledTimes(1);

    resolveInitialize();
    await Promise.resolve();
    await Promise.resolve();
    expect(capture).not.toHaveBeenCalled();
  });
});
