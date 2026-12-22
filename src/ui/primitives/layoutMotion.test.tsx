// @vitest-environment jsdom
import { useRef } from 'react';

import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExitMotion, FoldMotion, ListMotion } from './layoutMotion';
import { MOTION_MS } from './motion';
import { ProgressFill } from './ProgressFill';

interface Played { el: Element; frames: Keyframe[]; duration: number }
let played: Played[] = [];
let still = false;
const cancel = vi.fn();

beforeEach(() => {
  played = [];
  still = false;
  cancel.mockClear();
  vi.stubGlobal('matchMedia', () => ({ matches: still, addEventListener: () => undefined, removeEventListener: () => undefined }));
  Element.prototype.animate = function animate(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    played.push({ el: this, frames, duration: Number(options.duration) });
    return { cancel, addEventListener: () => undefined } as unknown as Animation;
  } as unknown as typeof Element.prototype.animate;
  // Rows are 20 px tall, one under the other, wherever they stand in the DOM.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function box(this: Element) {
    const index = this.parentElement ? Array.from(this.parentElement.children).indexOf(this) : 0;
    return new DOMRect(0, index * 20, 100, 20);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function height(this: HTMLElement) { return this.querySelector('[data-body]') ? 100 : 28; });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (Element.prototype as Partial<Element>).animate;
});

function List({ rows, notices }: { rows: string[]; notices?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  return <><ListMotion notices={notices} of={list} order={rows} /><ul ref={list}>{rows.map(row => <li key={row}>{row}</li>)}</ul></>;
}

function Fold({ open }: { open: boolean }) {
  const wrapper = useRef<HTMLDivElement>(null);
  return <div ref={wrapper}><FoldMotion of={wrapper} open={open} /><button type="button">Head</button>{open ? <p data-body="">Body</p> : null}</div>;
}

const summary = () => played.map(({ el, frames }) => `${el.textContent ?? ''} ${String(frames[0]!.transform ?? `opacity ${String(frames[0]!.opacity)}`)}`);

describe('ListMotion', () => {
  it('slides moved rows from where they were, and leaves the rest alone', () => {
    const { rerender } = render(<List rows={['a', 'b', 'c']} />);
    expect(played).toEqual([]);
    rerender(<List rows={['b', 'a', 'c']} />);
    expect(summary()).toEqual(['b translate(0px, 20px)', 'a translate(0px, -20px)']);
    expect(played.every(({ duration }) => duration === MOTION_MS.move)).toBe(true);
  });

  it('fades a new row in and closes the gap a removed one leaves', () => {
    const { rerender } = render(<List rows={['a', 'b']} />);
    rerender(<List rows={['n', 'a', 'b']} />);
    expect(summary()).toEqual(['n opacity 0', 'a translate(0px, -20px)', 'b translate(0px, -20px)']);
    played = [];
    rerender(<List rows={['a', 'b']} />);
    expect(summary()).toEqual(['a translate(0px, 20px)', 'b translate(0px, 20px)']);
  });

  it('fades a row in where it lands when it was carried past several', () => {
    const { rerender } = render(<List rows={['a', 'b', 'c']} />);
    rerender(<List rows={['b', 'c', 'a']} />);
    expect(summary()).toEqual(['b translate(0px, 20px)', 'c translate(0px, 20px)', 'a opacity 0']);
  });

  it('stays still for the same order, another list, a very long list and reduced motion', () => {
    const { rerender } = render(<List rows={['a', 'b']} />);
    rerender(<List rows={['a', 'b']} />);
    rerender(<List rows={['x', 'y']} />);
    const long = Array.from({ length: 90 }, (_, index) => `r${String(index)}`);
    rerender(<List rows={['x', ...long]} />);
    rerender(<List rows={[...long, 'x']} />);
    still = true;
    rerender(<List rows={['x', 'r1']} />);
    rerender(<List rows={['r1', 'x']} />);
    expect(played).toEqual([]);
  });

  it('leaves a new notice to its own entrance', () => {
    const { rerender } = render(<List notices rows={['a']} />);
    rerender(<List notices rows={['n', 'a']} />);
    expect(summary()).toEqual(['a translate(0px, -20px)']);
  });
});

describe('FoldMotion', () => {
  it('runs from the closed to the open height and back, faster on the way out, never on mount', () => {
    const { container, rerender } = render(<Fold open />);
    expect(played).toEqual([]);
    rerender(<Fold open={false} />);
    expect(played).toEqual([{ el: container.firstElementChild, frames: [{ height: '100px', overflow: 'clip' }, { height: '28px', overflow: 'clip' }], duration: MOTION_MS.exit }]);
    played = [];
    rerender(<Fold open />);
    expect(played.map(({ frames, duration }) => [frames[0], duration])).toEqual([
      [{ height: '28px', overflow: 'clip' }, MOTION_MS.move], [{ opacity: 0 }, MOTION_MS.move]]);
  });

  it('does nothing under reduced motion', () => {
    still = true;
    const { rerender } = render(<Fold open={false} />);
    rerender(<Fold open />);
    expect(played).toEqual([]);
  });
});

function Bar({ shown }: { shown: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const exit = <ExitMotion key="exit" of={bar} shown={shown} />;
  return shown ? <>{exit}<div ref={bar}><button type="button">Export</button></div></> : <>{exit}</>;
}

it('ExitMotion removes the real element at once and leaves an inert copy to fade', () => {
  vi.spyOn(HTMLElement.prototype, 'offsetParent', 'get').mockImplementation(() => document.body);
  const { container, rerender } = render(<Bar shown />);
  const real = container.querySelector('button');
  rerender(<Bar shown={false} />);
  expect(real?.isConnected).toBe(false);
  const ghost = container.querySelector('.mo-ghost');
  expect(ghost?.hasAttribute('inert')).toBe(true);
  expect(ghost?.getAttribute('aria-hidden')).toBe('true');
});

it('ProgressFill slides to its share and holds a share outside the track at the end', () => {
  const at = (percent: number) => (render(<ProgressFill percent={percent} />).container.firstElementChild as HTMLElement).style.transform;
  expect([-5, 0, 25, 140, Number.NaN].map(at)).toEqual(['translateX(-100%)', 'translateX(-100%)', 'translateX(-75%)', 'translateX(0%)', 'translateX(-100%)']);
});
