// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearHubOpenTransitionFrame, getHubOpenTransitionFrame, registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { HubSamplePhotos } from './HubSamplePhotos';
import { START_SECTION_COPY } from './startSectionCopy';

const { openFileByMode, showToast, warmImageOpen, releaseWarmedImageOpen } = vi.hoisted(() => ({
  openFileByMode: vi.fn(), showToast: vi.fn(), warmImageOpen: vi.fn(), releaseWarmedImageOpen: vi.fn(),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ openFileByMode, showToast }) }));
vi.mock('@/lib/image/open', () => ({ warmImageOpen, releaseWarmedImageOpen }));
beforeEach(() => vi.clearAllMocks());
afterEach(() => { clearHubOpenTransitionFrame(); cleanup(); vi.unstubAllGlobals(); });

describe('local sample entry', () => {
  it('loads no source and opens no document until the person chooses a sample', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) });
    vi.stubGlobal('fetch', fetch);
    render(<HubSamplePhotos />);
    expect(fetch).not.toHaveBeenCalled();
    expect(openFileByMode).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus) }));
    expect(fetch).toHaveBeenCalledOnce();
    await waitFor(() => expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Citrus still life.jpg', type: 'image/jpeg' }), 'open'));
  });

  it('keeps the other sample available after a failed local read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    render(<HubSamplePhotos />);
    await userEvent.setup().click(screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleLandscape) }));
    expect(openFileByMode).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.sampleFailure, 'error');
    expect(screen.getAllByRole('button').every(button => !button.hasAttribute('disabled') && button.getAttribute('aria-disabled') === 'false')).toBe(true);
  });

  it('keeps keyboard focus on the chosen sample through a failed open, and starts only one open while busy', async () => {
    let finish = (_: unknown) => {};
    const fetch = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    vi.stubGlobal('fetch', fetch);
    const user = userEvent.setup();
    render(<HubSamplePhotos />);
    const button = screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus) });
    await user.click(button);
    expect(document.activeElement).toBe(button);
    // Busy: announced as unavailable but still focusable (a natively disabled button drops focus to the page).
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.click(button);
    expect(fetch).toHaveBeenCalledOnce();
    // Whatever drops focus while the open runs, a failure puts it back on the sample.
    button.blur();
    finish({ ok: false });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.sampleFailure, 'error'));
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'));
    expect(document.activeElement).toBe(button);
    expect(openFileByMode).not.toHaveBeenCalled();
  });

  it('preloads editor chrome and fetches once on hover, then holds the sample thumbnail for the transition', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) });
    vi.stubGlobal('fetch', fetch);
    openFileByMode.mockResolvedValue({ opened: true });
    const warmSpy = vi.fn();
    const unregister = registerEditorEntryWarmup(warmSpy);
    try {
      const user = userEvent.setup();
      render(<HubSamplePhotos />);
      const button = screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus) });
      await user.hover(button);
      expect(warmSpy).toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(openFileByMode).not.toHaveBeenCalled();

      await user.click(button);
      expect(fetch).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(getHubOpenTransitionFrame()).toEqual({
        src: expect.stringContaining('sample-citrus.jpg'),
        width: 640,
        height: 400,
      }));
    } finally {
      unregister();
    }
  });

  it('releases unconsumed warmed sample bitmaps on unmount while keeping an opened sample intact', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) }));
    openFileByMode.mockResolvedValue({ opened: true });
    const user = userEvent.setup();
    const { unmount } = render(<HubSamplePhotos />);
    const citrus = screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus) });
    const hills = screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleLandscape) });
    await user.hover(citrus);
    await user.hover(hills);
    await waitFor(() => expect(warmImageOpen).toHaveBeenCalledTimes(2));
    await user.click(citrus);
    await waitFor(() => expect(openFileByMode).toHaveBeenCalledOnce());
    unmount();
    await waitFor(() => expect(releaseWarmedImageOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Evening hills.jpg' })));
  });
});
