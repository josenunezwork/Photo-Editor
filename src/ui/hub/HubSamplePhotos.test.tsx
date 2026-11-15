// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HubSamplePhotos } from './HubSamplePhotos';
import { START_SECTION_COPY } from './startSectionCopy';

const { openFileByMode, showToast } = vi.hoisted(() => ({ openFileByMode: vi.fn(), showToast: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ openFileByMode, showToast }) }));
beforeEach(() => vi.clearAllMocks());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('local sample entry', () => {
  it('loads no source and opens no document until the person chooses a sample', async () => {
    const fetch = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['sample'], { type: 'image/jpeg' }) });
    vi.stubGlobal('fetch', fetch);
    render(<HubSamplePhotos />);
    expect(fetch).not.toHaveBeenCalled();
    expect(openFileByMode).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleCitrus) }));
    expect(fetch).toHaveBeenCalledOnce();
    expect(openFileByMode).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'Citrus still life.jpg', type: 'image/jpeg' }), 'open');
  });

  it('keeps the other sample available after a failed local read', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    render(<HubSamplePhotos />);
    await userEvent.setup().click(screen.getByRole('button', { name: START_SECTION_COPY.sampleOpen(START_SECTION_COPY.sampleLandscape) }));
    expect(openFileByMode).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.sampleFailure, 'error');
    expect(screen.getAllByRole('button').every(button => !button.hasAttribute('disabled'))).toBe(true);
  });
});
