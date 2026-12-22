// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { askSparkPath } from './askSpark';
import { energyView } from './energy';
import { MOTION_MS } from './motion';
import { playEnergyDrain } from '@/ui/automation/agentRun/creative/partner/askEnergyEffects';
import { ENERGY_LEAVE_MS, EnergyEdge, useEnergyLive } from './energyEdge';
import { EnergyMark } from './energyMark';

afterEach(() => { cleanup(); document.body.replaceChildren(); vi.useRealTimers(); });

function Probe() {
  return <output data-live={String(useEnergyLive())} />;
}
const live = (container: HTMLElement) => container.querySelector('output')!.dataset.live;

describe('energy presence', () => {
  it('is live only while a lit edge or mark is mounted; rest, drained and unmounting are not', () => {
    const view = render(<><Probe /><EnergyEdge view={energyView('rest')} /><EnergyMark view={energyView('drained')} /></>);
    expect(live(view.container)).toBe('false');
    expect(view.container.querySelector('[data-energy-live]')).toBeNull();
    view.rerender(<><Probe /><EnergyEdge view={energyView('working')} /><EnergyMark view={energyView('drained')} /></>);
    expect(live(view.container)).toBe('true');
    view.rerender(<><Probe /><EnergyEdge view={energyView('drained')} /><EnergyMark view={energyView('working')} /></>);
    expect(live(view.container)).toBe('true');
    view.rerender(<><Probe /><EnergyEdge view={energyView('drained')} /><EnergyMark view={energyView('drained')} /></>);
    expect(live(view.container)).toBe('false');
    view.rerender(<><Probe /><EnergyEdge view={energyView('keeping', 0.5)} /></>);
    expect(live(view.container)).toBe('true');
    view.rerender(<Probe />);
    expect(live(view.container)).toBe('false');
  });
});

describe('energy leaving', () => {
  it('fades out for the settle time as a no-longer-live copy, then unmounts; relighting cancels the exit', () => {
    vi.useFakeTimers();
    const view = render(<><Probe /><EnergyEdge view={energyView('working')} /></>);
    const edge = () => view.container.querySelector<HTMLElement>('.energy-edge');
    view.rerender(<><Probe /><EnergyEdge view={energyView('drained')} /></>);
    expect(live(view.container)).toBe('false');
    expect(view.container.querySelector('[data-energy-live]')).toBeNull();
    expect(edge()?.dataset.energyLeaving).toBe('true');
    expect(edge()?.dataset.energy).toBe('leaving');
    expect(edge()?.style.getPropertyValue('--energy-arc')).toBe(edge() ? String(0.12 + 0.33 * 0.75) : '');
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS - 1); });
    view.rerender(<><Probe /><EnergyEdge view={energyView('planning')} /></>);
    expect(edge()?.dataset.energyLeaving).toBeUndefined();
    expect(edge()?.dataset.energyLive).toBe('true');
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS * 2); });
    expect(edge()?.dataset.energy).toBe('planning');
    view.rerender(<><Probe /><EnergyEdge view={energyView('rest')} /></>);
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS); });
    expect(edge()).toBeNull();
  });

  it('keeps the last lit tones, outline and position while it fades, so the leaving light does not jump', () => {
    vi.useFakeTimers();
    const tints = { a: 'rgb(200 120 90)', b: 'rgb(90 120 200)', key: 'transparent', source: 'photo' as const, contrast: 4 };
    const view = render(<EnergyEdge view={energyView('working')} tints={{ ...tints }} on="area" outline="url(shape.png)" style={{ inset: 'auto', left: '10px' }} />);
    view.rerender(<EnergyEdge view={energyView('rest')} />);
    const edge = view.container.querySelector<HTMLElement>('[data-energy-leaving]')!;
    expect(edge.dataset.energyTone).toBe('photo');
    expect(edge.dataset.energyOn).toBe('area');
    expect(edge.dataset.energyShape).toBe('outline');
    expect(edge.style.getPropertyValue('--energy-a')).toBe(tints.a);
    expect(edge.style.left).toBe('10px');
    act(() => { vi.advanceTimersByTime(ENERGY_LEAVE_MS); });
    expect(view.container.querySelector('.energy-edge')).toBeNull();
    vi.useRealTimers();
  });

  it('does not re-render forever when the caller builds a new view object each time', () => {
    const view = render(<EnergyEdge view={{ ...energyView('working') }} />);
    view.rerender(<EnergyEdge view={{ ...energyView('working') }} />);
    expect(view.container.querySelector<HTMLElement>('[data-energy-live]')?.dataset.energy).toBe('working');
  });
});

