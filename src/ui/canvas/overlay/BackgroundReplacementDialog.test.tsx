// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BACKGROUND_REPLACEMENT_COPY as COPY } from '@/lib/selection/backgroundReplacementCopy';
import { BackgroundReplacementDialog } from './BackgroundReplacementDialog';

afterEach(cleanup);

describe('BackgroundReplacementDialog', () => {
  it('renders a DialogIconTile header, subtitle, backdrop preview, and focuses the selected choice card rather than ×', () => {
    render(<BackgroundReplacementDialog existingMask={false} keep={() => true} close={() => {}} />);

    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
    expect(screen.getByText(COPY.maskInfo)).toBeTruthy();

    const whiteCard = screen.getByRole('radio', { name: new RegExp(COPY.white) });
    const closeButton = screen.getByRole('button', { name: new RegExp(`Close ${COPY.title}`) });
    expect(whiteCard.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(whiteCard);
    expect(document.activeElement).not.toBe(closeButton);

    const preview = dialog.querySelector<HTMLElement>('[data-backdrop-preview]');
    expect(preview?.dataset.backdropPreview).toBe('white');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.dataset.backdropPreviewSwatch).toBe('#ffffff');
  });

  it('offers three choice cards when there is no existing mask and updates the backdrop preview and kept value', async () => {
    const keep = vi.fn(() => true);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={keep} close={close} />);

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);

    // Arrow key moves selection to Custom color and reveals the ColorSwatch control.
    await user.keyboard('{ArrowRight}');
    const customCard = screen.getByRole('radio', { name: new RegExp(COPY.color) });
    expect(customCard.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('button', { name: COPY.customColor })).toBeTruthy();
    const dialog = screen.getByRole('dialog', { name: COPY.title });
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview]')?.dataset.backdropPreview).toBe('custom');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.dataset.backdropPreviewSwatch).toBe('#e8ecf2');

    // Move to Transparent (no backdrop layer) and verify checkerboard preview + null color on Keep.
    await user.keyboard('{ArrowRight}');
    const transparentCard = screen.getByRole('radio', { name: /Transparent/ });
    expect(transparentCard.getAttribute('aria-checked')).toBe('true');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview]')?.dataset.backdropPreview).toBe('none');
    expect(dialog.querySelector<HTMLElement>('[data-backdrop-preview-swatch]')?.classList.contains('checkerboard')).toBe(true);

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    expect(keep).toHaveBeenCalledWith(null);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('omits the transparent choice when an existing mask is present and keeps #ffffff by default', async () => {
    const keep = vi.fn(() => true);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask keep={keep} close={close} />);

    expect(screen.getByText(COPY.existingMaskInfo)).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.queryByRole('radio', { name: /Transparent/ })).toBeNull();

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    expect(keep).toHaveBeenCalledWith('#ffffff');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('shows an accessible alert without closing when keep returns false, and clears it on choice change', async () => {
    const keep = vi.fn(() => false);
    const close = vi.fn();
    const user = userEvent.setup();
    render(<BackgroundReplacementDialog existingMask={false} keep={keep} close={close} />);

    await user.click(screen.getByRole('button', { name: COPY.keep }));
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(COPY.unavailable);
    expect(close).not.toHaveBeenCalled();

    await user.click(screen.getByRole('radio', { name: new RegExp(COPY.color) }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
