// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';

import { GeneralImageCompareView } from './GeneralImageCompareView';
import { GENERAL_IMAGE_COMPARE_COPY as COPY } from './generalImageCompareCopy';

const source = encodeGeneralImagePixels(2, 1, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]))!;
const candidate = encodeGeneralImagePixels(2, 1, Uint8Array.from([9, 2, 3, 255, 4, 5, 6, 255]))!;
const mask = encodeGeneralImagePixels(2, 1, Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 255]))!;
const measurement = { changedPixels: 1, totalPixels: 2, meanAbsoluteDelta: 1, maxOutsideMaskDelta: 0, opaquePixels: 2 };

describe('GeneralImageCompareView', () => {
  afterEach(cleanup);
  it('offers named review modes, a keyboard-operable swipe slider, and visible overlay legends', () => {
    render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-a" mask={mask} measurement={measurement} size="preview" />);
    expect(screen.getByRole('group', { name: COPY.group })).toBeTruthy();
    const swipe = screen.getByRole('button', { name: 'Swipe' }); fireEvent.click(swipe);
    const slider = screen.getByRole('slider', { name: COPY.swipe });
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuetext')).toContain(COPY.candidateSide);
    fireEvent.click(screen.getByRole('button', { name: 'Changes' }));
    expect(screen.getByText(COPY.changesLegend)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Protected Area' }));
    expect(screen.getByText(COPY.protectedLegend)).toBeTruthy();
  });

  it('reports Toggle selection with aria-pressed', () => {
    render(<GeneralImageCompareView source={source} candidate={candidate} candidateId="candidate-b" mask={null} measurement={measurement} size="preview" />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle' }));
    const toggle = screen.getByRole('button', { name: COPY.showingCandidate });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(toggle);
    expect(screen.getByRole('button', { name: COPY.showingSource }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByRole('button', { name: 'Protected Area' }).hasAttribute('disabled')).toBe(true);
  });
});
