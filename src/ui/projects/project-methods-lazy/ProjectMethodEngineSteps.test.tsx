// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_ENGINE_PIP_CAP, PROJECT_ENGINE_STEPS_COPY as STEPS, ProjectMethodEngineSteps, ProjectMethodSampleSkeletons,
  projectEngineSegmentStates, projectEngineStepStates, type ProjectMethodEngineStepsProps } from './ProjectMethodEngineSteps';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const stubReducedMotion = (reduce: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
  addEventListener: vi.fn(), removeEventListener: vi.fn() }));
const animate = vi.fn(() => ({ cancel: vi.fn() }));
const idle: ProjectMethodEngineStepsProps = { activity: null, call: 0, failed: false, done: false };
const nodes = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-project-engine-step]')].map(node => node.dataset.projectEngineStep);
const segments = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-project-engine-segment]')];
const keyframeNames = () => animate.mock.calls.map(call => Object.keys((call as unknown as [Record<string, unknown>[]])[0][0] ?? {}).join(','));

beforeEach(() => {
  stubReducedMotion(false);
  animate.mockClear();
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); Reflect.deleteProperty(Element.prototype, 'animate'); });

describe('projectEngineStepStates', () => {
  it('lights the three steps in turn and fills the line behind each finished one', () => {
    expect(projectEngineStepStates(idle)).toEqual(['waiting', 'waiting', 'waiting']);
    expect(projectEngineStepStates({ ...idle, ready: true })).toEqual(['done', 'waiting', 'waiting']);
    expect(projectEngineStepStates({ ...idle, activity: 'preparing' })).toEqual(['active', 'waiting', 'waiting']);
    expect(projectEngineStepStates({ ...idle, activity: 'writing' })).toEqual(['done', 'active', 'waiting']);
    expect(projectEngineStepStates({ ...idle, activity: 'trial' })).toEqual(['done', 'done', 'active']);
    expect(projectEngineStepStates({ ...idle, done: true })).toEqual(['done', 'done', 'done']);
    expect(projectEngineSegmentStates(['done', 'active', 'waiting'])).toEqual(['filled', 'empty']);
    expect(projectEngineSegmentStates(['done', 'done', 'done'])).toEqual(['filled', 'filled']);
  });

  it('puts a failure on the step that last ran, and on writing when the previews are still on screen', () => {
    expect(projectEngineStepStates({ ...idle, failed: true, last: 'preparing' })).toEqual(['failed', 'waiting', 'waiting']);
    expect(projectEngineStepStates({ ...idle, failed: true, last: 'writing' })).toEqual(['done', 'failed', 'waiting']);
    expect(projectEngineStepStates({ ...idle, failed: true, last: 'trial' })).toEqual(['done', 'done', 'failed']);
    expect(projectEngineStepStates({ ...idle, failed: true, last: 'preparing', ready: true })).toEqual(['done', 'failed', 'waiting']);
    expect(projectEngineStepStates({ ...idle, failed: true })).toEqual(['done', 'failed', 'waiting']);
    // A live step wins over a stale failure flag.
    expect(projectEngineStepStates({ ...idle, failed: true, activity: 'preparing' })).toEqual(['active', 'waiting', 'waiting']);
    expect(projectEngineSegmentStates(['done', 'failed', 'waiting'])).toEqual(['dashed', 'empty']);
    expect(projectEngineSegmentStates(['done', 'done', 'failed'])).toEqual(['filled', 'dashed']);
  });
});

