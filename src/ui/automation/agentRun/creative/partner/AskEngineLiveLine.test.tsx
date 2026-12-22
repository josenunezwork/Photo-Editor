// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_PROGRESS_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSetupCopy';
import { resetGeneralImageStepTracks } from '@/ui/automation/agentRun/generalImage/generalImageStageTiming';

import { createGeneralImageThreadLiveLineSource, GeneralImageThreadLiveLine } from '@/ui/automation/agentRun/generalImage/GeneralImageThreadLiveLine';

import { AskEngineLiveLine, AskEngineTaskLiveLine } from './AskEngineLiveLine';
import { ASK_LIVE_LINE_COPY as COPY } from './askLiveLineCopy';

const plain = (text: string | null | undefined) => (text ?? '').replaceAll(' ', ' ');
const row = () => document.querySelector<HTMLElement>('[data-ask-engine-live-line]')!;
const dots = () => Array.from(document.querySelectorAll('[data-ask-live-dot]')).map(dot => dot.getAttribute('data-ask-live-dot'));
const time = () => plain(document.querySelector('[data-ask-live-time]')?.textContent);

const view = (overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'planning', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: { kind: 'planner', startedAt: 1_000 }, startedAt: 1_000, deadlineAt: null, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'Remove the sign', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

afterEach(() => { cleanup(); vi.useRealTimers(); vi.resetModules(); resetGeneralImageStepTracks(); localStorage.clear(); sessionStorage.clear(); });

describe('AskEngineLiveLine', () => {
  it('is one row: what it is doing, the elapsed time and the usual time, with no Stop of its own', () => {
    render(<AskEngineLiveLine phase="painting" doing="Drafting the new background" startedAt={0} usualMs={120_000} now={() => 42_000}><p>rail</p></AskEngineLiveLine>);
    expect(row().getAttribute('data-ask-engine-live-line')).toBe('timing');
    expect(document.querySelector('[data-ask-live-sentence]')!.textContent).toBe('Drafting the new background');
    expect(time()).toBe('· 0:42 of about 2 min');
    expect(dots()).toEqual(['done', 'done', 'live', 'todo']);
    expect(document.querySelector('[data-ask-stop]')).toBeNull();
    expect(screen.queryByRole('button', { name: /stop/iu })).toBeNull();
  });

  it('keeps the time on one line with tabular figures while the sentence is the part that truncates', () => {
    render(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={120_000} now={() => 42_000} />);
    const clock = document.querySelector('[data-ask-live-time]')!;
    expect(clock.className).toContain('whitespace-nowrap');
    expect(clock.className).toContain('shrink-0');
    expect(clock.className).toContain('tabular-nums');
    expect(clock.textContent).not.toContain(' ');
    expect(clock.getAttribute('aria-hidden')).toBe('true');
    expect(document.querySelector('[data-ask-live-sentence]')!.className).toContain('truncate');
  });

  it('fades a new sentence in when the words change, and keeps the same one still while only the clock ticks', () => {
    const shown = render(<AskEngineLiveLine phase="painting" doing="Waiting for the image service" startedAt={0} usualMs={120_000} now={() => 42_000} />);
    const first = document.querySelector('[data-ask-live-sentence]')!;
    expect(first.className).toContain('animate-fade-in');
    expect(first.className).toContain('motion-reduce:animate-none');
    shown.rerender(<AskEngineLiveLine phase="painting" doing="Waiting for the image service" startedAt={0} usualMs={120_000} now={() => 43_000} />);
    expect(document.querySelector('[data-ask-live-sentence]')).toBe(first);
    shown.rerender(<AskEngineLiveLine phase="checking" doing="Comparing it with your request" startedAt={0} usualMs={120_000} now={() => 43_000} />);
    expect(document.querySelector('[data-ask-live-sentence]')).not.toBe(first);
    expect(document.querySelector('[data-ask-live-sentence]')!.textContent).toBe('Comparing it with your request');
  });

  it('keeps the rail hidden until the row is opened, and hides it again', () => {
    render(<AskEngineLiveLine phase="planning" startedAt={0} usualMs={null} now={() => 5_000}><p data-rail="true">rail</p></AskEngineLiveLine>);
    expect(document.querySelector('[data-rail]')).toBeNull();
    const opener = screen.getByRole('button', { name: `${COPY.stepOf(COPY.step.planning, 2, 4)}. ${COPY.showSteps}` });
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(opener);
    expect(document.querySelector('[data-rail]')).toBeTruthy();
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    expect(opener.getAttribute('aria-controls')).toBe(document.querySelector('[data-ask-live-body]')!.id);
    // The words open and close it for a pointer too.
    fireEvent.click(document.querySelector('[data-ask-live-words]')!);
    expect(document.querySelector('[data-rail]')).toBeNull();
  });

  it('draws the running step as a pill, hollow when paused, and says Steps with a chevron that turns when open', () => {
    const dot = (status: string) => document.querySelector<HTMLElement>(`[data-ask-live-dot="${status}"]`)!;
    const shown = render(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={null} now={() => 5_000}><p>rail</p></AskEngineLiveLine>);
    expect(dot('live').className).toContain('w-3.5');
    expect(dot('live').className).toContain('bg-ask');
    expect(dot('live').className).toContain('transition-[width,background-color]');
    expect(dot('live').className).toContain('duration-[var(--mo-enter)]');
    expect(dot('done').className).toContain('w-1.5');
    expect(dot('todo').className).toContain('w-1.5');
    const opener = document.querySelector<HTMLElement>('[data-ask-live-dots]')!;
    // The visible word does not change the button's name.
    expect(opener.getAttribute('aria-label')).toBe(`${COPY.stepOf(COPY.step.painting, 3, 4)}. ${COPY.showSteps}`);
    expect(opener.textContent).toBe(COPY.steps);
    const chevron = opener.querySelector('svg')!;
    expect(chevron.getAttribute('width')).toBe('12');
    expect(chevron.getAttribute('class')).not.toContain('rotate-90');
    fireEvent.click(opener);
    expect(opener.querySelector('svg')!.getAttribute('class')).toContain('rotate-90');
    shown.rerender(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={null} now={() => 5_000} paused><p>rail</p></AskEngineLiveLine>);
    expect(dot('live').className).toContain('w-3.5');
    expect(dot('live').className).toContain('border-[var(--text-secondary)]');
    expect(dot('live').className).toContain('bg-transparent');
    expect(dot('live').className).not.toContain('bg-[var(--text-secondary)]');
  });

  it('joins the dots with lines that fill up to the running step, and holds them where a pause left them', () => {
    const links = () => [...document.querySelectorAll('[data-ask-live-link]')].map(item => item.getAttribute('data-ask-live-link'));
    const shown = render(<AskEngineLiveLine phase="reading" startedAt={0} usualMs={null} now={() => 0} />);
    expect(links()).toEqual(['ahead', 'ahead', 'ahead']);
    shown.rerender(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={null} now={() => 0} />);
    expect(links()).toEqual(['reached', 'reached', 'ahead']);
    shown.rerender(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={null} now={() => 0} paused />);
    expect(links()).toEqual(['reached', 'reached', 'ahead']);
    shown.rerender(<AskEngineLiveLine phase="done" startedAt={0} usualMs={null} now={() => 0} />);
    expect(links()).toEqual(['reached', 'reached', 'reached']);
    for (const fill of document.querySelectorAll('[data-ask-live-link] > span')) expect(fill.className).toContain('motion-reduce:transition-none');
  });

  it('ticks from elapsed alone, to late, to the keep-working sentence said once', () => {
    vi.useFakeTimers();
    let current = 10_000;
    render(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={60_000} now={() => current} />);
    expect(time()).toBe('· 0:10 of about 1 min');
    expect(document.querySelector('[data-ask-live-keep-working]')).toBeNull();
    current = 90_000;
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(row().getAttribute('data-ask-engine-live-line')).toBe('past');
    expect(plain(row().querySelector('[data-ask-live-words]')!.textContent)).toBe('Still drafting· 1:30, longer than usual');
    expect(document.querySelector('[data-ask-live-keep-working]')).toBeNull();
    current = 125_000;
    act(() => { vi.advanceTimersByTime(1_000); });
    current = 130_000;
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(document.querySelectorAll('[data-ask-live-keep-working]')).toHaveLength(1);
    expect(document.querySelector('[data-ask-live-keep-working]')!.textContent).toBe(COPY.keepWorking);
  });

  it('shows the elapsed time alone with no usual time, the stand-in label when asked, and a still Paused line', () => {
    const shown = render(<AskEngineLiveLine phase="reading" startedAt={0} usualMs={null} now={() => 42_000} standIn />);
    expect(time()).toBe('· 0:42');
    expect(document.querySelector('[data-ask-live-stand-in]')!.textContent).toBe('Quick preview · the engine’s result will replace it');
    // With nothing to open, the dots are a picture of the step, not a button.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('img', { name: COPY.stepOf(COPY.step.reading, 1, 4) })).toBeTruthy();
    shown.rerender(<AskEngineLiveLine phase="painting" startedAt={0} usualMs={10_000} now={() => 42_000} paused />);
    expect(document.querySelector('[data-ask-live-sentence]')!.textContent).toBe(COPY.paused);
    expect(row().getAttribute('data-ask-engine-live-line')).toBe('elapsed');
    expect(document.querySelector('[data-ask-live-stand-in]')).toBeNull();
  });
});

describe('AskEngineTaskLiveLine', () => {
  it('reads the step and the start from the task, and opens to today’s rail and Pause without a second Stop', async () => {
    const onHold = vi.fn();
    render(<AskEngineTaskLiveLine view={view()} worker={null} now={() => 43_000} onHold={onHold} parts={<p data-parts="true">parts</p>} />);
    // The planner's first call, before the request has any parts, is still Reading: the rail's own reading of it.
    expect(dots()).toEqual(['live', 'todo', 'todo', 'todo']);
    expect(document.querySelector('[data-ask-live-sentence]')!.textContent).toBe(COPY.doing.reading);
    // A removal has a usual time before this device has timed one.
    expect(time()).toBe('· 0:42 of about 5 min');
    expect(document.querySelector('[data-general-image-rail]')).toBeNull();
    fireEvent.click(document.querySelector('[data-ask-live-dots]')!);
    // The rail is the image task's own; it loads on demand when the line opens.
    await waitFor(() => expect(document.querySelector('[data-general-image-rail]')).toBeTruthy());
    expect(document.querySelector('[data-general-image-progress]')!.getAttribute('data-general-image-progress-variant')).toBe('body');
    expect(document.querySelector('[data-general-image-progress]')!.className).not.toContain('sticky');
    expect(document.querySelector('[data-parts]')).toBeTruthy();
    expect(document.querySelector('[data-ask-stop]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_PROGRESS_COPY.pauseAfterDraft }));
    expect(onHold).toHaveBeenCalledTimes(1);
  });

  it('puts a given Stop at the row\u2019s end, which stops once and never opens the row; none while paused', () => {
    const onStop = vi.fn();
    const shown = render(<AskEngineTaskLiveLine view={view()} worker={null} now={() => 43_000} onStop={onStop} parts={<p>parts</p>} />);
    const stop = document.querySelector<HTMLButtonElement>('[data-ask-live-words] [data-ask-live-stop] [data-ask-stop]')!;
    expect(stop.textContent).toContain(COPY.stop);
    fireEvent.click(stop);
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(row().getAttribute('data-ask-live-open')).toBe('false');
    shown.rerender(<AskEngineTaskLiveLine view={view({ phase: 'held', holdRequested: true, activeRequest: null })} worker={null} now={() => 43_000} onStop={onStop} />);
    expect(document.querySelector('[data-ask-live-stop]')).toBeNull();
  });

  it('leaves a fading copy where the row stood when work ends, instead of blinking out', () => {
    const offsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent');
    const animate = Element.prototype.animate as typeof Element.prototype.animate | undefined;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', { configurable: true, get: () => document.body });
    const frames: Keyframe[][] = [];
    Element.prototype.animate = function (keyframes: Keyframe[]) {
      frames.push(keyframes);
      return { addEventListener: () => undefined, cancel: () => undefined } as unknown as Animation;
    } as typeof Element.prototype.animate;
    try {
      const shown = render(<div><AskEngineTaskLiveLine view={view()} worker={null} now={() => 43_000} /></div>);
      expect(document.querySelector('[inert]')).toBeNull();
      shown.rerender(<div><AskEngineTaskLiveLine view={view({ phase: 'published', activeRequest: null })} worker={null} /></div>);
      expect(document.querySelector('[data-ask-engine-live-line]')).toBeNull();
      const ghost = document.querySelector<HTMLElement>('[inert]')!;
      expect(ghost.getAttribute('aria-hidden')).toBe('true');
      expect(ghost.textContent).toContain(COPY.doing.reading);
      expect(frames.at(-1)!.at(-1)!.opacity).toBe(0);
    } finally {
      if (offsetParent) Object.defineProperty(HTMLElement.prototype, 'offsetParent', offsetParent);
      if (animate) Element.prototype.animate = animate; else delete (Element.prototype as { animate?: unknown }).animate;
    }
  });

  it('draws nothing once the task is no longer working', () => {
    render(<AskEngineTaskLiveLine view={view({ phase: 'published', activeRequest: null })} worker={null} />);
    expect(document.querySelector('[data-ask-engine-live-line]')).toBeNull();
  });
});

describe('the moment after Keep', () => {
  it('has one name in the row, the steps and on the photo; the bar keeps its own Keeping\u2026', async () => {
    const { GENERAL_IMAGE_CANVAS_RESULT_COPY } = await import('@/ui/automation/agentRun/generalImage/generalImageCanvasResultCopy');
    const { ASK_DRAFT_BAR_COPY } = await import('./askDraftBarCopy');
    expect(COPY.finishing).toBe('Keeping at full size');
    expect(GENERAL_IMAGE_PROGRESS_COPY.stage.saving).toBe('Keeping at full size');
    expect(GENERAL_IMAGE_CANVAS_RESULT_COPY.keepingOnPhoto).toBe('Keeping at full size');
    expect(Object.values(ASK_DRAFT_BAR_COPY)).toContain('Keeping…');
    render(<AskEngineTaskLiveLine view={view({ phase: 'publishing', activeRequest: null })} worker={null} now={() => 43_000} />);
    expect(document.querySelector('[data-ask-live-sentence]')!.textContent).toBe('Keeping at full size');
  });
});

describe('the small lines under the engine row', () => {
  it('share one size and one left edge, in the order stand-in, keep working, route', () => {
    const source = createGeneralImageThreadLiveLineSource();
    source.write({ view: view({ activeRequest: { kind: 'experiment', startedAt: 0 }, phase: 'experimenting', startedAt: 0 }), worker: null, standIn: true, now: () => 700_000, routeLine: 'Runs on this device' });
    render(<GeneralImageThreadLiveLine source={source} />);
    const lines = Array.from(document.querySelectorAll<HTMLElement>('[data-ask-live-stand-in], [data-ask-live-keep-working], [data-ask-turn-route]'));
    expect(lines.map(line => line.hasAttribute('data-ask-live-stand-in') ? 'stand-in' : line.hasAttribute('data-ask-live-keep-working') ? 'keep-working' : 'route'))
      .toEqual(['stand-in', 'keep-working', 'route']);
    for (const line of lines) expect(line.className).toMatch(/(^| )text-\[11px\] leading-4 text-secondary/u);
    expect(lines[0]!.className).toContain('pl-5');
    expect(lines[1]!.className).toContain('pl-5');
    // The route line sits outside the row, so its edge is the row's px-1 plus pl-5.
    expect(lines[2]!.className).toContain('pl-6');
    expect(lines[2]!.className).not.toContain('px-1');
  });
});

describe('generalImageUsualMs', () => {
  it('is unknown for an ordinary edit until this device has timed one, then its median', async () => {
    const { generalImageUsualMs, recordEngineEstimate } = await import('@/ui/automation/agentRun/generalImage/generalImageEstimate');
    const worker = { provider: 'fixture', model: 'usual', imageService: null };
    expect(generalImageUsualMs(worker, 'other')).toBeNull();
    expect(generalImageUsualMs(worker, 'removal')).toBe(300_000);
    expect(generalImageUsualMs(null, 'paid-edit')).toBe(150_000);
    for (const [index, ms] of [40_000, 100_000, 60_000].entries()) {
      recordEngineEstimate(worker, { taskId: `usual-${String(index)}`, phase: 'ready', startedAt: 1_000, imageCostMicros: 0, modelReceipts: [], goal: 'Brighten it' }, 1_000 + ms);
    }
    expect(generalImageUsualMs(worker, 'other')).toBe(60_000);
    // A removal is timed apart from other edits, so it keeps its own usual time.
    expect(generalImageUsualMs(worker, 'removal')).toBe(300_000);
  });
});
