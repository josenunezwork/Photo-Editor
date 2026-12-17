// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_MARK_WAITING_PATH, AskMark } from './AskMark';
import { MOTION_MS } from './motion';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (SVGElement.prototype as { animate?: unknown }).animate; });

function mark(): SVGSVGElement {
  const svg = document.querySelector<SVGSVGElement>('svg[data-ask-mark="true"]');
  expect(svg, 'mark').not.toBeNull();
  return svg!;
}

describe('AskMark', () => {
  it('is hidden decoration at 16 px in the Ask hue by default', () => {
    render(<AskMark />);
    const svg = mark();
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('width')).toBe('16');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    const path = svg.querySelector('path')!;
    expect(path.getAttribute('fill')).toBe('var(--ask)');
    expect(path.getAttribute('stroke-width')).toBe('1.5');
  });

  it('draws at 14 px and can follow the text colour', () => {
    render(<AskMark size={14} tone="current" className="text-primary" />);
    const svg = mark();
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('class')).toContain('text-primary');
    expect(svg.querySelector('path')!.getAttribute('fill')).toBe('currentColor');
  });
});

const STATIC_MARK = '<svg data-ask-mark="true" aria-hidden="true" focusable="false" width="16" height="16" viewBox="0 0 16 16" class="shrink-0"><path d="M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z" fill="var(--ask)" stroke="var(--ask)" stroke-width="1.5" stroke-linejoin="round"></path></svg>';

function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined }));
  const animate = vi.fn(() => ({ cancel: vi.fn() }));
  (SVGElement.prototype as { animate?: unknown }).animate = animate;
  return animate;
}

