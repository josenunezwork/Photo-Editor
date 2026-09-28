// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, type RefCallback } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import {
  useFocusHandoffs,
  type FocusHandoffScheduler,
} from '@/ui/automation/agentRun/workspace/focusHandoff';
import { useAgentRunDecisionDepartureFocus } from './useAgentRunDecisionDepartureFocus';

afterEach(cleanup);

function Harness({
  onFrame,
  onRegionRef,
  visible,
}: {
  readonly onFrame: FocusHandoffScheduler;
  readonly onRegionRef?: (ref: RefCallback<HTMLElement>) => void;
  readonly visible: boolean;
}) {
  const focus = useFocusHandoffs<'streamHeading'>(onFrame);
  const decisionRegionRef = useAgentRunDecisionDepartureFocus({
    focus,
    streamHeading: 'streamHeading',
    visible,
  });
  useEffect(() => { onRegionRef?.(decisionRegionRef); }, [decisionRegionRef, onRegionRef]);

  return (
    <div>
      <h2 ref={focus.bind('streamHeading')} tabIndex={-1}>Watch</h2>
      <button type="button">Outside</button>
      {visible ? (
        <section ref={decisionRegionRef}>
          <h2 tabIndex={-1}>Decide</h2>
          <button type="button">Decision</button>
        </section>
      ) : null}
    </div>
  );
}

function flush(frames: readonly (() => void)[]) {
  act(() => { frames.forEach((frame) => frame()); });
}

describe('useAgentRunDecisionDepartureFocus', () => {
  it('keeps its section ref stable through an ordinary rerender', () => {
    const frames: (() => void)[] = [];
    const refs: RefCallback<HTMLElement>[] = [];
    const onRegionRef = (ref: RefCallback<HTMLElement>) => refs.push(ref);
    const view = render(
      <Harness onFrame={(frame) => frames.push(frame)} onRegionRef={onRegionRef} visible />,
    );

    view.rerender(
      <Harness onFrame={(frame) => frames.push(frame)} onRegionRef={onRegionRef} visible />,
    );

    expect(refs).toHaveLength(1);
  });

  it('hands focus from a disappearing Decide heading to Watch', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    const decisionHeading = screen.getByRole('heading', { name: 'Decide' });
    decisionHeading.focus();

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    expect(document.activeElement).toBe(decisionHeading);

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible={false} />);
    flush(frames);

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Watch' }));
  });

  it('leaves focus outside Decide alone', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible={false} />);
    flush(frames);

    expect(document.activeElement).toBe(outside);
  });

  it('does not hand focus over after Decide loses focus to the document', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    const decision = screen.getByRole('button', { name: 'Decision' });
    decision.focus();
    decision.blur();

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible={false} />);
    flush(frames);

    expect(document.activeElement).toBe(document.body);
  });

  it('does not steal a newer connected focus target', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    screen.getByRole('button', { name: 'Decision' }).focus();

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible={false} />);
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();
    flush(frames);

    expect(document.activeElement).toBe(outside);
  });

  it('cancels the handoff when the workspace unmounts', () => {
    const frames: (() => void)[] = [];
    const view = render(<Harness onFrame={(frame) => frames.push(frame)} visible />);
    screen.getByRole('button', { name: 'Decision' }).focus();

    view.rerender(<Harness onFrame={(frame) => frames.push(frame)} visible={false} />);
    view.unmount();
    flush(frames);

    expect(document.activeElement).toBe(document.body);
  });
});