describe('energy for work that is not Ask\'s', () => {
  it('is lit the same way but never lights the Ask button', () => {
    const view = render(<><Probe /><EnergyEdge view={energyView('working')} ask={false} size="small" /><EnergyMark view={energyView('working', 0.4)} ask={false} /></>);
    expect(view.container.querySelector<HTMLElement>('[data-energy-live]')?.dataset.energySize).toBe('small');
    expect(live(view.container)).toBe('false');
  });

  it('draws known progress beside words as a still filling ring, and unknown progress as the travelling mark', () => {
    vi.useFakeTimers();
    const view = render(<EnergyMark view={energyView('working', 0.25)} />);
    const mark = () => view.container.querySelector<HTMLElement>('.energy-mark')!;
    expect(mark().dataset.energyProgress).toBe('known');
    expect(mark().style.getPropertyValue('--energy-arc')).toBe('0.25');
    view.rerender(<EnergyMark view={energyView('working')} />);
    expect(mark().dataset.energyProgress).toBeUndefined();
    expect(mark().style.getPropertyValue('--energy-arc')).toBe('');
    view.rerender(<EnergyMark view={energyView('drained', 0.5)} />);
    act(() => { vi.advanceTimersByTime(MOTION_MS.swap); });
    expect(mark().dataset.energy).toBe('drained');
    expect(mark().dataset.energyProgress).toBeUndefined();
  });
});

describe('EnergyMark leaving', () => {
  it('keeps the lit drawing for one swap, fading, then shows the drained ring; presence drops at once', () => {
    vi.useFakeTimers();
    const view = render(<><Probe /><EnergyMark view={energyView('working')} /></>);
    const mark = () => view.container.querySelector<HTMLElement>('.energy-mark')!;
    view.rerender(<><Probe /><EnergyMark view={energyView('drained')} /></>);
    expect(live(view.container)).toBe('false');
    expect(mark().dataset.energy).toBe('working');
    expect(view.container.querySelector<HTMLElement>('[data-energy-mark-lit]')?.style.opacity).toBe('0');
    act(() => { vi.advanceTimersByTime(MOTION_MS.swap); });
    expect(mark().dataset.energy).toBe('drained');
    expect(view.container.querySelector('[data-energy-mark-lit]')).toBeNull();
    expect(view.container.querySelector('[data-energy-mark-spark]')?.getAttribute('data-energy-mark-spark')).toBe('still');
  });
});

describe('EnergyMark spark and comet', () => {
  const stillQuery = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: matches && query.includes('reduce'), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  afterEach(() => { vi.unstubAllGlobals(); });
  const parts = (container: HTMLElement) => ({
    spark: container.querySelector<SVGElement>('[data-energy-mark-spark]'),
    comet: container.querySelector('[data-energy-mark-comet]'),
    fill: container.querySelector('[data-energy-mark-fill]'),
    animations: container.querySelectorAll('animate, animateTransform').length,
  });

  it('breathes the spark and orbits a comet only while unknown-progress work runs', () => {
    stillQuery(false);
    const { container } = render(<EnergyMark view={energyView('working')} />);
    const found = parts(container);
    expect(found.spark?.dataset.energyMarkSpark).toBe('breathing');
    expect(found.comet).not.toBeNull();
    expect(found.animations).toBe(2);
    expect(container.querySelector('animateTransform[type="scale"]')?.getAttribute('values')).toBe('1;0.88;1');
    expect(container.querySelector('animateTransform[type="scale"]')?.getAttribute('dur')).toBe('2.4s');
    // The comet keeps the spark's and the photo light's tempo: the smallest thing on screen is not the most hurried.
    expect(container.querySelector('animateTransform[type="rotate"]')?.getAttribute('dur')).toBe('2.4s');
  });

  it('keeps a still spark in the grey ring when drained, and fills the ring around a still spark for known progress', () => {
    stillQuery(false);
    const drained = render(<EnergyMark view={energyView('drained')} />);
    expect(parts(drained.container)).toMatchObject({ comet: null, fill: null, animations: 0 });
    expect(parts(drained.container).spark?.dataset.energyMarkSpark).toBe('still');
    drained.unmount();
    const known = render(<EnergyMark view={energyView('working', 0.4)} />);
    const found = parts(known.container);
    expect(found).toMatchObject({ comet: null, animations: 0 });
    expect(found.spark?.dataset.energyMarkSpark).toBe('still');
    expect(known.container.querySelector('[data-energy-mark-fill]')?.getAttribute('stroke-dasharray')).toBe('40 100');
  });

  it('draws nothing that moves under reduced motion, and shows the working state by colour', () => {
    stillQuery(true);
    const { container } = render(<EnergyMark view={energyView('working')} />);
    expect(parts(container)).toMatchObject({ comet: null, animations: 0 });
    expect(parts(container).spark?.dataset.energyMarkSpark).toBe('still');
    expect(container.querySelector<SVGElement>('[data-energy-mark-spark] path')?.style.fill).toBe('var(--ask)');
  });

  it('draws Ask\u2019s own spark, the same curve as every other Ask mark', () => {
    const { container } = render(<EnergyMark view={energyView('working')} />);
    expect(container.querySelector('[data-energy-mark-spark] path')?.getAttribute('d')).toBe(askSparkPath(0, 0, 3.4));
  });
});

