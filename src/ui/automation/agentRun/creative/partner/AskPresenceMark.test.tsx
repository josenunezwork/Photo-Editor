// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishCanvasDraftPresence } from '@/lib/shell/canvasDraftPresence';
import { energyView, ENERGY_REST } from '@/ui/primitives/energy';
import { EnergyMark } from '@/ui/primitives/energyMark';
import { AskOutcomeMark } from './AskOutcomeMark';
import { AskPresenceMark } from './AskPresenceMark';

afterEach(() => {
  cleanup();
  act(() => { publishCanvasDraftPresence(false); });
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (SVGElement.prototype as { animate?: unknown }).animate;
});

function stubMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined }));
  const animate = vi.fn((_frames: Keyframe[], _options: KeyframeAnimationOptions) => ({ cancel: vi.fn() }));
  (SVGElement.prototype as { animate?: unknown }).animate = animate;
  return animate;
}

/** The panel as the mark sees it: the experience root, the composer field, and optionally work and a paused request. */
function Panel({ working = false, paused = false, thread }: { working?: boolean; paused?: boolean; thread?: ReactNode }) {
  return <section data-ask-experience="true">
    <AskPresenceMark />
    <EnergyMark view={working ? energyView('working') : ENERGY_REST} />
    {paused ? <div data-ask-engine-paused="true" /> : null}
    {thread}
    <textarea data-ask-composer="true" defaultValue="" />
    <input data-other="true" />
  </section>;
}

/** The paused block is noticed by a MutationObserver, which reports in a microtask. */
const settle = () => act(async () => { await Promise.resolve(); });
const mark = () => document.querySelector<SVGSVGElement>('svg[data-ask-presence-mark="true"]')!;
const pose = () => mark().getAttribute('data-ask-presence');
const field = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')!;
const has = (hook: string) => mark().querySelector(`[data-ask-presence-${hook}]`) !== null;
const animated = () => mark().querySelectorAll('animate, animateTransform, animateMotion, set').length;
const type = (words: string) => { act(() => { field().focus(); }); fireEvent.input(field(), { target: { value: words } }); };
const scales = (animate: ReturnType<typeof stubMotion>, peak: string) =>
  animate.mock.calls.filter(([frames]) => frames.some(frame => frame.transform === `scale(${peak})`)).length;

