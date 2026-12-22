// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalImageReview } from './LocalImageReview';
import { LOCAL_IMAGE_REVIEW_COPY as COPY } from './localImageReviewCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

const pixels = { width: 1, height: 1, rgbaBase64: 'AQIDBA==' };

describe('LocalImageReview', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('creates local PNG URLs only when opened and revokes them when closed', () => {
    const createObjectURL = vi.fn(() => 'blob:local-review'); const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    render(<TooltipProvider><LocalImageReview source={pixels} candidate={pixels} /></TooltipProvider>);
    expect(createObjectURL).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    expect(screen.getByRole('dialog', { name: COPY.title })).toBeTruthy();
    expect(screen.getByRole('region', { name: COPY.title }).tabIndex).toBe(0);
    expect(screen.getByRole('group', { name: COPY.viewSize })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.native }).className).toContain('min-h-11');
    expect(createObjectURL).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('img', { name: 'Before' }).className).toContain('max-w-none');
    fireEvent.click(screen.getByRole('button', { name: COPY.close }));
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);
  });

  it('sits on the family 12 px edge gap with one height cap, not a raw viewport percentage', () => {
    vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:x'), revokeObjectURL: vi.fn() });
    render(<TooltipProvider><LocalImageReview source={pixels} candidate={pixels} /></TooltipProvider>);
    fireEvent.click(screen.getByRole('button', { name: COPY.open }));
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.className).toContain('w-[min(1100px,calc(100vw-24px))]');
    expect(dialog.className).not.toContain('92vh');
    expect(screen.getByRole('region', { name: COPY.title }).className).toContain('max-h-[calc(100vh-220px)]');
  });
});
