// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityPanel } from './ActivityPanel';
import { ACTIVITY_COPY as COPY } from './activityCopy';
import { projectPausedEngineActivity, type ActivityCardView } from './activityProjection';
afterEach(cleanup);
function card(section: ActivityCardView['section']): ActivityCardView {
  return { key: section, review: { kind: 'job', id: section }, section, title: section, project: 'Portraits', direction: null, updatedAt: 1,
    origin: 'metadata', status: COPY.unknown, progress: null, detail: null, partial: false, snapshotsAvailable: false, canStop: false };
}
describe('Activity controlled navigation', () => {
  it('shows attention first and preserves every card without running work on mount', () => {
    const onOpenReview = vi.fn(); const onStop = vi.fn();
    render(<ActivityPanel cards={['completed', 'parked', 'current', 'attention'].map(section => card(section as ActivityCardView['section']))} onOpenReview={onOpenReview} onStop={onStop} />);
    expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual([`${COPY.attention} (1)`, `${COPY.current} (1)`, `${COPY.parked} (1)`, `${COPY.completed} (1)`]);
    expect(screen.getAllByRole('article')).toHaveLength(4);
    expect(onOpenReview).not.toHaveBeenCalled(); expect(onStop).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getAllByRole('article')[0]!).getByRole('button', { name: new RegExp(`^${COPY.openReview} attention$`) }));
    expect(onOpenReview).toHaveBeenCalledWith({ kind: 'job', id: 'attention' });
    expect(screen.queryByRole('button', { name: new RegExp(`^${COPY.stop} (attention|current|parked|completed)$`) })).toBeNull();
    expect(screen.queryByText(COPY.history)).toBeNull();
  });
  it('keeps a card short: two-line title with the full text in its tooltip, status and progress on one line, no session line', () => {
    const long = 'Make every photo in this catalogue sit on a clean white background with soft shadows and even margins';
    render(<ActivityPanel cards={[{ ...card('current'), origin: 'live', title: long, status: COPY.draft, progress: '3 of 12 photos done', partial: true }]} onOpenReview={vi.fn()} />);
    const title = screen.getByRole('heading', { level: 4 });
    expect(title.className).toContain('line-clamp-2');
    expect(title.getAttribute('title')).toBe(long);
    expect(screen.getByText(`${COPY.draft} · 3 of 12 photos done`)).toBeTruthy();
    expect(screen.queryByText('In this session')).toBeNull();
    expect(screen.getByText(COPY.partial)).toBeTruthy();
  });
  it('shows a paused engine request as Needs You with its sentence, its spend line and one Open Request button', () => {
    const onOpenReview = vi.fn(); const onStop = vi.fn();
    const paused = projectPausedEngineActivity({ goal: 'Replace the sign', status: 'Paused. The time limit keeps running.', spend: '$0.13 image generation · 1 try used' }, 2);
    render(<ActivityPanel cards={[card('completed'), paused]} onOpenReview={onOpenReview} onStop={onStop} />);
    const article = screen.getAllByRole('article')[0]!;
    expect(screen.getAllByRole('heading', { level: 3 })[0]!.textContent).toBe(`${COPY.attention} (1)`);
    expect(within(article).getByText('Paused. The time limit keeps running.')).toBeTruthy();
    expect(within(article).getByText('$0.13 image generation · 1 try used').getAttribute('data-activity-spend')).toBe('true');
    expect(within(article).getAllByRole('button').map(button => button.textContent)).toEqual(['Open Request']);
    expect(within(article).queryByText(COPY.snapshotsUnavailable)).toBeNull();
    fireEvent.click(within(article).getByRole('button', { name: 'Open Request Replace the sign' }));
    expect(onOpenReview).toHaveBeenCalledWith({ kind: 'engine', id: 'paused' });
    expect(onStop).not.toHaveBeenCalled();
    // A card with no spend sentence on its own result gets no money line.
    expect(screen.getAllByRole('article')[1]!.querySelector('[data-activity-spend]')).toBeNull();
  });
  it('still says From earlier for work from an earlier session', () => {
    render(<ActivityPanel cards={[card('completed')]} onOpenReview={vi.fn()} />);
    expect(screen.getByText('From earlier')).toBeTruthy();
  });
  it('drops its own title and inset inside Ask, which already shows the Activity heading', () => {
    const rendered = render(<ActivityPanel embedded cards={[card('parked')]} onOpenReview={vi.fn()} />);
    const title = screen.getByRole('heading', { level: 2, name: COPY.title });
    expect(title.className).toBe('sr-only');
    expect(title.closest('section')!.className).not.toContain('p-3');
    rendered.rerender(<ActivityPanel cards={[card('parked')]} onOpenReview={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 2, name: COPY.title }).className).not.toContain('sr-only');
    expect(screen.getByRole('heading', { level: 2, name: COPY.title }).closest('section')!.className).toContain('p-3');
  });
  it('offers Stop only with an explicit live action and preserves an honest empty state', () => {
    const onStop = vi.fn();
    const rendered = render(<ActivityPanel cards={[{ ...card('current'), origin: 'live', canStop: true }]} onOpenReview={vi.fn()} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${COPY.stop} current$`) }));
    expect(onStop).toHaveBeenCalledWith({ kind: 'job', id: 'current' });
    rendered.rerender(<ActivityPanel cards={[]} onOpenReview={vi.fn()} />);
    expect(screen.getByText(COPY.empty)).toBeTruthy();
    // The explanation sits directly above the empty line and only when there is nothing to show.
    expect(screen.getByText(COPY.history).nextElementSibling?.contains(screen.getByText(COPY.empty))).toBe(true);
  });
});
