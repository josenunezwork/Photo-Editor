// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

import { GeneralImageCompareView } from './GeneralImageCompareView';
import { GENERAL_IMAGE_COMPARE_COPY as COPY } from './generalImageCompareCopy';

const source = encodeGeneralImagePixels(2, 1, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]))!;
const candidate = encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 2, 3, 255, 4, 5, 6, 255]))!;
const mask = encodeGeneralImagePixels(2, 1, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255]))!;

describe('GeneralImageCompareView', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
  it('defaults to a single shared Swipe frame with keyboard-operable controls and visible captions', () => {
    render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-a" mask={mask} size="preview" />);
    expect(screen.getByRole('region', { name: COPY.group })).toBeTruthy();
    expect(screen.getByRole('combobox', { name: COPY.mode }).className).toContain('min-h-11');
    const slider = screen.getByRole('slider', { name: COPY.swipe });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuetext')).toContain(COPY.candidateSide);
    expect(slider.className).toContain('min-h-11');
    const clip = document.querySelector('[data-comparison-clip="candidate"]') as HTMLElement;
    expect(clip.className).toContain('inset-0');
    expect(clip.style.clipPath).toBe('inset(0 50% 0 0)');
    const frame = screen.getByTestId('comparison-frame') as HTMLElement;
    expect(frame.style.width).toContain('clamp');
    expect(frame.className).not.toContain('w-full');
    expect(frame.style.aspectRatio).toBe('2 / 1');
    expect(screen.getByText(COPY.candidateSide)).toBeTruthy();
    expect(screen.getByText(COPY.sourceSide)).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: COPY.mode }));
    fireEvent.click(screen.getByRole('option', { name: 'Changes' }));
    expect(screen.getByText(COPY.changesLegend)).toBeTruthy();
    fireEvent.click(screen.getByRole('combobox', { name: COPY.mode }));
    fireEvent.click(screen.getByRole('option', { name: 'Protected Area' }));
    expect(screen.getByText(COPY.protectedLegend)).toBeTruthy();
  });

  it('retains Toggle selection when the candidate changes', () => {
    const view = render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-b" mask={null} size="preview" />);
    fireEvent.click(screen.getByRole('combobox', { name: COPY.mode }));
    fireEvent.click(screen.getByRole('option', { name: 'Toggle' }));
    const toggle = screen.getByRole('button', { name: COPY.showingCandidate });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: COPY.showingSource }).getAttribute('aria-pressed')).toBe('false');
    view.rerender(<GeneralImageCompareView source={source} candidate={source} candidateId="candidate-c" mask={null} size="preview" />);
    expect(screen.getByRole('button', { name: COPY.showingSource }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('combobox', { name: COPY.mode }));
    expect(screen.getByRole('option', { name: 'Protected Area' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps full-size native layer URLs while Fit changes the shared coordinate frame', () => {
    const createObjectURL = vi.fn(() => 'blob:comparison'); const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const view = render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-native" mask={mask} size="native" />);
    expect(createObjectURL).toHaveBeenCalledTimes(4);
    expect(screen.getAllByTestId('comparison-frame').every(frame => frame.style.width === '2px' && frame.style.maxHeight === '')).toBe(true);
    const viewport = document.querySelector('[data-comparison-viewport="true"]') as HTMLElement;
    expect(viewport.contains(screen.getByTestId('comparison-frame'))).toBe(true);
    expect(viewport.contains(screen.getByRole('combobox', { name: COPY.mode }))).toBe(false);
    view.rerender(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-native" mask={mask} size="native" fit />);
    expect(createObjectURL).toHaveBeenCalledTimes(4);
    expect(screen.getAllByTestId('comparison-frame').every(frame => frame.style.aspectRatio === '2 / 1')).toBe(true);
    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledTimes(4);
  });

  it('revokes every created native URL when a required image cannot allocate', () => {
    const createObjectURL = vi.fn()
      .mockReturnValueOnce('blob:source')
      .mockReturnValueOnce(null)
      .mockReturnValueOnce('blob:changes')
      .mockReturnValueOnce('blob:protected');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-native" mask={mask} size="native" />);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:source');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:changes');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:protected');
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);
  });
});