describe('EnergyEdge shapes', () => {
  it('names its frame kind, cuts round bands on request, and follows an outline image when given one', () => {
    const view = render(<EnergyEdge view={energyView('working')} on="area" shape="round" />);
    const edge = () => view.container.querySelector<HTMLElement>('[data-energy-live]')!;
    expect(edge().dataset.energyOn).toBe('area');
    expect(edge().dataset.energyShape).toBe('round');
    expect([...edge().querySelectorAll<HTMLElement>('.energy-edge-ring')].map(ring => ring.dataset.energyRing)).toEqual(['bloom', 'core']);
    view.rerender(<EnergyEdge view={energyView('working')} on="area" outline="url(data:image/png;base64,AAAA)" />);
    expect(edge().dataset.energyShape).toBe('outline');
    expect(edge().style.getPropertyValue('--energy-outline')).toContain('data:image/png');
    view.rerender(<EnergyEdge view={energyView('working')} />);
    expect(edge().dataset.energyShape).toBe('frame');
    expect(edge().style.getPropertyValue('--energy-outline')).toBe('');
  });
});

describe('the drain to History after Keep', () => {
  const target = (rect: Partial<DOMRect>) => {
    const button = document.createElement('button');
    button.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}), ...rect });
    document.body.append(button);
    return button;
  };

  it('sends one light to the middle of the target, lights the target once, and removes both when they finish', () => {
    expect(playEnergyDrain({ x: 500, y: 400 }, target({ left: 1392, top: 185, width: 44, height: 44 }))).toBe(true);
    const flight = document.querySelector<HTMLElement>('.energy-drain')!, landing = document.querySelector<HTMLElement>('.energy-landing')!;
    expect([flight.style.left, flight.style.top]).toEqual(['500px', '400px']);
    expect([flight.style.getPropertyValue('--energy-dx'), flight.style.getPropertyValue('--energy-dy')]).toEqual(['914px', '-193px']);
    expect([landing.style.left, landing.style.top, landing.style.width, landing.style.height]).toEqual(['1392px', '185px', '44px', '44px']);
    expect(flight.getAttribute('aria-hidden')).toBe('true');
    act(() => { flight.dispatchEvent(new Event('animationend')); landing.dispatchEvent(new Event('animationend')); });
    expect(document.querySelectorAll('.energy-drain, .energy-landing')).toHaveLength(0);
  });

  it('does nothing without a target on screen, and never leaves an element behind where animations do not run', () => {
    expect(playEnergyDrain({ x: 1, y: 1 }, null)).toBe(false);
    expect(playEnergyDrain({ x: 1, y: 1 }, target({}))).toBe(false);
    expect(document.querySelectorAll('.energy-drain, .energy-landing')).toHaveLength(0);
    vi.useFakeTimers();
    expect(playEnergyDrain({ x: 1, y: 1 }, target({ width: 10, height: 10 }))).toBe(true);
    expect(document.querySelectorAll('.energy-drain, .energy-landing')).toHaveLength(2);
    vi.advanceTimersByTime(4000);
    expect(document.querySelectorAll('.energy-drain, .energy-landing')).toHaveLength(0);
  });
});
