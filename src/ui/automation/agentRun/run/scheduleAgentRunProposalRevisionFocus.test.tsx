// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useFocusHandoffs,
  type FocusHandoffScheduler,
} from '@/ui/automation/agentRun/workspace/focusHandoff';
import { scheduleAgentRunProposalRevisionFocus } from './scheduleAgentRunProposalRevisionFocus';

afterEach(cleanup);

function Harness({
  eligible,
  layerOrigin = false,
  onFrame,
  schedule,
  showOrigin = true,
}: {
  readonly eligible: () => boolean;
  readonly layerOrigin?: boolean;
  readonly onFrame: FocusHandoffScheduler;
  readonly schedule: boolean;
  readonly showOrigin?: boolean;
}) {
  const focus = useFocusHandoffs<'goalInput'>(onFrame);
  useEffect(() => {
    if (!schedule) return;
    scheduleAgentRunProposalRevisionFocus({ eligible, focus, goalInput: 'goalInput' });
  }, [eligible, focus, schedule]);
  return (
    <div>
      <textarea ref={focus.bind('goalInput')} aria-label="Goal" />
      {showOrigin ? <button type="button">Origin</button> : null}
      {layerOrigin ? (
        <div data-gimpshop-focus-layer="true" data-state="open">
          <button type="button">Layer origin</button>
        </div>
      ) : null}
      <button type="button">Outside</button>
    </div>
  );
}

function flush(frames: readonly (() => void)[]) {
  act(() => { frames.forEach((frame) => frame()); });
}

describe('scheduleAgentRunProposalRevisionFocus', () => {
  it('returns an accepted revision gesture to the goal and reveals it at the start', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule={false} />);
    const origin = screen.getByRole('button', { name: 'Origin' });
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    const scrollIntoView = vi.fn();
    Object.defineProperty(goal, 'scrollIntoView', { value: scrollIntoView });
    origin.focus();

    view.rerender(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule />);
    flush(frames);

    expect(document.activeElement).toBe(goal);
    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
  });

  it('keeps newer connected and portal focus owners in charge', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule={false} />);
    screen.getByRole('button', { name: 'Origin' }).focus();
    view.rerender(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule />);
    const portal = document.body.appendChild(document.createElement('button'));
    portal.textContent = 'Portal';
    portal.focus();
    flush(frames);

    expect(document.activeElement).toBe(portal);
    portal.remove();
  });

  it('lets the focus registry preserve an open focus layer that still owns the origin', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness eligible={() => true} layerOrigin onFrame={(frame) => frames.push(frame)} schedule={false} />);
    const layerOrigin = screen.getByRole('button', { name: 'Layer origin' });
    layerOrigin.focus();

    view.rerender(<Harness eligible={() => true} layerOrigin onFrame={(frame) => frames.push(frame)} schedule />);
    flush(frames);

    expect(document.activeElement).toBe(layerOrigin);
  });

  it('returns to the goal when the original control disappears', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule={false} />);
    screen.getByRole('button', { name: 'Origin' }).focus();

    view.rerender(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule showOrigin={false} />);
    flush(frames);

    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Goal' }));
  });

  it('does nothing when settlement loses or the workspace unmounts', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness eligible={() => false} onFrame={(frame) => frames.push(frame)} schedule={false} />);
    screen.getByRole('button', { name: 'Origin' }).focus();
    view.rerender(<Harness eligible={() => false} onFrame={(frame) => frames.push(frame)} schedule />);
    flush(frames);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Origin' }));

    view.rerender(<Harness eligible={() => true} onFrame={(frame) => frames.push(frame)} schedule />);
    view.unmount();
    flush(frames);
    expect(document.activeElement).toBe(document.body);
  });
});