describe('ProjectMethodEngineSteps', () => {
  it('names the three steps in order and marks the live one for assistive technology; the drawings are hidden', () => {
    const { container } = render(<ProjectMethodEngineSteps {...idle} activity="writing" call={1} />);
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([STEPS.preparing, STEPS.writing, STEPS.trial]);
    expect(screen.getAllByRole('listitem').map(item => item.getAttribute('aria-current'))).toEqual([null, 'step', null]);
    for (const svg of container.querySelectorAll('svg')) expect(svg.closest('[aria-hidden="true"]')).not.toBeNull();
    for (const node of container.querySelectorAll('[data-project-engine-step]')) expect(node.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws each node state for each activity', () => {
    const { container, rerender } = render(<ProjectMethodEngineSteps {...idle} />);
    expect(nodes(container)).toEqual(['waiting', 'waiting', 'waiting']);
    expect(container.querySelector('[data-energy-mark]')).toBeNull();
    expect(container.querySelector('[data-project-engine-tick]')).toBeNull();

    rerender(<ProjectMethodEngineSteps {...idle} activity="preparing" />);
    expect(nodes(container)).toEqual(['active', 'waiting', 'waiting']);
    expect(container.querySelector('[data-project-engine-step-name="preparing"] [data-energy-mark="working"]')).not.toBeNull();
    expect(segments(container).map(segment => segment.dataset.projectEngineSegment)).toEqual(['empty', 'empty']);

    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={0} />);
    expect(nodes(container)).toEqual(['done', 'active', 'waiting']);
    expect(container.querySelector('[data-project-engine-step-name="preparing"] [data-project-engine-tick]')).not.toBeNull();
    expect(container.querySelector('[data-project-engine-step-name="writing"] [data-energy-mark="working"]')).not.toBeNull();
    expect(segments(container).map(segment => segment.dataset.projectEngineSegment)).toEqual(['filled', 'empty']);
    expect(segments(container)[0]?.querySelector<HTMLElement>('[data-project-engine-fill]')?.style.transform).toBe('scaleX(1)');
    expect(segments(container)[1]?.querySelector<HTMLElement>('[data-project-engine-fill]')?.style.transform).toBe('scaleX(0)');

    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" call={2} />);
    expect(nodes(container)).toEqual(['done', 'done', 'active']);
    expect(container.querySelectorAll('[data-energy-mark]')).toHaveLength(1);

    rerender(<ProjectMethodEngineSteps {...idle} call={2} done />);
    expect(nodes(container)).toEqual(['done', 'done', 'done']);
    expect(container.querySelectorAll('[data-project-engine-tick]')).toHaveLength(3);
    expect(container.querySelector('[data-energy-mark]')).toBeNull();
    expect(container.querySelector<HTMLElement>('[data-project-engine-steps]')?.dataset.projectEngineSteps).toBe('done');
    // Done is the success hue, as in Ask's rail; the Ask hue is kept for the live node and the filled line.
    for (const glyph of container.querySelectorAll('[data-project-engine-step-glyph="done"]')) expect(glyph.getAttribute('class')).toBe('text-success');
  });

  it('draws the tick only for a step that finishes on screen, never for one that was already done', () => {
    const { rerender } = render(<ProjectMethodEngineSteps {...idle} ready />);
    expect(keyframeNames()).toEqual([]);
    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" ready />);
    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" />);
    expect(keyframeNames()).toEqual(['strokeDasharray,strokeDashoffset']);
  });

  it('shows one pip per engine call on the second line while writing, and none before or after', () => {
    const { container, rerender } = render(<ProjectMethodEngineSteps {...idle} activity="preparing" call={3} />);
    const pips = () => container.querySelectorAll<HTMLElement>('[data-project-engine-pip]');
    expect(pips()).toHaveLength(0);
    for (const call of [0, 1, 2, 4, PROJECT_ENGINE_PIP_CAP]) {
      rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={call} />);
      expect(pips()).toHaveLength(call);
      for (const pip of pips()) expect(segments(container)[1]?.contains(pip)).toBe(true);
      expect(container.querySelector('[data-project-engine-pip="more"]')).toBeNull();
    }
    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={PROJECT_ENGINE_PIP_CAP + 3} />);
    expect(pips()).toHaveLength(PROJECT_ENGINE_PIP_CAP);
    expect([...pips()].map(pip => pip.dataset.projectEnginePipMotion)).toEqual(['still', 'still', 'still', 'still', 'still', 'pulsing']);
    expect(animate.mock.calls.some(call => (call as unknown as [unknown, { iterations?: number }])[1].iterations === Infinity)).toBe(true);
    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" call={PROJECT_ENGINE_PIP_CAP + 3} />);
    expect(pips()).toHaveLength(0);
  });

  it('draws a failure as a warn node with the stem and dot, and dashes the line into it', () => {
    const { container, rerender } = render(<ProjectMethodEngineSteps {...idle} activity="writing" call={1} />);
    rerender(<ProjectMethodEngineSteps {...idle} call={1} failed />);
    expect(nodes(container)).toEqual(['done', 'failed', 'waiting']);
    const failed = container.querySelector('[data-project-engine-step-glyph="failed"]')!;
    expect(failed.getAttribute('class')).toContain('text-warn');
    expect(failed.querySelector('path')?.getAttribute('d')).toBe('M8 4.9V8.4');
    expect(failed.querySelector('circle[r="0.9"]')).not.toBeNull();
    const [into, after] = segments(container);
    expect(into?.dataset.projectEngineSegment).toBe('dashed');
    expect(into?.querySelector('line')?.getAttribute('stroke-dasharray')).toBe('2 3');
    expect(into?.querySelector<HTMLElement>('[data-project-engine-fill]')?.style.transform).toBe('scaleX(0)');
    expect(after?.querySelector('line')?.getAttribute('stroke-dasharray')).toBeNull();
    expect(container.querySelector('[data-project-engine-pip]')).toBeNull();
    expect(screen.getByText(STEPS.writing).className).toContain('text-warn');

    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" />);
    rerender(<ProjectMethodEngineSteps {...idle} failed />);
    expect(nodes(container)).toEqual(['done', 'done', 'failed']);
    expect(segments(container).map(segment => segment.dataset.projectEngineSegment)).toEqual(['filled', 'dashed']);
  });

  it('puts Stop beside the writing node only while writing can be stopped, and runs the handler at once', () => {
    const onStop = vi.fn();
    const { container, rerender } = render(<ProjectMethodEngineSteps {...idle} activity="preparing" onStop={onStop} />);
    expect(screen.queryByRole('button', { name: COPY.engineStop })).toBeNull();
    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={1} />);
    expect(screen.queryByRole('button', { name: COPY.engineStop })).toBeNull();
    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={1} onStop={onStop} />);
    const stop = screen.getByRole('button', { name: COPY.engineStop });
    const writing = container.querySelector('[data-project-engine-step-name="writing"]')!;
    // In document order: the writing node, then Stop, then the line the pips sit on.
    expect(writing.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.compareDocumentPosition(segments(container)[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(stop.closest('[aria-hidden="true"]')).toBeNull();
    expect(stop.querySelector('[data-project-engine-stop-glyph] rect')?.getAttribute('rx')).toBe('1.25');
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" onStop={onStop} />);
    expect(screen.queryByRole('button', { name: COPY.engineStop })).toBeNull();
  });

  it('is still under reduced motion: the same shapes, whole, with no animation started and no moving mark', () => {
    stubReducedMotion(true);
    const { container, rerender } = render(<ProjectMethodEngineSteps {...idle} activity="preparing" />);
    rerender(<ProjectMethodEngineSteps {...idle} activity="writing" call={PROJECT_ENGINE_PIP_CAP + 2} onStop={vi.fn()} />);
    expect(nodes(container)).toEqual(['done', 'active', 'waiting']);
    expect(container.querySelector('[data-project-engine-tick]')).not.toBeNull();
    const fill = segments(container)[0]?.querySelector<HTMLElement>('[data-project-engine-fill]');
    expect(fill?.style.transform).toBe('scaleX(1)');
    expect(fill?.style.transition).toBe('none');
    expect(container.querySelectorAll('[data-project-engine-pip]')).toHaveLength(PROJECT_ENGINE_PIP_CAP);
    expect(container.querySelector('[data-project-engine-pip-motion="pulsing"]')).toBeNull();
    expect(container.querySelector('[data-project-engine-pip="more"]')).not.toBeNull();
    rerender(<ProjectMethodEngineSteps {...idle} done />);
    expect(container.querySelectorAll('[data-project-engine-tick]')).toHaveLength(3);
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('animate, animateTransform, animateMotion')).toBeNull();
  });
});

