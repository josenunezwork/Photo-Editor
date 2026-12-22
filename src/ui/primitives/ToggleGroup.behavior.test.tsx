// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from './Tooltip';
import { ToggleGroup, type ToggleGroupItem } from './ToggleGroup';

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
});
