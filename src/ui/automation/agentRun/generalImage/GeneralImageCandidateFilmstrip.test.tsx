// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GeneralImageCandidateFilmstrip, GeneralImageCandidateNotes } from './GeneralImageCandidateFilmstrip';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
vi.mock('./useCandidateImageUrl', () => ({ useCandidateImageUrl: () => 'blob:photo' }));
const candidates = [1, 2, 3].map(index => ({ id: `candidate-${index}`, pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' } })) as GeneralImageCandidate[];
function Fixture() { const [selectedId, select] = useState('candidate-1'); return <GeneralImageCandidateFilmstrip candidates={candidates} selectedId={selectedId} busy={false} onSelect={select} />; }
afterEach(() => { cleanup(); localStorage.clear(); });
describe('candidate filmstrip', () => {
  it('shows the keyboard hint once per device and leaves notes out of compact canvas controls', () => {
    const first = render(<GeneralImageCandidateNotes />);
    expect(screen.getByText(COPY.keys)).toBeTruthy();
    first.unmount();
    const second = render(<GeneralImageCandidateNotes />);
    expect(screen.queryByText(COPY.keys)).toBeNull();
    second.unmount();
    render(<GeneralImageCandidateFilmstrip compact candidates={candidates} selectedId="candidate-1" busy={false} onSelect={vi.fn()} />);
    expect(screen.queryByText(COPY.keys)).toBeNull();
  });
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
  it('adds no chooser to the single-result flow', () => { const { container } = render(<GeneralImageCandidateFilmstrip candidates={candidates.slice(0, 1)} selectedId="candidate-1" busy={false} onSelect={vi.fn()} />); expect(container.childElementCount).toBe(0); });
});

it('preserves option numbers and number-key selection when the middle option failed', () => {
  const select = vi.fn();
  render(<GeneralImageCandidateFilmstrip candidates={[{ ...candidates[0]!, humanOptionNumber: 1 }, { ...candidates[2]!, humanOptionNumber: 3 }]} selectedId="candidate-1" busy={false} onSelect={select} />);
  expect(screen.queryByRole('button', { name: COPY.option(2) })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.option(3) })).toBeTruthy();
  fireEvent.keyDown(screen.getByRole('group', { name: COPY.filmstrip }), { key: '3' });
  expect(select).toHaveBeenCalledWith('candidate-3');
});

it('offers only the existing options: no paid try-more control or hold', () => {
  const { container } = render(<GeneralImageCandidateFilmstrip candidates={candidates} selectedId="candidate-1" busy={false} onSelect={vi.fn()} />);
  expect(screen.getAllByRole('button').map(button => button.getAttribute('aria-label'))).toEqual([COPY.option(1), COPY.option(2), COPY.option(3)]);
  expect(container.querySelector('[data-general-image-paid-hold]')).toBeNull();
});