describe('AskPresenceMark', () => {
  it('is the same hidden 16 px spark as AskMark, resting at 0.8 opacity', () => {
    render(<Panel />);
    expect(pose()).toBe('idle');
    expect(mark().getAttribute('data-ask-mark')).toBe('true');
    expect(mark().getAttribute('aria-hidden')).toBe('true');
    expect(mark().getAttribute('width')).toBe('16');
    expect(mark().getAttribute('viewBox')).toBe('0 0 16 16');
    expect(mark().querySelector('path')!.getAttribute('d')).toBe('M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z');
    expect(mark().querySelector<SVGGElement>('[data-ask-presence-pose]')!.style.opacity).toBe('0.8');
    expect(has('ring') || has('comet') || has('satellite')).toBe(false);
  });

  it('stays idle outside an Ask panel', () => {
    render(<AskPresenceMark />);
    expect(pose()).toBe('idle');
  });

  it('listens only while the Ask box has focus and words', () => {
    stubMotion(false);
    render(<Panel />);
    act(() => { field().focus(); });
    expect(pose(), 'focused, empty').toBe('idle');
    type('  ');
    expect(pose(), 'spaces only').toBe('idle');
    type('make it warmer');
    expect(pose()).toBe('listening');
    expect(has('ring')).toBe(true);
    expect(mark().querySelector<SVGGElement>('[data-ask-presence-pose]')!.style.transform).toContain('scale(1.08)');
    act(() => { field().blur(); });
    expect(pose(), 'blurred').toBe('idle');
    const other = document.querySelector<HTMLInputElement>('input[data-other]')!;
    act(() => { other.focus(); });
    fireEvent.input(other, { target: { value: 'not the Ask box' } });
    expect(pose(), 'another field').toBe('idle');
  });

  it('says by shape that Ask needs the person or cannot do it, and nothing moves for either', async () => {
    stubMotion(true);
    const ended = (kind: 'needs-you' | 'cannot' | 'stopped') => <div data-ask-outcome="true"><AskOutcomeMark kind={kind} /></div>;
    const view = render(<Panel thread={<div data-ask-question="true" />} />);
    expect(pose()).toBe('needs');
    expect(has('needs')).toBe(true);
    view.rerender(<Panel thread={ended('needs-you')} />);
    await settle();
    expect(pose()).toBe('needs');
    // The download question in the box is Ask's question too.
    view.rerender(<Panel thread={<div data-object-model-ask="ask" />} />);
    await settle();
    expect(pose()).toBe('needs');
    view.rerender(<Panel thread={ended('cannot')} />);
    await settle();
    expect(pose()).toBe('refused');
    expect(has('refused')).toBe(true);
    expect(has('needs') || has('satellite') || has('ring')).toBe(false);
    expect(mark().outerHTML).not.toContain('var(--ask)');
    expect(animated()).toBe(0);
    // A refusal in an older step, without the outcome row, is history and says nothing about now.
    view.rerender(<Panel thread={<AskOutcomeMark kind="cannot" />} />);
    await settle();
    expect(pose()).toBe('idle');
    view.rerender(<Panel thread={ended('stopped')} />);
    await settle();
    expect(pose()).toBe('idle');
  });

  it('pulses once per 240 ms of typing', () => {
    const animate = stubMotion(false);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000);
    render(<Panel />);
    type('a');
    type('ab');
    expect(scales(animate, '1.074')).toBe(1);
    clock.mockReturnValue(10_239);
    type('abc');
    expect(scales(animate, '1.074')).toBe(1);
    clock.mockReturnValue(10_240);
    type('abcd');
    expect(scales(animate, '1.074')).toBe(2);
  });

  it('thinks while Ask works: a breathing spark and an orbiting comet at the two loop periods', () => {
    stubMotion(false);
    const view = render(<Panel />);
    expect(animated()).toBe(0);
    view.rerender(<Panel working />);
    expect(pose()).toBe('thinking');
    expect(mark().querySelector('[data-ask-presence-comet]')!.getAttribute('data-ask-presence-comet')).toBe('orbiting');
    expect(mark().querySelector('[data-ask-presence-comet] > animateTransform')!.getAttribute('dur')).toBe('1.2s');
    expect(mark().querySelector('[data-ask-presence-spark] > animateTransform')!.getAttribute('dur')).toBe('2.4s');
    view.rerender(<Panel />);
    expect(pose()).toBe('idle');
    expect(animated(), 'loops stop with the work').toBe(0);
  });

  it('bursts once when a draft arrives out of work, then rests with the satellite until the draft goes', () => {
    vi.useFakeTimers();
    const animate = stubMotion(false);
    const view = render(<Panel working />);
    act(() => { publishCanvasDraftPresence(true); });
    expect(pose(), 'work outranks a waiting draft').toBe('thinking');
    view.rerender(<Panel />);
    expect(pose()).toBe('done');
    expect(has('burst')).toBe(true);
    expect(has('satellite')).toBe(true);
    expect(mark().querySelector('[data-ask-presence-satellite]')!.getAttribute('d')).toBe('M13 1.5Q13.23 2.77 14.5 3Q13.23 3.23 13 4.5Q12.77 3.23 11.5 3Q12.77 2.77 13 1.5Z');
    expect(scales(animate, '1.06')).toBe(1);
    act(() => { vi.advanceTimersByTime(320); });
    expect(has('burst'), 'the burst is gone after arrive').toBe(false);
    expect(pose()).toBe('done');
    expect(has('satellite')).toBe(true);
    expect(animated()).toBe(0);
    act(() => { publishCanvasDraftPresence(false); });
    expect(pose()).toBe('idle');
    expect(has('satellite')).toBe(false);
    expect(scales(animate, '1.06')).toBe(1);
  });

  it('does not burst for a draft that was already waiting, or one that did not come from work', () => {
    const animate = stubMotion(false);
    act(() => { publishCanvasDraftPresence(true); });
    render(<Panel />);
    expect(pose()).toBe('done');
    expect(has('burst')).toBe(false);
    act(() => { publishCanvasDraftPresence(false); });
    type('brighter');
    expect(pose()).toBe('listening');
    act(() => { publishCanvasDraftPresence(true); });
    expect(pose()).toBe('done');
    expect(has('burst')).toBe(false);
    expect(scales(animate, '1.06')).toBe(0);
  });

  it('is held, grey and still, while a paused request is on screen, whatever else is true', async () => {
    stubMotion(false);
    const view = render(<Panel working />);
    view.rerender(<Panel working paused />);
    await settle();
    expect(pose()).toBe('held');
    expect(animated()).toBe(0);
    expect(mark().querySelector<SVGPathElement>('path')!.style.fill).toBe('var(--border-control)');
    expect(mark().querySelector<SVGCircleElement>('[data-ask-presence-ring]')!.style.stroke).toBe('var(--border-control)');
    view.rerender(<Panel working />);
    await settle();
    expect(pose()).toBe('thinking');
  });

  it('tells every pose apart by shape alone under reduced motion, with no animated node and no Web Animation', async () => {
    vi.useFakeTimers();
    const animate = stubMotion(true);
    const view = render(<Panel />);
    const shape = () => ({ ring: has('ring'), comet: has('comet'), satellite: has('satellite'), grey: mark().querySelector<SVGPathElement>('path')!.style.fill !== 'var(--ask)' });
    expect(shape()).toEqual({ ring: false, comet: false, satellite: false, grey: false });
    type('warmer');
    expect(pose()).toBe('listening');
    expect(shape()).toEqual({ ring: true, comet: false, satellite: false, grey: false });
    view.rerender(<Panel working />);
    expect(pose()).toBe('thinking');
    expect(shape()).toEqual({ ring: true, comet: true, satellite: false, grey: false });
    expect(mark().querySelector('[data-ask-presence-comet]')!.getAttribute('data-ask-presence-comet')).toBe('still');
    expect(mark().querySelectorAll('[data-ask-presence-comet] circle').length, 'one dash, at 12 o\'clock').toBe(1);
    act(() => { publishCanvasDraftPresence(true); });
    view.rerender(<Panel />);
    expect(pose()).toBe('done');
    expect(shape()).toEqual({ ring: false, comet: false, satellite: true, grey: false });
    expect(has('burst')).toBe(false);
    view.rerender(<Panel paused />);
    act(() => { vi.runOnlyPendingTimers(); });
    await settle();
    expect(pose()).toBe('held');
    expect(shape()).toEqual({ ring: true, comet: false, satellite: false, grey: true });
    expect(animated()).toBe(0);
    expect(animate).not.toHaveBeenCalled();
    expect(mark().querySelector<SVGGElement>('[data-ask-presence-pose]')!.style.transition).toBe('none');
  });
});
