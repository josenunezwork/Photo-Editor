// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GeneralImageCandidateFilmstrip, GeneralImageCandidateNotes, GeneralImageTriesStrip } from './GeneralImageCandidateFilmstrip';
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

describe('tries strip while a run is active', () => {
  const copy = { tries: 'Tries', drafting: 'Drafting…', label: (number: number, state: string) => `Try ${String(number)} · ${state}`, state: { checking: 'Checking', flagged: 'Flagged', passed: 'Passed' } };
  it('shows a single try with its state, the flagged reason as a muted line and a pulsing slot for the draft in progress', () => {
    const onSelect = vi.fn();
    const states = new Map([['candidate-1', { state: 'flagged' as const, reason: 'Area 2 shows a coloured edge' }]]);
    const { container } = render(<GeneralImageTriesStrip candidates={candidates.slice(0, 1)} states={states} drafting selectedId={null} busy={false} onSelect={onSelect} copy={copy} />);
    expect(container.querySelector('[data-general-image-try="flagged"]')).toBeTruthy();
    expect(container.querySelector('[data-general-image-try="drafting"]')).toBeTruthy();
    expect(container.querySelector('[data-general-image-try-reason]')?.textContent).toBe('Area 2 shows a coloured edge');
    fireEvent.click(screen.getByRole('button', { name: 'Try 1 · Flagged' }));
    expect(onSelect).toHaveBeenCalledWith('candidate-1');
  });
  it('shows nothing before the first draft is being made', () => {
    const { container } = render(<GeneralImageTriesStrip candidates={[]} states={new Map()} drafting={false} selectedId={null} busy={false} onSelect={vi.fn()} copy={copy} />);
    expect(container.textContent).toBe('');
  });
});

describe('tries strip motion and selection', () => {
  const copy = { tries: 'Tries', drafting: 'Drafting…', label: (number: number, state: string) => `Try ${String(number)} · ${state}`, state: { checking: 'Checking', flagged: 'Flagged', passed: 'Passed' } };
  const media = (reduce: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  const mount = (selectedId: string | null) => render(<GeneralImageTriesStrip candidates={candidates.slice(0, 2)} states={new Map()} drafting selectedId={selectedId} busy={false} onSelect={vi.fn()} copy={copy} />);
  afterEach(() => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; });

  it('waits with a shimmering frame and animates new tries in', () => {
    media(false);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    const { container } = mount('candidate-1');
    expect(container.querySelector('[data-general-image-drafting-slot="shimmer"] animateTransform')).toBeTruthy();
    expect(container.querySelector('[data-general-image-drafting-slot] animate')).toBeNull();
    expect(animate).toHaveBeenCalledTimes(4);
  });
  it('is still under reduced motion: no sheen, no arrival animation', () => {
    media(true);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    const { container } = mount('candidate-1');
    expect(container.querySelector('[data-general-image-drafting-slot="still"]')).toBeTruthy();
    expect(container.querySelector('animateTransform')).toBeNull();
    expect(animate).not.toHaveBeenCalled();
  });
  it('marks the selected try with an Ask ring and a check, and only that one', () => {
    media(false);
    const { container } = mount('candidate-2');
    const [first, second] = screen.getAllByRole('button');
    expect(second!.className).toContain('border-ask');
    expect(second!.querySelector('[data-general-image-selected-check]')).toBeTruthy();
    expect(first!.className).not.toContain('border-ask');
    expect(container.querySelectorAll('[data-general-image-selected-check]').length).toBe(1);
  });
});
