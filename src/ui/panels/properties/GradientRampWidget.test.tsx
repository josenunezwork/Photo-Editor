// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GradientRamp } from '@/model/AdjustmentNode';

import { GradientRampWidget } from './GradientRampWidget';
import { gradientStopAddLimitReason, gradientStopRemoveMinimumReason } from './gradientRampWidgetCopy';

function ramp(count: number): GradientRamp {
  return {
    stops: Array.from({ length: count }, (_, index) => ({
      id: `stop-${index}`,
      offset: count === 2 ? [0.25, 1][index]! : index / (count - 1),
      color: '#336699',
      opacity: index === 0 ? 0.4 : 1,
    })),
  };
}

function renderWidget(value: GradientRamp) {
  const onSet = vi.fn<(next: GradientRamp) => void>();
  render(<GradientRampWidget createGesture={() => null} onSet={onSet} ramp={value} />);
  return onSet;
}

/** A parent that stores what the widget writes, as ParamControl's store does. */
function StatefulWidget({ initial }: { initial: GradientRamp }) {
  const [value, setValue] = useState(initial);
  return <GradientRampWidget createGesture={() => null} onSet={setValue} ramp={value} />;
}

afterEach(cleanup);

describe('GradientRampWidget', () => {
  it('shows position and opacity as percent with a column header', () => {
    renderWidget(ramp(2));
    expect((screen.getByLabelText('Gradient stop 1 position') as HTMLInputElement).value).toBe('25');
    expect((screen.getByLabelText('Gradient stop 1 opacity') as HTMLInputElement).value).toBe('40');
    expect((screen.getByLabelText('Gradient stop 2 position') as HTMLInputElement).value).toBe('100');
    expect(screen.getByText('Color')).toBeTruthy();
    expect(screen.getByText('Position')).toBeTruthy();
    expect(screen.getByText('Opacity')).toBeTruthy();
    expect(screen.getAllByText('%').length).toBe(4);
  });

  it('stores typed percent as 0-1', () => {
    const onSet = renderWidget(ramp(2));
    const position = screen.getByLabelText('Gradient stop 1 position');
    fireEvent.change(position, { target: { value: '50' } });
    fireEvent.blur(position);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.find((stop) => stop.id === 'stop-0')?.offset).toBe(0.5);

    const opacity = screen.getByLabelText('Gradient stop 2 opacity');
    fireEvent.change(opacity, { target: { value: '30' } });
    fireEvent.blur(opacity);
    expect(onSet).toHaveBeenCalledTimes(2);
    expect(onSet.mock.calls[1]![0].stops.find((stop) => stop.id === 'stop-1')?.opacity).toBeCloseTo(0.3, 10);
  });

  it('keeps Remove reachable at two stops and explains why it is unavailable', async () => {
    const onSet = renderWidget(ramp(2));
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 1' });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    expect(remove.tabIndex).toBe(0);
    fireEvent.click(remove);
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.focus(remove);
    expect((await screen.findByRole('tooltip')).textContent).toContain(gradientStopRemoveMinimumReason);
    expect(gradientStopRemoveMinimumReason).toBe('A gradient needs at least 2 stops');
  });

  it('removes a stop when more than two remain', () => {
    const onSet = renderWidget(ramp(3));
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 2' });
    expect(remove.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(remove);
    expect(onSet.mock.calls[0]![0].stops.map((stop) => stop.id)).toEqual(['stop-0', 'stop-2']);
  });

  it('explains why Add Stop is unavailable at 32 stops', async () => {
    const onSet = renderWidget(ramp(32));
    const add = screen.getByRole('button', { name: 'Add Stop' });
    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.tabIndex).toBe(0);
    fireEvent.click(add);
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.focus(add);
    expect((await screen.findByRole('tooltip')).textContent).toContain(gradientStopAddLimitReason);
    expect(gradientStopAddLimitReason).toBe('32 stops is the most a gradient can have');
  });

  it('writes a stop colour once when the pick settles, not per picker tick', () => {
    const onSet = renderWidget(ramp(2));
    const color = screen.getByRole('button', { name: 'Gradient stop 1 color' });
    fireEvent.click(color);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    for (const value of ['#110000', '#220000', '#330000']) { fireEvent.change(hex, { target: { value } }); fireEvent.keyDown(hex, { key: 'Enter' }); }
    expect(onSet).not.toHaveBeenCalled();
    fireEvent.click(color);
    expect(onSet).toHaveBeenCalledTimes(1);
    expect(onSet.mock.calls[0]![0].stops.find((stop) => stop.id === 'stop-0')?.color).toBe('#330000');
  });

  it('keeps focus on a remaining Remove button after removing a stop', () => {
    render(<StatefulWidget initial={ramp(4)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 3' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(screen.getAllByRole('button', { name: /^Remove gradient stop/ }).length).toBe(3);
    expect(document.activeElement).not.toBe(document.body);
    // The previous stop (now stop 2) takes focus.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove gradient stop 2' }));
  });

  it('moves focus to the next stop when the first stop is removed', () => {
    render(<StatefulWidget initial={ramp(4)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 1' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove gradient stop 1' }));
    expect(document.activeElement?.getAttribute('data-gradient-stop-id')).toBe('stop-1');
  });

  it('moves focus to Add Stop when the remaining Remove buttons become unavailable', () => {
    render(<StatefulWidget initial={ramp(3)} />);
    const remove = screen.getByRole('button', { name: 'Remove gradient stop 2' });
    remove.focus();
    act(() => { fireEvent.click(remove); });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add Stop' }));
  });

  it('keeps focus on Add Stop when it reaches the stop limit', () => {
    render(<StatefulWidget initial={ramp(31)} />);
    const add = screen.getByRole('button', { name: 'Add Stop' });
    expect(add.getAttribute('aria-disabled')).toBeNull();
    add.focus();
    act(() => { fireEvent.click(add); });
    expect(screen.getAllByRole('button', { name: /^Remove gradient stop/ }).length).toBe(32);
    expect(document.activeElement).toBe(add);
    expect(add.isConnected).toBe(true);
    expect(add.getAttribute('aria-disabled')).toBe('true');
  });
});