describe('ProjectMethodSampleSkeletons', () => {
  it('holds one sheen frame per sample with its name, in the grid the previews use', () => {
    const { container } = render(<ProjectMethodSampleSkeletons titles={['One', 'Two', 'Three']} />);
    const list = screen.getByRole('list');
    expect(list.className).toBe('grid grid-cols-3 gap-2 sm:grid-cols-5');
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['One', 'Two', 'Three']);
    expect(container.querySelectorAll('[data-skeleton-sheen]')).toHaveLength(3);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('the pulsing pip', () => {
  it('breathes on half the loop tempo, pauses while the tab is hidden and stops when writing ends', () => {
    const loop = { playState: 'running', cancel: vi.fn(), pause: vi.fn(), play: vi.fn(), addEventListener: vi.fn() };
    animate.mockImplementation(((_frames: unknown, options: { iterations?: number }) => (options.iterations === Infinity ? loop : { cancel: vi.fn() })) as never);
    const { rerender } = render(<ProjectMethodEngineSteps {...idle} activity="writing" call={PROJECT_ENGINE_PIP_CAP + 1} />);
    expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: 1200, iterations: Infinity }));
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    setVisibility('hidden');
    expect(loop.pause).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    rerender(<ProjectMethodEngineSteps {...idle} activity="trial" call={PROJECT_ENGINE_PIP_CAP + 1} />);
    expect(loop.cancel).toHaveBeenCalled();
    animate.mockImplementation(() => ({ cancel: vi.fn() }));
  });
});
