// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDiagnostics, DIAGNOSTIC_MESSAGES, getDiagnostics } from '@/lib/platform/errorLog';
import { AppErrorBoundary, APP_ERROR_BOUNDARY_COPY } from '@/ui/AppErrorBoundary';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';

function Thrower({ error }: { error: Error }): never {
  throw error;
}

beforeEach(() => {
  clearDiagnostics();
  // React logs every boundary-caught throw; these cases throw on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  clearDiagnostics();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AppErrorBoundary', () => {
  it('renders its children when nothing throws', () => {
    render(<AppErrorBoundary><div data-testid="child" /></AppErrorBoundary>);
    expect(screen.getByTestId('child')).toBeTruthy();
  });

  it('names the crash-recovery checkpoint and what a restored tab loses', () => {
    render(<AppErrorBoundary><Thrower error={new Error('layer id collision')} /></AppErrorBoundary>);

    const text = screen.getByRole('alert').textContent ?? '';

    expect(text).toContain(APP_ERROR_BOUNDARY_COPY.body);
    expect(text).not.toContain('layer id collision');
    expect(text).toContain('crash-recovery copy');
    // The exact status-bar label, so the sentence names a thing the user saw.
    expect(text).toContain('Not protected');
    expect(text).toContain('no Undo history');
    // The claim the card used to make instead of the true one.
    expect(text).not.toContain('may be unsaved');
  });

  it('offers both actions at the 44px floor', () => {
    render(<AppErrorBoundary><Thrower error={new Error('layer id collision')} /></AppErrorBoundary>);

    for (const name of ['Copy diagnostic details', 'Reload']) {
      const action = screen.getByRole('button', { name });
      expect(action.className).toContain('min-h-11');
      // A fixed `h-8` would win the cascade and clip the taller row, so a
      // supplement is not enough: the old class has to be gone.
      expect(action.className).not.toMatch(/(^| )h-8( |$)/u);
    }
    // The shared 32 px dialog recipes: the filled Reload, and a ghost beside it.
    expect(screen.getByRole('button', { name: 'Reload' }).className).toBe(BUTTON_PRIMARY_LARGE);
    expect(screen.getByRole('button', { name: 'Copy diagnostic details' }).className).toBe(BUTTON_GHOST_LARGE);
  });

  it('records the throw once as a boundary diagnostic', () => {
    render(<AppErrorBoundary><Thrower error={new TypeError('layer id collision')} /></AppErrorBoundary>);

    const entries = getDiagnostics();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe('boundary');
    // Attribution survives sanitization as a closed code; the raw throw text
    // never reaches the ring.
    expect(entries[0]?.message).toBe(DIAGNOSTIC_MESSAGES.boundary);
    expect(JSON.stringify(entries[0])).not.toContain('layer id collision');
  });

  it('announces copied diagnostic details when clipboard write succeeds', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<AppErrorBoundary><Thrower error={new Error('layer id collision')} /></AppErrorBoundary>);

      fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostic details' }));

      await waitFor(() => expect(screen.getByRole('status').textContent).toBe(APP_ERROR_BOUNDARY_COPY.copyCopied));
      expect(writeText).toHaveBeenCalledOnce();
      expect(writeText.mock.calls[0]![0]).not.toContain('layer id collision');
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('announces copied when clipboard rejects and execCommand succeeds', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('Denied'));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    try {
      render(<AppErrorBoundary><Thrower error={new Error('boom')} /></AppErrorBoundary>);
      fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostic details' }));

      await waitFor(() => expect(screen.getByRole('status').textContent).toBe(APP_ERROR_BOUNDARY_COPY.copyCopied));
      expect(execCommand).toHaveBeenCalledWith('copy');
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('downloads gimpshop-diagnostics.json and announces it when clipboard and execCommand fail', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('Denied'));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    const createObjectURL = vi.fn(() => 'blob:boundary-diagnostics');
    const revokeObjectURL = vi.fn();
    let downloadName = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadName = this.download;
    });
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    try {
      render(<AppErrorBoundary><Thrower error={new Error('boom')} /></AppErrorBoundary>);
      fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostic details' }));

      await waitFor(() => expect(screen.getByRole('status').textContent).toBe(APP_ERROR_BOUNDARY_COPY.copyDownloaded));
      expect(createObjectURL).toHaveBeenCalledOnce();
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:boundary-diagnostics');
      expect(click).toHaveBeenCalledOnce();
      expect(downloadName).toBe('gimpshop-diagnostics.json');
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('announces failure when clipboard, execCommand, and download fallback all fail', async () => {
    const writeText = vi.fn().mockRejectedValue(new DOMException('Denied'));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const execCommand = vi.fn(() => false);
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => {
        throw new Error('download blocked');
      }),
      revokeObjectURL: vi.fn(),
    });
    try {
      render(<AppErrorBoundary><Thrower error={new Error('boom')} /></AppErrorBoundary>);
      fireEvent.click(screen.getByRole('button', { name: 'Copy diagnostic details' }));

      await waitFor(() => expect(screen.getByRole('status').textContent).toBe(APP_ERROR_BOUNDARY_COPY.copyFailed));
    } finally {
      Reflect.deleteProperty(document, 'execCommand');
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});
