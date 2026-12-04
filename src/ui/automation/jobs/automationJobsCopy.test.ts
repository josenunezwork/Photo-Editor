import { expect, it, vi } from 'vitest';
import { PROJECT_RUN_STATUS_COPY } from '@/ui/projects/projectRunStatusCopy';

it('reads paused Activity status without loading the optional Review controls', async () => {
  const loadReviewControls = vi.fn(() => { throw new Error('Review controls are not loaded'); });
  vi.resetModules();
  vi.doMock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy', loadReviewControls);
  try {
    const { ACTIVITY_COPY } = await import('./automationJobsCopy');
    expect(ACTIVITY_COPY.progress('paused', 'Catalogue')).toBe(PROJECT_RUN_STATUS_COPY.paused);
    expect(ACTIVITY_COPY.progress('paused', 'Catalogue', { completed: 4, total: 10 }))
      .toBe(`${PROJECT_RUN_STATUS_COPY.paused} · 4 of 10`);
    expect(loadReviewControls).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('@/ui/projects/project-methods-lazy/projectMethodRunControlCopy');
    vi.resetModules();
  }
});