describe('AskMark live', () => {
  it('leaves the default output byte-identical for every other caller', () => {
    const view = render(<AskMark />);
    expect(view.container.innerHTML).toBe(STATIC_MARK);
    view.rerender(<AskMark live={undefined} />);
    expect(view.container.innerHTML).toBe(STATIC_MARK);
  });

  it('turns the spark and twinkles two satellites once when engaged', () => {
    const animate = stubMotion(false);
    const view = render(<AskMark live={{ engaged: false }} />);
    const body = () => mark().querySelector<SVGGElement>('[data-ask-mark-body]')!;
    expect(body().style.transform).toBe('rotate(0deg)');
    expect(animate).not.toHaveBeenCalled();
    act(() => { view.rerender(<AskMark live={{ engaged: true }} />); });
    expect(body().style.transform).toBe('rotate(45deg)');
    expect(body().style.transition).toContain('240ms');
    expect(animate).toHaveBeenCalledTimes(2);
    const timing = (animate.mock.calls as unknown as Array<[unknown, { duration: number; delay: number }]>).map(call => call[1]);
    expect(Math.max(...timing.map(t => t.duration + t.delay))).toBeLessThanOrEqual(300);
    expect(mark().getAttribute('aria-hidden')).toBe('true');
  });

  it('breathes in a loop only while working', () => {
    const animate = stubMotion(false);
    const view = render(<AskMark live={{ working: true }} />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect((animate.mock.calls[0] as unknown as [unknown, { iterations: number }])[1].iterations).toBe(Infinity);
    expect((animate.mock.calls[0] as unknown as [unknown, { duration: number }])[1].duration).toBe(MOTION_MS.tempo);
    view.rerender(<AskMark live={{ working: false }} />);
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('is completely still under reduced motion and shows state by shape', () => {
    const animate = stubMotion(true);
    const view = render(<AskMark live={{ engaged: true, working: true }} />);
    expect(animate).not.toHaveBeenCalled();
    const body = mark().querySelector<SVGGElement>('[data-ask-mark-body]')!;
    expect(body.style.transform).toBe('rotate(0deg)');
    expect(body.style.transition).toBe('none');
    for (const satellite of mark().querySelectorAll('[data-ask-mark-satellites] path')) expect(satellite.getAttribute('opacity')).toBe('1');
    view.rerender(<AskMark live={{}} />);
    for (const satellite of mark().querySelectorAll('[data-ask-mark-satellites] path')) expect(satellite.getAttribute('opacity')).toBe('0');
  });
});

describe('AskMark waiting', () => {
  const satellite = () => mark().querySelector<SVGPathElement>('[data-ask-mark-waiting-spark]')!;
  const room = () => mark().querySelector<SVGGElement>('[data-ask-mark-room]')!;

  it('holds one lit satellite and steps the spark back to make room, with one twinkle on entry', () => {
    const animate = stubMotion(false);
    const view = render(<AskMark live={{ waiting: false }} />);
    expect(satellite().getAttribute('opacity')).toBe('0');
    expect(room().style.transform).toBe('scale(1)');
    expect(mark().getAttribute('data-ask-mark-waiting')).toBeNull();
    act(() => { view.rerender(<AskMark live={{ waiting: true }} />); });
    expect(mark().getAttribute('data-ask-mark-waiting')).toBe('true');
    expect(satellite().getAttribute('d')).toBe(ASK_MARK_WAITING_PATH);
    expect(satellite().getAttribute('opacity')).toBe('1');
    expect(room().style.transform).toBe('scale(0.85)');
    expect(room().style.transformOrigin).toBe('7px 9px');
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, timing] = animate.mock.calls[0] as unknown as [Array<{ opacity: number }>, { duration: number; iterations?: number }];
    expect(timing.duration).toBe(320);
    expect(timing.iterations).toBeUndefined();
    expect(frames.at(-1)!.opacity).toBe(1);
    // Hover while it is held turns the spark but does not twinkle the corner the satellite sits in.
    act(() => { view.rerender(<AskMark live={{ waiting: true, engaged: true }} />); });
    expect(animate).toHaveBeenCalledTimes(1);
    act(() => { view.rerender(<AskMark live={{ waiting: false }} />); });
    expect(satellite().getAttribute('opacity')).toBe('0');
    expect(room().style.transform).toBe('scale(1)');
  });

  it('lets working win', () => {
    const animate = stubMotion(false);
    render(<AskMark live={{ waiting: true, working: true }} />);
    expect(mark().getAttribute('data-ask-mark-working')).toBe('true');
    expect(mark().getAttribute('data-ask-mark-waiting')).toBeNull();
    expect(satellite().getAttribute('opacity')).toBe('0');
    expect(room().style.transform).toBe('scale(1)');
    expect(animate).toHaveBeenCalledTimes(1);
    expect((animate.mock.calls[0] as unknown as [unknown, { iterations: number }])[1].iterations).toBe(Infinity);
  });

  it('simply shows the satellite under reduced motion, alone', () => {
    const animate = stubMotion(true);
    render(<AskMark live={{ waiting: true, engaged: true }} />);
    expect(animate).not.toHaveBeenCalled();
    expect(satellite().getAttribute('opacity')).toBe('1');
    expect(satellite().style.transition).toBe('none');
    expect(room().style.transition).toBe('none');
    for (const other of mark().querySelectorAll('[data-ask-mark-satellites] path')) expect(other.getAttribute('opacity')).toBe('0');
  });

  it('draws the family satellite inside the ink bounds and clear of the stepped-back spark', () => {
    expect(ASK_MARK_WAITING_PATH).toBe('M13 1.5Q13.23 2.77 14.5 3Q13.23 3.23 13 4.5Q12.77 3.23 11.5 3Q12.77 2.77 13 1.5Z');
    const numbers = ASK_MARK_WAITING_PATH.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
    const xs = numbers.filter((_, index) => index % 2 === 0);
    const ys = numbers.filter((_, index) => index % 2 === 1);
    expect(Math.min(...xs, ...ys)).toBeGreaterThanOrEqual(1.5);
    expect(Math.max(...xs, ...ys)).toBeLessThanOrEqual(14.5);
    // The spark's right tip (13.75, 8) and top tip (8, 2.25), scaled 0.85 about (7, 9) with half the 1.5 stroke.
    const rightInk = 7 + (13.75 - 7) * 0.85 + 0.75 * 0.85;
    const topInk = 9 + (2.25 - 9) * 0.85 - 0.75 * 0.85;
    expect(rightInk < Math.max(...xs) && topInk < Math.max(...ys)).toBe(true);
    expect(7 + (8 - 7) * 0.85 + 0.75 * 0.85).toBeLessThan(Math.min(...xs));
  });
});
