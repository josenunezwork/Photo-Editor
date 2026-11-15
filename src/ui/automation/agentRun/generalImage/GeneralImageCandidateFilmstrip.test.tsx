// @vitest-environment jsdom
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GeneralImageCandidateFilmstrip } from './GeneralImageCandidateFilmstrip';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
vi.mock('./useCandidateImageUrl', () => ({ useCandidateImageUrl: () => 'blob:photo' }));
const candidates = [1, 2, 3].map(index => ({ id: `candidate-${index}`, pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' } })) as GeneralImageCandidate[];
function Fixture() { const [selectedId, select] = useState('candidate-1'); return <GeneralImageCandidateFilmstrip candidates={candidates} selectedId={selectedId} busy={false} onSelect={select} canTryMore={false} />; }
describe('candidate filmstrip', () => {
  it('switches with arrows, number keys, focus and hover', () => {
    render(<Fixture />);
    const group = screen.getByRole('group', { name: COPY.filmstrip });
    const option = (index: number) => screen.getByRole('button', { name: COPY.option(index) });
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(option(2).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(group, { key: '3' });
    expect(option(3).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(option(1).getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerEnter(option(2));
    expect(option(2).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(option(1).getAttribute('aria-pressed')).toBe('true');
  });
  it('adds no chooser to the single-result flow', () => { const { container } = render(<GeneralImageCandidateFilmstrip candidates={candidates.slice(0, 1)} selectedId="candidate-1" busy={false} onSelect={vi.fn()} canTryMore={false} />); expect(container.childElementCount).toBe(0); });
});
