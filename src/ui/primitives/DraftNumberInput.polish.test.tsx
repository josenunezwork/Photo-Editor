// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DraftNumberInput } from './DraftNumberInput';
import { NumberInput } from './NumberInput';

function Field({ math, max, min, onCommit, onEnterCommit, start, step, unit }: {
  math?: boolean; max?: number; min?: number; onCommit: (value: number) => void; onEnterCommit?: (value: number) => void;
  start: number; step?: number; unit?: string;
}) {
  const [value, setValue] = useState(start);
  return (
    <DraftNumberInput
      label="Width"
      math={math}
      max={max}
      min={min}
      onCommit={(next) => { onCommit(next); setValue(next); }}
      onEnterCommit={onEnterCommit}
      step={step}
      unit={unit}
      value={value}
    />
  );
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('arrow-key modifiers', () => {
  it('Shift steps 10x and Alt 0.1x, and the whole run is one commit on blur', () => {
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
    expect(input.value).toBe('60');
    fireEvent.keyDown(input, { altKey: true, key: 'ArrowUp' });
    expect(input.value).toBe('60.1');
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    expect(input.value).toBe('50.1');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(50.1);
  });

  it('stays inside min and max and uses the field step', () => {
    const onCommit = vi.fn();
    render(<Field max={100} min={0} onCommit={onCommit} start={95} step={5} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
    expect(input.value).toBe('100');
    fireEvent.keyDown(input, { key: 'ArrowDown', shiftKey: true });
    expect(input.value).toBe('50');
  });

  it('leaves a disabled field inert', () => {
    const onCommit = vi.fn();
    render(<DraftNumberInput disabled label="Width" onCommit={onCommit} value={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;

    fireEvent.keyDown(input, { key: 'ArrowUp', shiftKey: true });
    expect(input.value).toBe('50');
  });
});

describe('select all on focus', () => {
  it('selects the whole figure when the field takes focus', () => {
    const select = vi.spyOn(HTMLInputElement.prototype, 'select');
    render(<Field onCommit={vi.fn()} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' });

    input.focus();
    expect(select).toHaveBeenCalledTimes(1);
    select.mockRestore();
  });
});

describe('Enter', () => {
  it('commits and keeps focus on the field', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(<Field onCommit={onCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;

    await user.click(input);
    fireEvent.change(input, { target: { value: '75' } });
    await user.keyboard('{Enter}');

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(75);
    expect(document.activeElement).toBe(input);
    // Leaving afterwards does not commit a second time.
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe('arithmetic in a math field', () => {
  it('types as text but keeps the spinbutton role', () => {
    render(<Field math onCommit={vi.fn()} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    expect(input.type).toBe('text');
    expect(input.inputMode).toBe('decimal');
  });

  it.each([
    ['120+15', 135],
    ['*2', 100],
    ['/2', 25],
    ['+10', 60],
  ])('commits %s once as %d', (typed, expected) => {
    const onCommit = vi.fn();
    render(<Field math onCommit={onCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: typed } });
    fireEvent.blur(input);

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(expected);
    expect(input.value).toBe(String(expected));
  });

  it('commits nothing for text that is not arithmetic', () => {
    const onCommit = vi.fn();
    render(<Field math onCommit={onCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: 'alert(1)' } });
    fireEvent.blur(input);
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe('50');
  });

  it('clamps an evaluated result into min and max', () => {
    const onCommit = vi.fn();
    render(<Field math max={100} onCommit={onCommit} start={80} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: '*2' } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(100);
  });

  it('Enter on an expression reports the evaluated number', async () => {
    const onEnterCommit = vi.fn();
    render(<Field math onCommit={vi.fn()} onEnterCommit={onEnterCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();

    fireEvent.change(input, { target: { value: '*3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onEnterCommit).toHaveBeenCalledWith(150);
  });

  it('plain arrows step a text-typed field too', () => {
    render(<Field math onCommit={vi.fn()} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input.value).toBe('51');
  });
});

describe('unit suffix', () => {
  it('prints the unit outside the value, hidden from assistive tech', () => {
    render(<Field onCommit={vi.fn()} start={50} unit="px" />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    const unit = document.querySelector('[data-number-unit]') as HTMLElement;

    expect(unit.textContent).toBe('px');
    expect(unit.getAttribute('aria-hidden')).toBe('true');
    expect(input.value).toBe('50');
    expect(unit.contains(input)).toBe(false);
    // The field keeps clear of the unit: about 2 characters of unit plus its inset.
    expect(input.style.paddingRight).toBe('calc(1.9ch + 12px)');
  });

  it('adds no wrapper when there is no unit', () => {
    render(<NumberInput label="Width" onChange={vi.fn()} value={50} />);
    expect(document.querySelector('[data-number-unit]')).toBeNull();
  });
});

describe('label scrub', () => {
  function scrubbable() {
    const onCommit = vi.fn();
    render(<Field max={200} min={0} onCommit={onCommit} start={50} />);
    const input = screen.getByRole('spinbutton', { name: 'Width' }) as HTMLInputElement;
    const label = document.querySelector('[data-scrub-label]') as HTMLElement;
    Object.assign(label, { hasPointerCapture: () => false, releasePointerCapture: () => undefined, setPointerCapture: () => undefined });
    return { input, label, onCommit };
  }

  it('marks the field while a drag is changing it, and clears the mark when it ends', () => {
    const { input, label } = scrubbable();

    fireEvent.pointerDown(label, { button: 0, clientX: 100, pointerId: 1 });
    expect(input.hasAttribute('data-scrubbing')).toBe(false);
    fireEvent.pointerMove(label, { clientX: 140, pointerId: 1 });
    expect(input.hasAttribute('data-scrubbing')).toBe(true);
    expect(input.className).toContain('data-[scrubbing]:bg-accent-surface');
    fireEvent.pointerUp(label, { clientX: 140, pointerId: 1 });
    expect(input.hasAttribute('data-scrubbing')).toBe(false);
  });

  it('Escape during a drag restores the start value and commits nothing', () => {
    const { input, label, onCommit } = scrubbable();

    fireEvent.pointerDown(label, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(label, { clientX: 140, pointerId: 1 });
    expect(input.value).toBe('60');
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(label, { clientX: 140, pointerId: 1 });

    expect(input.value).toBe('50');
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.hasAttribute('data-scrubbing')).toBe(false);
  });

  it('a whole drag is one commit', () => {
    const { label, onCommit } = scrubbable();

    fireEvent.pointerDown(label, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(label, { clientX: 120, pointerId: 1 });
    fireEvent.pointerMove(label, { clientX: 140, pointerId: 1 });
    fireEvent.pointerUp(label, { clientX: 140, pointerId: 1 });
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(60);
  });
});
