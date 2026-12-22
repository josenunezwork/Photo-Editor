// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { AskAreaChip } from './AskAreaChip';
import { askAreaChipShape } from './askAreaChipShape';
import { ASK_AREA_COPY } from './askAreaCopy';

function square(size: number, from: number, to: number): Float32Array {
  const mask = new Float32Array(size * size);
  for (let y = from; y < to; y += 1) for (let x = from; x < to; x += 1) mask[y * size + x] = 1;
  return mask;
}

type Animate = typeof Element.prototype.animate;
const prototype = Element.prototype as { animate?: Animate };
const originalAnimate = prototype.animate;
let animate: ReturnType<typeof vi.fn>;

function setReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('prefers-reduced-motion'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

beforeEach(() => {
  animate = vi.fn(() => ({}));
  prototype.animate = animate as unknown as Animate;
  setReducedMotion(false);
});
afterEach(() => {
  cleanup();
  act(() => publishCanvasDraftPresence(false));
  vi.unstubAllGlobals();
  if (originalAnimate) prototype.animate = originalAnimate;
  else delete prototype.animate;
});

describe('AskAreaChip', () => {

  it('clears through the remove button, and not while disabled', () => {
    const onRemove = vi.fn();
    const { rerender } = render(<AskAreaChip mask={null} width={8} height={8} source="ask" onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.removeArea }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    rerender(<AskAreaChip mask={null} width={8} height={8} source="ask" disabled onRemove={onRemove} />);
    fireEvent.click(screen.getByRole('button', { name: ASK_AREA_COPY.removeArea }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('reports hover and focus to the linked outline, and shows the linked state', () => {
    const onLinkChange = vi.fn();
    const { rerender } = render(<AskAreaChip mask={null} width={8} height={8} source="ask" onRemove={() => undefined} onLinkChange={onLinkChange} />);
    const chip = document.querySelector('[data-ask-area-chip]') as HTMLElement;
    fireEvent.pointerEnter(chip);
    fireEvent.pointerLeave(chip);
    expect(onLinkChange.mock.calls).toEqual([[true], [false]]);
    const remove = screen.getByRole('button', { name: ASK_AREA_COPY.removeArea });
    fireEvent.focus(remove);
    fireEvent.blur(remove);
    expect(onLinkChange.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(chip.hasAttribute('data-ask-area-chip-linked')).toBe(false);
    rerender(<AskAreaChip mask={null} width={8} height={8} source="ask" onRemove={() => undefined} linked />);
    expect(chip.getAttribute('data-ask-area-chip-linked')).toBe('true');
  });

  it('pops in once, and crossfades the silhouette when the mark changes', () => {
    const first = square(24, 4, 20);
    const { rerender } = render(<AskAreaChip mask={first} width={24} height={24} source="ask" onRemove={() => undefined} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.calls[0]?.[1]).toMatchObject({ duration: 160 });
    rerender(<AskAreaChip mask={first} width={24} height={24} source="ask" disabled onRemove={() => undefined} />);
    expect(animate).toHaveBeenCalledTimes(1);
    const bar = new Float32Array(24 * 24);
    bar.fill(1, 24 * 11, 24 * 13);
    rerender(<AskAreaChip mask={bar} width={24} height={24} source="ask" onRemove={() => undefined} />);
    expect(animate).toHaveBeenCalledTimes(3);
    expect(animate.mock.calls[1]?.[1]).toMatchObject({ duration: 120 });
    const leaving = document.querySelector('[data-ask-area-chip-shape-leaving]') as SVGPathElement;
    expect(leaving.getAttribute('d')).toBe(askAreaChipShape(first, 24, 24));
    expect(leaving.style.opacity).toBe('0');
    expect(document.querySelector('[data-ask-area-chip-shape] path:last-child')?.getAttribute('d')).toBe(askAreaChipShape(bar, 24, 24));
  });
});
