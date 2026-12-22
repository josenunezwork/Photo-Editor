// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { comparePillOpacity, CompareGrip, ComparePills, CompareSplitSlider } from './compareSplitControls';
import { localValueGesture } from './energyEdge';

afterEach(cleanup);

function Host({ initial = 50, seen }: Readonly<{ initial?: number; seen?: number[] }>) {
  const [value, setValue] = useState(initial);
  return <CompareSplitSlider label="Split" onChange={next => { seen?.push(next); setValue(next); }} value={value} valueText={`${String(value)}%`} />;
}

describe('compareSplit', () => {
  it('fades the corner pills as the divider comes within reach, and shows both when the stage is unmeasured', () => {
    expect(comparePillOpacity('before', 0, 400)).toBe(0);
    expect(comparePillOpacity('before', 400, 400)).toBe(1);
    expect(comparePillOpacity('after', 400, 400)).toBe(0);
    expect(comparePillOpacity('after', 0, 400)).toBe(1);
    expect(comparePillOpacity('before', 70, 400)).toBeGreaterThan(0);
    expect(comparePillOpacity('before', 70, 400)).toBeLessThan(1);
    expect(comparePillOpacity('before', 0, 0)).toBe(1);
  });

  it('renders decorations hidden from assistive tech', () => {
    const { container } = render(<><CompareGrip /><ComparePills after="After" before="Before" percent={50} /></>);
    expect(container.querySelector('[data-compare-grip]')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[data-compare-pills]')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('keeps role=slider with its label, range, and the Radix keyboard steps', () => {
    const seen: number[] = [];
    render(<Host seen={seen} />);
    const slider = screen.getByRole('slider', { name: 'Split' });
    expect(slider.getAttribute('aria-valuemin')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('100');
    expect(slider.getAttribute('aria-valuetext')).toBe('50%');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('51');
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(slider.getAttribute('aria-valuenow')).toBe('41');
    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(slider.getAttribute('aria-valuenow')).toBe('51');
    fireEvent.keyDown(slider, { key: 'End' });
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(slider.getAttribute('aria-valuenow')).toBe('0');
    expect(seen).toEqual([51, 41, 51, 100, 100, 0]);
  });

  it('sets the share from a press on the track', () => {
    render(<Host initial={10} />);
    const slider = screen.getByRole('slider', { name: 'Split' });
    const track = slider as HTMLElement;
    const rect = { left: 100, width: 200, top: 0, height: 10, right: 300, bottom: 10, x: 100, y: 0, toJSON: () => ({}) } as DOMRect;
    const inner = track.querySelector('span') as HTMLElement;
    inner.getBoundingClientRect = () => rect;
    // jsdom lacks PointerEvent; a MouseEvent with a pointer type carries clientX.
    const pointer = (type: string, clientX: number) => act(() => { fireEvent(slider, new MouseEvent(type, { bubbles: true, cancelable: true, clientX })); });
    pointer('pointerdown', 200);
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
    pointer('pointermove', 280);
    expect(slider.getAttribute('aria-valuenow')).toBe('90');
    pointer('pointermove', 900);
    expect(slider.getAttribute('aria-valuenow')).toBe('100');
  });

  it('a local gesture previews, commits, and restores on cancel', () => {
    let value = 40;
    const gesture = localValueGesture(() => value, next => { value = next; })()!;
    expect(gesture.preview(70)).toBe(true);
    expect(value).toBe(70);
    expect(gesture.cancel()).toBe(true);
    expect(value).toBe(40);
    const kept = localValueGesture(() => value, next => { value = next; })()!;
    kept.preview(60);
    expect(kept.commit()).toBe(true);
    expect(value).toBe(60);
  });

  it('rides in one chunk with the precached motion primitives, so precached code reaches it', () => {
    // The bundle budget refuses a precached chunk reached only from lazy ones; every compare consumer is lazy.
    const config = readFileSync('vite.config.ts', 'utf8');
    expect(config).toContain("{ chunk: 'ui-motion', match: 'exact', path: 'src/ui/primitives/motion.ts' }");
    expect(config).toContain("{ chunk: 'ui-motion', match: 'exact', path: 'src/ui/primitives/compareSplit.tsx' }");
    expect(readFileSync('src/ui/primitives/energyEdge.tsx', 'utf8')).toContain("from './motion'");
  });

  it('drops the grip growth live when reduced motion turns on', () => {
    let reduce = false;
    const listeners = new Set<() => void>();
    const original = window.matchMedia;
    window.matchMedia = (() => ({ get matches() { return reduce; }, addEventListener: (_: string, l: () => void) => listeners.add(l), removeEventListener: (_: string, l: () => void) => listeners.delete(l) })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(<CompareGrip />);
      const grip = () => container.querySelector('[data-compare-grip]') as HTMLElement;
      expect(grip().className).toContain('group-hover:scale-[1.2]');
      act(() => { reduce = true; listeners.forEach(l => l()); });
      expect(grip().className).not.toContain('group-hover:scale-[1.2]');
    } finally { window.matchMedia = original; }
  });
});
