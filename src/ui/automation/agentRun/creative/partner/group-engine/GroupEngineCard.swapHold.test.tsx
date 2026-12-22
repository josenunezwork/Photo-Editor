// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GroupEngineCardView } from '@/lib/automation/project/groupEngine';
import { GroupEngineCard } from './GroupEngineCard';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const pass = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const members = ['Dark mug', 'Blue mug', 'Red mug'].map((name, index) => ({ refId: `ref-${index}`, tileId: `tile-${index}`, name, thumbUrl: null }));
const view = (overrides: Partial<GroupEngineCardView>): GroupEngineCardView => ({
  phase: 'offered', words: 'remove the price sticker', members, recipients: 'openai', sharePreviews: true, wholePhotos: true,
  mostMicros: 1_400_000, limitMicros: 1_400_000, refusal: null, first: { ...members[0]!, resultUrl: 'blob:first', shown: true },
  cameBack: 0, failed: 0, stoppedWithEngine: 0, notSent: 2, spentMicros: null, stop: null, ...overrides,
});
const spies = () => ({ onApprove: vi.fn(), onRelease: vi.fn(), onFirstShown: vi.fn(), onStop: vi.fn(), onNotNow: vi.fn(), onOpenFirst: vi.fn(), onOpenEngine: vi.fn() });

it('a double click on Try It does not stop the run it started, and a late Stop does not send the other photos', () => {
  const spy = spies();
  const card = (shown: GroupEngineCardView) => <GroupEngineCard view={shown} {...spy} />;
  const rendered = render(card(view({ notSent: 3, first: null })));
  fireEvent.click(screen.getByRole('button', { name: 'Try It on 3' }));
  expect(spy.onApprove).toHaveBeenCalledTimes(1);

  rendered.rerender(card(view({ phase: 'first-sending', first: null })));
  const stop = screen.getByRole('button', { name: 'Stop' });
  pass(100);
  fireEvent.click(stop);
  expect(spy.onStop).not.toHaveBeenCalled();
  pass(700);
  fireEvent.click(stop);
  expect(spy.onStop).toHaveBeenCalledTimes(1);

  rendered.rerender(card(view({ phase: 'first-shown', cameBack: 1 })));
  const release = screen.getByRole('button', { name: 'Send the Other 2' });
  pass(100);
  expect(release.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(release);
  expect(spy.onRelease).not.toHaveBeenCalled();
  pass(700);
  expect(release.getAttribute('aria-disabled')).toBeNull();
  fireEvent.click(release);
  expect(spy.onRelease).toHaveBeenCalledTimes(1);
});
