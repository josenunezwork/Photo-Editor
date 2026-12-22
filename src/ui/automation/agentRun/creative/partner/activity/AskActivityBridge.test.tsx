// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskActivityBridge } from './AskActivityBridge';
import { projectPausedEngineActivity } from './activityProjection';
afterEach(cleanup);
const handlers = () => ({ onOpenAssignment: vi.fn(), onStopAssignment: vi.fn(), onOpenSavedSeries: vi.fn(), onOpenLiveSeries: vi.fn(() => true), onOpenPausedEngine: vi.fn() });
describe('Ask Activity paused engine request', () => {
  it('lists a paused engine request and opens it only through its own Open Request', () => {
    const on = handlers();
    const paused = projectPausedEngineActivity({ goal: 'Replace the sign', status: 'Paused. The time limit keeps running.', spend: null }, 1);
    render(<AskActivityBridge assignment={null} pausedEngine={paused} savedSeries={[]} savedReadState="ready" {...on} />);
    expect(screen.getByText('Paused. The time limit keeps running.')).toBeTruthy();
    expect(on.onOpenPausedEngine).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open Request Replace the sign' }));
    expect(on.onOpenPausedEngine).toHaveBeenCalledTimes(1);
    expect(on.onOpenAssignment).not.toHaveBeenCalled(); expect(on.onOpenSavedSeries).not.toHaveBeenCalled(); expect(on.onOpenLiveSeries).not.toHaveBeenCalled();
  });
  it('shows no paused card when nothing is paused', () => {
    render(<AskActivityBridge assignment={null} savedSeries={[]} savedReadState="ready" {...handlers()} />);
    expect(screen.queryByRole('button', { name: /^Open Request/ })).toBeNull();
  });
});
