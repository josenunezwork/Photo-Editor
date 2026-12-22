// @vitest-environment jsdom
import { askSparkPath } from '@/ui/primitives/askSpark';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_TICK_PATH } from '@/ui/primitives/askSpark';
import type { GeneralImageCandidate } from '@/lib/automation/generalImage/types';
import { GeneralImageCandidateFilmstrip, GeneralImageCandidateNotes, GeneralImageTriesStrip } from './GeneralImageCandidateFilmstrip';
import { GENERAL_IMAGE_CANDIDATE_COPY as COPY } from './generalImageCandidateCopy';
import { GENERAL_IMAGE_PROGRESS_COPY as PROGRESS_COPY } from './generalImageSetupCopy';
vi.mock('./useCandidateImageUrl', () => ({ useCandidateImageUrl: () => 'blob:photo' }));
const candidates = [1, 2, 3].map(index => ({ id: `candidate-${index}`, pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' } })) as GeneralImageCandidate[];
function Fixture() { const [selectedId, select] = useState('candidate-1'); return <GeneralImageCandidateFilmstrip candidates={candidates} selectedId={selectedId} busy={false} onSelect={select} />; }
afterEach(() => { cleanup(); localStorage.clear(); });
describe('candidate filmstrip', () => {
  it('shows a standing key line in the strip and leaves it and the ring out of compact canvas controls', () => {
    const first = render(<GeneralImageCandidateNotes />);
    expect(first.container.querySelectorAll('kbd').length).toBe(4);
    first.unmount();
    const second = render(<GeneralImageCandidateNotes />);
    expect(second.container.querySelectorAll('kbd').length).toBe(4);
    second.unmount();
    const { container } = render(<GeneralImageCandidateFilmstrip compact candidates={candidates} selectedId="candidate-1" busy={false} onSelect={vi.fn()} />);
    expect(container.querySelector('kbd')).toBeNull();
    expect(container.querySelector('[data-general-image-ring]')).toBeNull();
    expect(container.querySelector('[data-glide-target]')).toBeNull();
    expect(screen.getAllByRole('button')[0]!.className).toContain('h-8 w-9');
  });
  it('sizes thumbnails at 64x48 and moves the ring target with the selection', () => {
    const { container } = render(<Fixture />);
    const group = screen.getByRole('group', { name: COPY.filmstrip });
    expect(screen.getByRole('button', { name: COPY.option(1) }).className).toContain('h-12 w-16');
    expect(container.querySelectorAll('[data-general-image-ring]').length).toBe(1);
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: COPY.option(2) }).getAttribute('data-glide-target')).toBe('candidate-2');
    expect(container.querySelectorAll('[data-general-image-selected-check]').length).toBe(1);
    expect(screen.getByRole('button', { name: COPY.option(2) }).querySelector('[data-general-image-selected-check]')).toBeTruthy();
    expect(container.querySelector('[data-general-image-selected-check] path')!.getAttribute('d')).toBe(ASK_TICK_PATH);
  });
  it('fills each thumbnail with the photo and keeps the number bottom right in both sizes', () => {
    for (const compact of [false, true]) {
      const { container, unmount } = render(<GeneralImageCandidateFilmstrip compact={compact} candidates={candidates} selectedId="candidate-1" busy={false} onSelect={vi.fn()} />);
      const first = container.querySelector('button')!;
      expect(first.querySelector('img')!.className).toContain('object-cover');
      expect(first.querySelector('img')!.className).not.toContain('object-contain');
      const number = [...first.querySelectorAll('span')].find(span => span.textContent === '1')!;
      expect(number.className).toContain('bottom-0 right-0');
      unmount();
    }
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

describe('draft arrival and sheen ids', () => {
  const media = (reduce: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  afterEach(() => { vi.unstubAllGlobals(); delete (HTMLElement.prototype as { animate?: unknown }).animate; });
  const strip = (count: number, selectedId = 'candidate-1') => <GeneralImageCandidateFilmstrip candidates={[...candidates, { ...candidates[0]!, id: 'candidate-4' }].slice(0, count)} selectedId={selectedId} busy={false} onSelect={vi.fn()} />;
  it('animates only a draft that was not there at mount', () => {
    media(false);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    const view = render(strip(3));
    expect(animate).not.toHaveBeenCalled();
    view.rerender(strip(4));
    expect(animate).toHaveBeenCalledTimes(1);
  });
  it('plays no arrival under reduced motion', () => {
    media(true);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    (HTMLElement.prototype as unknown as { animate: unknown }).animate = animate;
    const view = render(strip(3));
    view.rerender(strip(4));
    expect(animate).not.toHaveBeenCalled();
  });
  it('gives each drafting slot its own gradient id', () => {
    media(false);
    const copy = { tries: 'Tries', drafting: 'Drafting…', label: (n: number, s: string) => `${String(n)} ${s}`, state: { checking: 'C', flagged: 'F', passed: 'P' } };
    const { container } = render(<><GeneralImageTriesStrip candidates={[]} states={new Map()} drafting selectedId={null} busy={false} onSelect={vi.fn()} copy={copy} /><GeneralImageTriesStrip candidates={[]} states={new Map()} drafting selectedId={null} busy={false} onSelect={vi.fn()} copy={copy} /></>);
    const ids = [...container.querySelectorAll('linearGradient')].map(node => node.id);
    expect(ids.length).toBe(2);
    expect(new Set(ids).size).toBe(2);
  });
});

describe('tries strip while a run is active', () => {
  const copy = { tries: PROGRESS_COPY.tries, drafting: PROGRESS_COPY.tryDrafting, label: PROGRESS_COPY.tryLabel, state: { checking: PROGRESS_COPY.tryChecking, flagged: PROGRESS_COPY.tryFlagged, passed: PROGRESS_COPY.tryPassed } };
  it('shows a single try with its state, the flagged reason as a muted line and a pulsing slot for the draft in progress', () => {
    const onSelect = vi.fn();
    const states = new Map([['candidate-1', { state: 'flagged' as const, reason: 'Area 2 shows a coloured edge' }]]);
    const { container } = render(<GeneralImageTriesStrip candidates={candidates.slice(0, 1)} states={states} drafting selectedId={null} busy={false} onSelect={onSelect} copy={copy} />);
    expect(container.querySelector('[data-general-image-try="flagged"]')).toBeTruthy();
    expect(container.querySelector('[data-general-image-try="drafting"]')).toBeTruthy();
    expect(container.querySelector('[data-general-image-try-reason]')?.textContent).toBe('Area 2 shows a coloured edge');
    // The heading is said once: the section carries the name, the row inside it is no second group.
    expect(screen.getByRole('region', { name: 'Drafts' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Drafts' })).toBeNull();
    expect(container.querySelectorAll('[aria-label="Drafts"]')).toHaveLength(1);
    expect(container.querySelector('[data-general-image-try="drafting"]')!.textContent).toContain('Drafting');
    // The waiting slot's spark is Ask's own curved spark, not a straight-edged star.
    const spark = container.querySelector('[data-general-image-drafting-slot] path')!;
    expect([spark.getAttribute('d'), spark.getAttribute('fill')]).toEqual([askSparkPath(22, 18, 7), 'var(--ask)']);
    // The strip's visible noun, so Passed and Flagged say what they describe; the section's name already reads it aloud.
    const noun = container.querySelector('[data-general-image-tries="true"]')!.firstElementChild!;
    expect([noun.tagName, noun.textContent, noun.getAttribute('aria-hidden'), noun.className]).toEqual(['P', 'Drafts', 'true', 'text-[11px] leading-4 text-secondary']);
    fireEvent.click(screen.getByRole('button', { name: 'Draft 1 · Flagged' }));
    expect(onSelect).toHaveBeenCalledWith('candidate-1');
  });
  it('shows nothing before the first draft is being made', () => {
    const { container } = render(<GeneralImageTriesStrip candidates={[]} states={new Map()} drafting={false} selectedId={null} busy={false} onSelect={vi.fn()} copy={copy} />);
    expect(container.textContent).toBe('');
  });
});

describe('tries strip motion and selection', () => {
  const copy = { tries: PROGRESS_COPY.tries, drafting: PROGRESS_COPY.tryDrafting, label: PROGRESS_COPY.tryLabel, state: { checking: PROGRESS_COPY.tryChecking, flagged: PROGRESS_COPY.tryFlagged, passed: PROGRESS_COPY.tryPassed } };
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
  it.each([[false, 'smooth'], [true, 'auto']] as const)('brings a new draft into view along the strip (reduced motion: %s)', (reduce, behavior) => {
    media(reduce);
    const scrollTo = vi.fn();
    const width = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(500);
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: scrollTo, configurable: true, writable: true });
    try {
      const strip = (count: number, selectedId: string) => <GeneralImageTriesStrip candidates={candidates.slice(0, count)} states={new Map()} drafting={false} selectedId={selectedId} busy={false} onSelect={vi.fn()} copy={copy} />;
      const view = render(strip(2, 'candidate-2'));
      scrollTo.mockClear();
      view.rerender(strip(2, 'candidate-1'));
      expect(scrollTo).not.toHaveBeenCalled();
      view.rerender(strip(3, 'candidate-1'));
      expect(scrollTo.mock.calls).toEqual([[{ left: 500, behavior }]]);
    } finally { width.mockRestore(); delete (HTMLElement.prototype as { scrollTo?: unknown }).scrollTo; }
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
