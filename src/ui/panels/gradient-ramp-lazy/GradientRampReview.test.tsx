// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GradientRamp } from '@/model/AdjustmentNode';
import type { GradientRampApplyResult, GradientRampReviewOwner } from '@/ui/panels/properties/gradientRampReviewOwner';

import { GradientRampReview } from './GradientRampReview';
import { RAMP_EDITOR_COPY as COPY } from './gradientRampReviewCopy';

function ramp(count: number): GradientRamp {
  return { stops: Array.from({ length: count }, (_, index) => ({ id: `stop-${index}`, offset: index / (count - 1), color: '#336699', opacity: 1 })) };
}

const OWNER = { token: 'ramp-test' } as unknown as GradientRampReviewOwner;
const OUTCOME = 'Ramp applied.';

function Harness({ original, dispatch }: { readonly original: GradientRamp; readonly dispatch: () => GradientRampApplyResult }) {
  const [message, setMessage] = useState('');
  const [available, setAvailable] = useState(true);
  const opener = globalThis.document.createElement('button');
  return <GradientRampReview available={available} dispatch={() => {
    const result = dispatch();
    // Mirrors useGradientRampReview: the visit is consumed and the outcome becomes the message.
    setAvailable(false); setMessage(OUTCOME);
    return result;
  }} message={message} onClose={() => {}} onPresent={() => true} opener={new WeakRef(opener)} original={original} owner={OWNER} />;
}

function stopCount(): number {
  return screen.getAllByRole('button').filter((button) => /^Stop \d+$/.test(button.textContent ?? '')).length;
}

afterEach(cleanup);

describe('GradientRampReview focus', () => {
  it('keeps focus on Remove when it reaches the two-stop minimum and explains why', () => {
    render(<Harness dispatch={() => 'applied'} original={ramp(3)} />);
    const remove = screen.getByRole('button', { name: COPY.remove });
    act(() => remove.focus());
    fireEvent.click(remove);
    expect(stopCount()).toBe(2);
    expect(globalThis.document.activeElement).toBe(remove);
    expect(remove.hasAttribute('disabled')).toBe(false);
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    const reasonId = remove.getAttribute('aria-describedby');
    expect(reasonId).toBeTruthy();
    expect(globalThis.document.getElementById(reasonId!)?.textContent).toContain(COPY.limits);
    fireEvent.click(remove);
    expect(stopCount()).toBe(2);
    expect(globalThis.document.activeElement).toBe(remove);
    expect(screen.getByRole('status').textContent).toBe(COPY.limits);
  });

  it('keeps focus on Add when it reaches the thirty-two-stop maximum', () => {
    render(<Harness dispatch={() => 'applied'} original={ramp(31)} />);
    const add = screen.getByRole('button', { name: COPY.add });
    act(() => add.focus());
    fireEvent.click(add);
    expect(stopCount()).toBe(32);
    expect(globalThis.document.activeElement).toBe(add);
    expect(add.hasAttribute('disabled')).toBe(false);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.click(add);
    expect(stopCount()).toBe(32);
    expect(globalThis.document.activeElement).toBe(add);
  });

  it('moves focus to Cancel after Apply and shows the outcome', () => {
    const dispatch = vi.fn<() => GradientRampApplyResult>(() => 'applied');
    render(<Harness dispatch={dispatch} original={ramp(2)} />);
    const apply = screen.getByRole('button', { name: COPY.apply });
    act(() => apply.focus());
    fireEvent.click(apply);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: COPY.cancel }));
    expect(globalThis.document.activeElement).not.toBe(globalThis.document.body);
    expect(screen.getByRole('status').textContent).toBe(OUTCOME);
  });

  it('opens on the first stop, with no close tooltip over the dialog', () => {
    render(<Harness dispatch={() => 'applied'} original={ramp(2)} />);
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: new RegExp(`^${COPY.stopLabel(0)}$`) }));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('marks only the selected stop as pressed and keeps the stop rules in a disclosure', () => {
    render(<Harness dispatch={() => 'applied'} original={ramp(3)} />);
    const pressed = () => screen.getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent);
    expect(pressed()).toEqual([COPY.stopLabel(0)]);
    fireEvent.click(screen.getByRole('button', { name: COPY.stopLabel(2) }));
    expect(pressed()).toEqual([COPY.stopLabel(2)]);
    const summary = screen.getByText(COPY.rules);
    expect(summary.closest('details')?.textContent).toContain(COPY.limits);
    expect(summary.closest('details')?.hasAttribute('open')).toBe(false);
  });

  it('puts Cancel and Apply in one footer band outside the scrolling body', () => {
    render(<Harness dispatch={() => 'applied'} original={ramp(2)} />);
    const cancel = screen.getByRole('button', { name: COPY.cancel });
    expect(cancel.parentElement).toBe(screen.getByRole('button', { name: COPY.apply }).parentElement);
    expect(cancel.closest('[data-gradient-ramp-review]')).toBeNull();
  });
});

describe('GradientRampReview on the shared Dialog', () => {
  it('presents once and starts on the first stop', () => {
    const onPresent = vi.fn(() => true);
    render(<GradientRampReview available dispatch={() => 'applied'} message="" onClose={() => {}} onPresent={onPresent}
      opener={new WeakRef(globalThis.document.createElement('button'))} original={ramp(3)} owner={OWNER} />);
    expect(onPresent).toHaveBeenCalledTimes(1);
    expect(onPresent).toHaveBeenCalledWith(OWNER);
    expect(globalThis.document.activeElement).toBe(screen.getByRole('button', { name: 'Stop 1' }));
  });
});
