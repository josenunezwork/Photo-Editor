// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from './Tooltip';
import { TOGGLE_GROUP_PILL_CLASS, ToggleGroup, type ToggleGroupItem } from './ToggleGroup';

afterEach(cleanup);

const ITEMS: ToggleGroupItem[] = [
  { label: 'Fit', value: 'fit' },
  { label: 'Fill', value: 'fill' },
  { disabled: true, label: 'Stretch', value: 'stretch' },
  { label: 'Tile', value: 'tile' },
];

function Harness({ items = ITEMS, onChange }: { items?: ToggleGroupItem[]; onChange?: (value: string) => void }) {
  const [value, setValue] = useState('fit');
  return (
    <TooltipProvider>
      <ToggleGroup
        items={items}
        label="Scaling"
        onValueChange={(next) => { onChange?.(next); setValue(next); }}
        value={value}
      />
    </TooltipProvider>
  );
}

function radio(name: RegExp | string) {
  return screen.getByRole('radio', { name });
}

describe('ToggleGroup segmented behaviour', () => {
  it('moves the selection with the arrow keys, skipping unavailable segments and wrapping', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    radio('Fit').focus();
    fireEvent.keyDown(radio('Fit'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('fill');
    expect(document.activeElement).toBe(radio('Fill'));
    fireEvent.keyDown(radio('Fill'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('tile');
    fireEvent.keyDown(radio('Tile'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('fit');
    fireEvent.keyDown(radio('Fit'), { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith('tile');
    fireEvent.keyDown(radio('Tile'), { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith('fit');
    fireEvent.keyDown(radio('Fit'), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith('tile');
    // One selection per key press: nothing else committed.
    expect(onChange).toHaveBeenCalledTimes(6);
  });

  it('keeps one tab stop on the selected segment (roving tabindex)', () => {
    render(<Harness />);
    expect(radio('Fit').tabIndex).toBe(0);
    expect(radio('Fill').tabIndex).toBe(-1);
    fireEvent.keyDown(radio('Fit'), { key: 'ArrowRight' });
    expect(radio('Fill').tabIndex).toBe(0);
    expect(radio('Fit').tabIndex).toBe(-1);
  });

  it('never selects an unavailable segment, by key or by click', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Stretch/ }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leaves modified arrows alone', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.keyDown(radio('Fit'), { key: 'ArrowRight', shiftKey: true });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('renders one selection pill that glides, tinted hover on unselected segments only', () => {
    const view = render(<Harness />);
    const pill = view.container.querySelector('[aria-hidden="true"]');
    expect(pill?.className).toBe(TOGGLE_GROUP_PILL_CLASS);
    expect(TOGGLE_GROUP_PILL_CLASS).toContain('motion-reduce:transition-none');
    expect(view.container.querySelectorAll('[aria-hidden="true"]')).toHaveLength(1);
    expect(radio('Fill').className).toContain('hover:bg-control-fill-hover');
    expect(radio('Fit').className).not.toContain('hover:bg-control-fill-hover');
    // The selected segment carries no fill of its own: the pill is the selection.
    expect(radio('Fit').className).not.toContain('data-[state=on]:bg-elevated');
    expect(radio('Fit').getAttribute('data-glide-target')).toBe('fit');
  });

  it('lays segments out at equal width', () => {
    const view = render(<Harness />);
    expect(view.container.querySelector('[role="radiogroup"]')?.className).toContain('inline-grid auto-cols-fr grid-flow-col');
  });

  it('icon-only segments keep their accessible name and get a tooltip from it', () => {
    render(
      <Harness
        items={[
          { icon: <svg data-testid="i1" />, iconOnly: true, label: 'Align left', value: 'fit' },
          { icon: <svg data-testid="i2" />, iconOnly: true, label: 'Align right', tooltip: 'Right edge', value: 'r' },
        ]}
      />,
    );
    const left = screen.getByRole('radio', { name: 'Align left' });
    expect(left.textContent).toBe('');
    expect(left.querySelector('[data-testid="i1"]')).not.toBeNull();
    expect(screen.getByRole('radio', { name: 'Align right' })).toBeTruthy();
    // A tooltip writes its own data-state on the segment, so the selected look must not hang on it.
    expect(screen.getAllByRole('radio').map((segment) => segment.className.includes('text-secondary')))
      .toEqual(screen.getAllByRole('radio').map((segment) => segment.getAttribute('aria-checked') !== 'true'));
  });
});
