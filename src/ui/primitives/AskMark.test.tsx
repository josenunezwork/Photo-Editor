// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskMark } from './AskMark';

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
