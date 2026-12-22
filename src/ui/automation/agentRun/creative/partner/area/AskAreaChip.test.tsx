// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { AskAreaChip } from './AskAreaChip';
import { askAreaChipShape } from './askAreaChipShape';
import { ASK_AREA_CHIP_COPY } from './askAreaChipCopy';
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
  it('draws the marked shape, and keeps the chip hooks and names', () => {
    render(<AskAreaChip mask={square(24, 4, 20)} width={24} height={24} source="ask" onRemove={() => undefined} />);
    const chip = document.querySelector('[data-ask-area-chip="true"]');
    expect(chip?.getAttribute('data-ask-area-source')).toBe('ask');
    // A traced outline in curves, never pixel rows.
    expect(chip?.querySelector('[data-ask-area-chip-shape] path')?.getAttribute('d')).toBe(askAreaChipShape(square(24, 4, 20), 24, 24));
    expect(chip?.querySelector('[data-ask-area-chip-shape] path')?.getAttribute('d')).toMatch(/^M[\d. ]+Q[^hv]+Z$/u);
    expect(chip?.querySelector('[data-ask-area-chip-dot]')).toBeNull();
    expect(screen.getByText(ASK_AREA_COPY.thisArea)).toBeTruthy();
    const remove = screen.getByRole('button', { name: ASK_AREA_COPY.removeArea });
    expect(remove.getAttribute('title')).toBe(ASK_AREA_COPY.removeAreaTooltip);
    expect(remove.querySelector('[data-ask-glyph="cross"]')).not.toBeNull();
  });

  it('falls back to the dot when there is no mask or nothing to draw', () => {
    const { rerender } = render(<AskAreaChip mask={null} width={24} height={24} source="selection" onRemove={() => undefined} />);
    expect(document.querySelector('[data-ask-area-chip-dot]')).not.toBeNull();
    expect(document.querySelector('[data-ask-area-chip-shape]')).toBeNull();
    expect(document.querySelector('[data-ask-area-chip]')?.getAttribute('data-ask-area-source')).toBe('selection');
    rerender(<AskAreaChip mask={new Float32Array(10)} width={24} height={24} source="selection" onRemove={() => undefined} />);
    expect(document.querySelector('[data-ask-area-chip-dot]')).not.toBeNull();
  });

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

  it('says the mark is hidden only while a draft is on the photo', () => {
    render(<AskAreaChip mask={square(24, 4, 20)} width={24} height={24} source="ask" onRemove={() => undefined} />);
    const chip = document.querySelector('[data-ask-area-chip]') as HTMLElement;
    const shape = chip.querySelector('[data-ask-area-chip-shape]') as SVGElement;
    expect(chip.getAttribute('title')).toBeNull();
    expect(screen.queryByText(ASK_AREA_CHIP_COPY.hiddenUnderDraft)).toBeNull();
    expect(shape.style.opacity).toBe('');
    act(() => publishCanvasDraftPresence(true));
    expect(chip.getAttribute('title')).toBeNull();
    expect(screen.getByText('· under the draft').className).not.toContain('sr-only');
    expect(screen.getByText(ASK_AREA_CHIP_COPY.hiddenUnderDraft).className).toContain('sr-only');
    expect(shape.style.opacity).toBe('0.6');
    act(() => publishCanvasDraftPresence(false));
    expect(chip.getAttribute('title')).toBeNull();
    expect(screen.queryByText(ASK_AREA_CHIP_COPY.hiddenUnderDraft)).toBeNull();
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

  it('under reduced motion shows the final chip and shape with no animation', () => {
    setReducedMotion(true);
    const { rerender } = render(<AskAreaChip mask={square(24, 4, 20)} width={24} height={24} source="ask" onRemove={() => undefined} />);
    const bar = new Float32Array(24 * 24);
    bar.fill(1, 24 * 11, 24 * 13);
    rerender(<AskAreaChip mask={bar} width={24} height={24} source="ask" onRemove={() => undefined} />);
    expect(animate).not.toHaveBeenCalled();
    expect(document.querySelector('[data-ask-area-chip-shape-leaving]')).toBeNull();
    expect(document.querySelectorAll('[data-ask-area-chip-shape] path')).toHaveLength(1);
    expect(document.querySelector('[data-ask-area-chip-shape] path')?.getAttribute('d')).toBe(askAreaChipShape(bar, 24, 24));
    expect(screen.getByText(ASK_AREA_COPY.thisArea)).toBeTruthy();
  });
});
