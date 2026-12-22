import { generalImageSpendCopy as imageReceiptCopy } from '@/lib/automation/generalImage/imageSpend';
// @vitest-environment jsdom
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { generalImagePerformance } from './generalImagePerformanceSummary';
import { GENERAL_IMAGE_PERFORMANCE_COPY as PERFORMANCE_COPY } from './generalImagePerformanceCopy';
import { GeneralImageProgress as ProgressLine, GeneralImageProgressUsage, GeneralImageSpendLine, generalImageProgressFinished, generalImageProgressStopShown } from './GeneralImageProgress';
import type { ProgressProps } from './generalImageWorkspaceTypes';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_COPY, GENERAL_IMAGE_STATUS_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_ACTIVITY_COPY } from './generalImageLedgerCopy';
import { resetGeneralImageStepTracks } from './generalImageStageTiming';
import { GENERAL_IMAGE_PROGRESS_COPY as COPY, generalImageModelAllowanceCopy, generalImageModelReceiptCopy, generalImageSpendCopy } from './generalImageSetupCopy';

const view = (overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView => ({ taskId: 'task-1', assignmentId: 'assignment-1', step: 1, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'planning', pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: { kind: 'planner', startedAt: 1_000 }, startedAt: 1_000, deadlineAt: 61_000, tasks: [], notice: null, activeRequirementIds: [], intentRevision: 0, goal: 'Replace', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [], noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 2, inspections: 1, modelCalls: 3, imageCostMicros: 100_000, modelCostMicros: 0, modelAllowanceMicros: 5_000_000, modelReceipts: [], error: null, ...overrides });

afterEach(() => { cleanup(); vi.useRealTimers(); });

/** The status line and, as the panel places them inside its Details, usage and pace. */
function GeneralImageProgress(props: Readonly<ProgressProps>) {
  return <div><ProgressLine {...props} /><details data-panel-details="true"><summary>{GENERAL_IMAGE_COPY.details}</summary><GeneralImageProgressUsage {...props} /></details></div>;
}

describe('what a request reserved or spent', () => {
  const spend = (container: HTMLElement) => container.querySelector('[data-general-image-spend="true"]')?.textContent ?? null;
  it('names only the model limit when the image service is not allowed', () => {
    const rendered = render(<GeneralImageProgress view={view({ modelCostMicros: 21_000, imageCostMicros: 0 })} worker={null} allowanceMicros={0} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(spend(rendered.container)).toBe(generalImageSpendCopy(21_000, 5_000_000, 0, 0));
    // Ask places the spend line inside its closed Details.
    const details = rendered.container.querySelector<HTMLDetailsElement>('[data-panel-details]')!;
    expect(details.open).toBe(false);
    expect(details.contains(rendered.container.querySelector('[data-general-image-spend]'))).toBe(true);
    rendered.rerender(<GeneralImageProgress view={view({ modelCostMicros: 21_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(spend(rendered.container)).not.toContain('image service');
  });

  it('names both limits with nothing spent yet on the image service', () => {
    const rendered = render(<GeneralImageProgress view={view({ modelCostMicros: 0, imageCostMicros: 0 })} worker={null} allowanceMicros={1_000_000} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(spend(rendered.container)).toBeNull();
  });

  it('names both amounts once both are spent, agreeing with the usage details', () => {
    const rendered = render(<GeneralImageProgress view={view({ modelCostMicros: 231_000, imageCostMicros: 400_000 })} worker={null} allowanceMicros={1_000_000} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(spend(rendered.container)).toBe(generalImageSpendCopy(231_000, 5_000_000, 400_000, 1_000_000));
    // Costs use the single unified money formatter (exact cents when whole, 3 decimals otherwise) in both summary and details.
    expect(spend(rendered.container)).toContain('$0.231 of $5.00 on the model and $0.40 of $1.00 on the image service');
    fireEvent.click(screen.getByText(COPY.details));
    expect(screen.getByText(`${COPY.modelUsage}: ${generalImageModelAllowanceCopy(231_000, 5_000_000)}`)).toBeTruthy();
    expect(screen.getByText(/\$0\.40 reserved or used · \$0\.60 remaining/)).toBeTruthy();
  });

  it('leaves the line to the result once activity ends', () => {
    for (const ended of [view({ phase: 'published', activeRequest: null }), view({ phase: 'ready', activeRequest: null, tasks: [{ taskId: 'task-1', outcome: 'ready' } as GeneralImageTaskView['tasks'][number]] })]) {
      expect(generalImageProgressFinished(ended)).toBe(true);
      const rendered = render(<GeneralImageProgress view={ended} worker={null} allowanceMicros={1_000_000} onPaceChange={vi.fn()} now={() => 31_000} />);
      expect(spend(rendered.container)).toBeNull();
      rendered.unmount();
    }
    expect(generalImageProgressFinished(view({ phase: 'ready' }))).toBe(false);
    const line = render(<GeneralImageSpendLine view={view({ phase: 'published', modelCostMicros: 21_000 })} imageAllowanceMicros={1_000_000} />);
    expect(spend(line.container)).toContain('$0.10 of $1.00 on the image service');
  });
});

describe('GeneralImageProgress', () => {
  it('shows a four-step rail in the canvas pill\'s words, ticks finished steps with their measured time and keeps one Stop', () => {
    resetGeneralImageStepTracks();
    vi.useFakeTimers();
    vi.setSystemTime(15_000);
    const onStop = vi.fn();
    const onHold = vi.fn();
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now(), onStop, onHold, onCancelHold: vi.fn() };
    const rendered = render(<ProgressLine {...props} view={view({ activeRequest: { kind: 'capture', startedAt: 14_000 } })} />);
    const status = (step: string) => rendered.container.querySelector(`[data-general-image-rail-step="${step}"]`)?.getAttribute('data-general-image-rail-status');
    const words = [...rendered.container.querySelectorAll('[data-general-image-rail-step]')].map(item => item.getAttribute('data-general-image-rail-step'));
    expect(words).toEqual(['reading', 'planning', 'painting', 'checking']);
    expect(rendered.container.textContent).toContain(RESULT_COPY.photoStep.reading);
    expect(status('reading')).toBe('live');
    expect(status('checking')).toBe('todo');
    const stop = screen.getByRole('button', { name: RESULT_COPY.stop });
    stop.focus();
    const steps = [
      [20_000, 'planning', 'planner', 'planning'],
      [32_000, 'experimenting', 'experiment', 'painting'],
      [40_000, 'reviewing', 'critic', 'checking'],
    ] as const;
    for (const [at, phase, kind, live] of steps) {
      act(() => { vi.setSystemTime(at); });
      rendered.rerender(<ProgressLine {...props} view={view({ phase, requirements: [{ id: 'r', text: 'Remove the cable', status: 'open', step: null, basis: 'model' }], activeRequest: { kind, startedAt: at } })} />);
      expect(status(live)).toBe('live');
      expect(screen.getByRole('button', { name: RESULT_COPY.stop })).toBe(stop);
      expect(document.activeElement).toBe(stop);
    }
    expect(status('reading')).toBe('done');
    expect(rendered.container.querySelector('[data-general-image-rail-step="planning"]')?.textContent).toContain(COPY.stepDuration(12_000));
    expect([COPY.stepDuration(12_000), COPY.stepDuration(65_000)]).toEqual(['12 s', '1 min 5 s']);
    expect(rendered.container.querySelector('[data-general-image-rail-step="painting"]')?.textContent).toContain('8 s');
    // One clock: the canvas pill's. The rail shows no running seconds and announces nothing on its own.
    expect(rendered.container.textContent).not.toMatch(/\d+ s\b|so far/);
    expect(rendered.container.querySelector('[aria-live="polite"], [role="status"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.pauseAfterDraft }));
    expect(onHold).toHaveBeenCalledOnce();
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
    rendered.rerender(<ProgressLine {...props} view={view({ phase: 'stopped', activeRequest: null })} />);
    expect(screen.queryByRole('button', { name: RESULT_COPY.stop })).toBeNull();
  });

  it('in Ask\u2019s thread flows with the reply column: no sticky, no bleed past it, no rule, no background; the panel keeps its pinned block', () => {
    const progressClass = (inThread: boolean) => {
      const rendered = render(<ProgressLine view={view()} worker={null} now={() => 31_000} onStop={vi.fn()} inThread={inThread} />);
      const section = rendered.container.querySelector<HTMLElement>('[data-general-image-progress]')!.className.split(/\s+/);
      rendered.unmount();
      return section;
    };
    const thread = progressClass(true);
    for (const token of ['sticky', '-mx-3', 'px-3', 'border-b', 'bg-panel', 'bg-panel-raised']) expect(thread).not.toContain(token);
    expect(progressClass(false)).toEqual(expect.arrayContaining(['sticky', 'top-0', '-mx-3', 'border-b', 'px-3', 'bg-panel']));
  });

  it('in Ask\u2019s thread draws no Stop while the send seat is Stop, and one small Stop while Ask\u2019s box holds words', () => {
    const onStop = vi.fn();
    const rendered = render(<ProgressLine view={view()} worker={null} now={() => 31_000} onStop={onStop} inThread />);
    expect(screen.queryByRole('button', { name: RESULT_COPY.stop })).toBeNull();
    rendered.rerender(<ProgressLine view={view()} worker={null} now={() => 31_000} onStop={onStop} inThread composerHoldsWords />);
    const stops = screen.getAllByRole('button', { name: RESULT_COPY.stop });
    expect(stops).toHaveLength(1);
    expect(stops[0]!.className.split(/\s+/)).toContain('text-[11px]');
    // One press sends one stop; the control then says it is stopping and ignores later presses.
    fireEvent.click(stops[0]!);
    fireEvent.click(stops[0]!);
    expect(onStop).toHaveBeenCalledOnce();
    expect(stops[0]!.getAttribute('aria-disabled')).toBe('true');
    // Paused or ended, the rail draws no Stop even with words in the box.
    rendered.rerender(<ProgressLine view={view({ phase: 'stopped', activeRequest: null })} worker={null} now={() => 31_000} onStop={onStop} inThread composerHoldsWords />);
    expect(screen.queryByRole('button', { name: RESULT_COPY.stop })).toBeNull();
    // The standalone panel keeps its full-size Stop whatever Ask's box holds.
    cleanup();
    render(<ProgressLine view={view()} worker={null} now={() => 31_000} onStop={vi.fn()} />);
    expect(screen.getByRole('button', { name: RESULT_COPY.stop }).className.split(/\s+/)).not.toContain('text-[11px]');
  });

  it('draws the rail as a connected timeline: spine fills to the live step, rings for todo, still under reduced motion', () => {
    resetGeneralImageStepTracks();
    vi.useFakeTimers();
    vi.setSystemTime(15_000);
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now() };
    const live = (kind: 'capture' | 'planner' | 'experiment', at: number) => view({ phase: kind === 'experiment' ? 'experimenting' : 'planning', requirements: [{ id: 'r', text: 'Remove the cable', status: 'open', step: null, basis: 'model' }], activeRequest: { kind, startedAt: at } });
    const rendered = render(<ProgressLine {...props} view={live('capture', 14_000)} />);
    const fills = (root: HTMLElement) => [...root.querySelectorAll('[data-general-image-rail-fill]')].map(item => item.getAttribute('data-general-image-rail-fill'));
    const marks = (root: HTMLElement) => [...root.querySelectorAll('[data-general-image-rail-mark]')].map(item => item.getAttribute('data-general-image-rail-mark'));
    // Three spine segments join four dots; none is filled while the first step is live.
    expect(fills(rendered.container)).toEqual(['empty', 'empty', 'empty']);
    expect(marks(rendered.container)).toEqual(['todo', 'todo', 'todo']);
    // The live row wears its own step's glyph, moving, and an unseen energy mark
    // that keeps the top-bar Ask button lit.
    const liveRow = () => rendered.container.querySelector('[data-general-image-rail-status="live"]')!;
    expect(liveRow().querySelector('[data-general-image-rail-glyph]')?.getAttribute('data-general-image-rail-glyph')).toBe('reading');
    expect(liveRow().querySelector('[data-general-image-rail-glyph-status="live"] animate')).toBeTruthy();
    expect(liveRow().querySelector('[data-energy-mark="working"]')).toBeTruthy();
    // The live glyph is the rail's one loop: no second light travels the 1 px spine.
    expect(rendered.container.querySelector('[data-general-image-rail-heartbeat]')).toBeNull();
    expect(liveRow().querySelector('[data-general-image-rail-spine]')!.children).toHaveLength(1);
    expect([...rendered.container.querySelectorAll('[data-general-image-rail-glyph]')].map(item => item.getAttribute('data-general-image-rail-glyph'))).toEqual(['reading', 'planning', 'painting', 'checking']);
    for (const spine of rendered.container.querySelectorAll('[data-general-image-rail-spine]')) expect(spine.getAttribute('aria-hidden')).toBe('true');
    for (const [at, kind] of [[20_000, 'planner'], [32_000, 'experiment']] as const) {
      act(() => { vi.setSystemTime(at); });
      rendered.rerender(<ProgressLine {...props} view={live(kind, at)} />);
    }
    expect(fills(rendered.container)).toEqual(['full', 'full', 'empty']);
    expect(marks(rendered.container)).toEqual(['done', 'done', 'todo']);
    const filled = rendered.container.querySelector<HTMLElement>('[data-general-image-rail-fill="full"]')!;
    expect(filled.style.transition).toContain('transform var(--mo-arrive)');
    expect(filled.style.transform).toBe('scaleY(1)');
    expect(rendered.container.querySelector<HTMLElement>('[data-general-image-rail-fill="empty"]')!.style.transform).toBe('scaleY(0)');
    expect(liveRow().querySelector('[data-general-image-rail-glyph]')?.getAttribute('data-general-image-rail-glyph')).toBe('painting');
    // No transition in the rail animates a layout property.
    const source = readFileSync('src/ui/automation/agentRun/generalImage/GeneralImageProgress.tsx', 'utf8');
    expect(source.match(/transition:[^\n]*?\bheight\b[^\n]*?ms/g)).toBeNull();
    expect(rendered.container.querySelector('[data-general-image-rail-duration]')?.className).toContain('animate-fade-in');
    rendered.unmount();
    // Reduced motion removes every transition and fade.
    const calmQuery = vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    vi.stubGlobal('matchMedia', calmQuery);
    resetGeneralImageStepTracks();
    const calm = render(<ProgressLine {...props} view={live('capture', 14_000)} />);
    for (const [at, kind] of [[20_000, 'planner'], [32_000, 'experiment']] as const) {
      act(() => { vi.setSystemTime(at); });
      calm.rerender(<ProgressLine {...props} view={live(kind, at)} />);
    }
    expect(calm.container.querySelector<HTMLElement>('[data-general-image-rail-fill="full"]')?.style.transition).toBe('none');
    expect(calm.container.querySelector('[data-general-image-rail-duration]')?.className).not.toContain('animate-fade-in');
    // The still rail keeps every state by shape and colour: the live glyph is there and lit, and nothing moves.
    expect(calm.container.querySelector('[data-general-image-rail-status="live"] [data-general-image-rail-glyph-status="live"]')).toBeTruthy();
    expect(calm.container.querySelector('[data-general-image-rail-status="live"] [data-energy-mark="working"]')).toBeTruthy();
    expect(calm.container.querySelector('[data-general-image-rail] animate, [data-general-image-rail-glyph] animateTransform, [data-general-image-rail-heartbeat]')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('keeps only Stop beside the rail: Pause is a quiet button under it and the running sentence may wrap to two lines', () => {
    resetGeneralImageStepTracks();
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now(), onStop: vi.fn(), onHold: vi.fn(), onCancelHold: vi.fn() };
    const rendered = render(<ProgressLine {...props} view={view({ phase: 'experimenting', activeRequest: { kind: 'experiment', startedAt: Date.now() } })} />);
    const controls = rendered.container.querySelector('[data-general-image-run-controls]')!;
    expect([...controls.querySelectorAll('button')].map(button => button.textContent)).toEqual([RESULT_COPY.stop]);
    const pause = screen.getByRole('button', { name: COPY.pauseAfterDraft });
    const row = rendered.container.querySelector('[data-general-image-pause-row]')!;
    expect(row.contains(pause)).toBe(true);
    // On the step words' left edge (16 px glyph + 8 px gap), and without a border.
    expect(row.className).toContain('pl-6');
    expect(pause.className.split(' ')).not.toContain('border');
    const sentence = rendered.container.querySelector('[data-general-image-rail-latest]')!;
    expect(sentence.className).toContain('line-clamp-2');
    expect(sentence.className).not.toContain('truncate');
    rendered.rerender(<ProgressLine {...props} view={view({ phase: 'experimenting', holdRequested: true, activeRequest: { kind: 'experiment', startedAt: Date.now() } })} />);
    expect(row.textContent).toContain(COPY.pausing);
    expect(within(row as HTMLElement).getByRole('button', { name: COPY.cancelPause })).toBeTruthy();
  });

  it('draws a tick only for a step that finishes on screen, never again for one that was finished when the rail mounted', () => {
    resetGeneralImageStepTracks();
    vi.useFakeTimers();
    vi.setSystemTime(15_000);
    const animate = vi.fn((_frames: readonly Record<string, unknown>[]) => ({ cancel: vi.fn() }));
    const ticks = () => animate.mock.calls.filter(([frames]) => 'strokeDashoffset' in frames[0]!).length;
    const svgPrototype = SVGElement.prototype as unknown as { animate?: unknown };
    svgPrototype.animate = animate;
    try {
      const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now() };
      const live = (kind: 'capture' | 'planner' | 'experiment', at: number) => view({ phase: kind === 'experiment' ? 'experimenting' : 'planning', requirements: [{ id: 'r', text: 'Remove the cable', status: 'open', step: null, basis: 'model' }], activeRequest: { kind, startedAt: at } });
      const first = render(<ProgressLine {...props} view={live('capture', 14_000)} />);
      act(() => { vi.setSystemTime(20_000); });
      first.rerender(<ProgressLine {...props} view={live('planner', 20_000)} />);
      // Reading finished in front of the person: its tick draws, once.
      expect(ticks()).toBe(1);
      first.unmount();
      animate.mockClear();
      // The panel reopens mid-run with Reading already done: the mark is simply there, on this render and the next.
      const reopened = render(<ProgressLine {...props} view={live('planner', 20_000)} />);
      expect(reopened.container.querySelector('[data-general-image-rail-mark="done"]')).toBeTruthy();
      reopened.rerender(<ProgressLine {...props} view={live('planner', 20_000)} />);
      act(() => { vi.advanceTimersByTime(2_000); });
      expect(ticks()).toBe(0);
      act(() => { vi.setSystemTime(32_000); });
      reopened.rerender(<ProgressLine {...props} view={live('experiment', 32_000)} />);
      expect(ticks()).toBe(1);
    } finally { delete svgPrototype.animate; }
  });

  it('tints only the last-two-minutes line, with the family\u2019s timed-out mark, and leaves the rail on the panel surface', () => {
    const rendered = render(<ProgressLine view={view({ deadlineAt: 31_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />);
    const section = rendered.container.querySelector('[data-general-image-progress="true"]')!;
    expect(section.className).not.toMatch(/warn/u);
    const line = rendered.container.querySelector('[data-general-image-deadline-warning]')!;
    expect(line.className).toContain('bg-warn-surface');
    expect(line.querySelector('[data-engine-state-mark="timed-out"]')?.getAttribute('width')).toBe('14');
    expect(line.querySelector('.lucide')).toBeNull();
  });

  it('in Ask\u2019s thread keeps the final-minute warning in the panel (notices) and out of the live row\u2019s opened body', () => {
    const warned = view({ deadlineAt: 31_000 });
    const notices = render(<ProgressLine variant="notices" view={warned} worker={null} now={() => 1_000} />);
    expect(notices.container.querySelector('[data-general-image-deadline-warning]')).not.toBeNull();
    expect(notices.container.querySelector('[data-general-image-rail]')).toBeNull();
    expect(notices.container.querySelector('[data-general-image-pause-row]')).toBeNull();
    expect(notices.container.querySelector('[data-ask-stop]')).toBeNull();
    expect(notices.container.querySelector('[data-general-image-progress]')!.className).not.toContain('sticky');
    notices.unmount();
    const body = render(<ProgressLine variant="body" view={warned} worker={null} now={() => 1_000} onHold={vi.fn()} />);
    expect(body.container.querySelector('[data-general-image-rail]')).not.toBeNull();
    expect(body.container.querySelector('[data-general-image-deadline-warning]')).toBeNull();
    // The row above the opened body already says the running sentence, so the rail does not say it again.
    expect(body.container.querySelector('[data-general-image-rail-latest]')).toBeNull();
    expect(body.container.querySelector('[data-general-image-rail-quiet]')).toBeNull();
    // The row's mark is the one mover: the live step's drawing keeps the Ask hue and stands still.
    const liveGlyph = () => body.container.querySelector<SVGElement>('[data-general-image-rail-status="live"] svg')!;
    expect(liveGlyph().style.color).toBe('var(--ask)');
    expect(liveGlyph().querySelector('animate, animateTransform, animateMotion')).toBeNull();
    body.unmount();
    // The pinned panel's rail is untouched: its live step still moves.
    const pinned = render(<ProgressLine view={warned} worker={null} now={() => 1_000} onHold={vi.fn()} />);
    expect(pinned.container.querySelector('[data-general-image-rail-status="live"] svg')!.querySelector('animate, animateTransform, animateMotion')).not.toBeNull();
    pinned.unmount();
    // Nothing to warn about: the notices draw nothing at all.
    expect(render(<ProgressLine variant="notices" view={view({ deadlineAt: null })} worker={null} now={() => 1_000} />).container.innerHTML).toBe('');
  });

  it('gives a fresh draft its sentence even when the critic starts right after it', () => {
    resetGeneralImageStepTracks();
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const entry = (sequence: number, event: GeneralImageTaskView['journal'][number]['event']) => ({ sequence, at: Date.now(), event, taskId: 'task-1', step: 1, stage: 'plan' as const, summary: '' });
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now() };
    const first = entry(1, 'task-started');
    const rendered = render(<ProgressLine {...props} view={view({ deadlineAt: null, journal: [first] })} />);
    const latest = () => rendered.container.querySelector('[data-general-image-rail-latest]')?.textContent ?? null;
    act(() => { vi.advanceTimersByTime(2_000); });
    const drafted = entry(2, 'candidate');
    // The critic starts 50 ms after the draft is logged, so the pure sentence already names the critic.
    rendered.rerender(<ProgressLine {...props} view={view({ deadlineAt: null, phase: 'reviewing', journal: [first, drafted], candidates: [{ id: 'c1' } as GeneralImageTaskView['candidates'][number]], activeRequest: { kind: 'critic', startedAt: Date.now() + 50 } })} />);
    act(() => { vi.advanceTimersByTime(0); });
    expect(latest()).toBe('Draft 1 is on the photo');
    act(() => { vi.advanceTimersByTime(1_200); });
    expect(latest()).toBe('Draft 1 is on the photo');
    act(() => { vi.advanceTimersByTime(400); });
    expect(latest()).toBe('Comparing it with your request');
  });

  it('says what is running in a person\u2019s words under the running step, changing at most once every 1.5 s', () => {
    resetGeneralImageStepTracks();
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    const entry = (sequence: number, event: GeneralImageTaskView['journal'][number]['event']) => ({ sequence, at: Date.now(), event, taskId: 'task-1', step: 1, stage: 'plan' as const, summary: '' });
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => Date.now() };
    const first = entry(1, 'task-started');
    const rendered = render(<ProgressLine {...props} view={view({ journal: [first] })} />);
    const latest = () => rendered.container.querySelector('[data-general-image-rail-latest]')?.textContent ?? null;
    // The planner started at 1 s: nine quiet seconds show no number, the tenth does, and the ledger's words never appear.
    // No part is named yet, so the step is Reading and the sentence reads with it.
    expect(rendered.container.querySelector('[data-general-image-rail-status="live"]')?.getAttribute('data-general-image-rail-step')).toBe('reading');
    expect(latest()).toBe('Looking at your photo and your words');
    expect(latest()).not.toBe(GENERAL_IMAGE_ACTIVITY_COPY['task-started']);
    act(() => { vi.advanceTimersByTime(1_000); });
    expect(latest()).toBe('Looking at your photo and your words · 0:10');
    expect(rendered.container.querySelector('[data-general-image-rail-quiet]')?.className).toContain('numeric');
    // A narrow column breaks the line before the dot, never between the number and its unit.
    expect(rendered.container.querySelector('[data-general-image-rail-quiet]')?.className).toContain('whitespace-nowrap');
    expect(rendered.container.querySelector('[data-general-image-rail-quiet]')?.textContent).toBe('· 0:10');
    const second = entry(2, 'inspect');
    rendered.rerender(<ProgressLine {...props} view={view({ journal: [first, second] })} />);
    act(() => { vi.advanceTimersByTime(0); });
    expect(latest()).toBe('Looking closer');
    act(() => { vi.advanceTimersByTime(500); });
    rendered.rerender(<ProgressLine {...props} view={view({ journal: [first, second, entry(3, 'verdict')] })} />);
    expect(latest()).toBe('Looking closer');
    act(() => { vi.advanceTimersByTime(1_100); });
    expect(latest()).toBe('Check finished');
    expect(rendered.container.querySelector('[data-general-image-rail-latest]')?.getAttribute('aria-hidden')).toBe('true');
    expect(rendered.container.querySelector('[data-general-image-rail-latest]')?.className).toContain('animate-fade-in');
    rendered.unmount();
    // Reduced motion: the same sentence, simply there.
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const calm = render(<ProgressLine {...props} view={view({ journal: [first] })} />);
    const calmLine = calm.container.querySelector<HTMLElement>('[data-general-image-rail-latest]')!;
    expect(calmLine.textContent).toBe('Looking at your photo and your words · 0:11');
    expect(calmLine.className).not.toContain('animate-fade-in');
    expect(calmLine.style.animationDuration).toBe('');
    vi.unstubAllGlobals();
  });

  it('uses plain nouns for attempt outcomes, draft identifiers, notes and review routes', () => {
    const attempt = { sequence: 1, at: 1, kind: 'experiment', requirementIds: ['req-1'], outcome: 'candidate',
      candidateId: 'candidate-1', repeatOf: null, changedPixels: 1, outsideMaskDelta: null, verdict: 'accepted',
      note: 'The critic checked the candidate for this task.' } as const;
    const receipt = { taskId: 'task-1', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'expert-critic', model: 'review-model',
      reservedMicros: 21_000, usage: null } as const;
    const { container } = render(<GeneralImageProgress view={view({ attempts: [attempt], modelReceipts: [receipt] })}
      worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />);
    for (const label of [GENERAL_IMAGE_COPY.details, COPY.details, PERFORMANCE_COPY.title, COPY.modelReceipts]) {
      fireEvent.click(screen.getByText(label));
    }
    expect(screen.getByText(COPY.attemptDraft('1'))).toBeTruthy();
    expect(screen.getByText(COPY.attemptNote(attempt.note))).toBeTruthy();
    expect(container.textContent).not.toMatch(/\b(?:candidates?|critics?|tasks?)\b/i);
  });

  it('keeps the factual request and time strip visible while usage starts in a closed disclosure', () => { const rendered = render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={500_000} onPaceChange={vi.fn()} now={() => 31_000} />); expect(rendered.container.querySelector('[data-general-image-rail]')).toBeTruthy(); expect(screen.getByText(RESULT_COPY.photoStep.reading, { exact: true })).toBeTruthy(); expect(within(screen.getByRole('region', { name: COPY.progress })).getByLabelText(COPY.timeLeft).textContent).toBe('0:30'); expect(rendered.container.querySelector('[aria-live="polite"]')).toBeNull(); const summary = screen.getByText(COPY.details); const details = summary.closest('details'); expect(details?.open).toBe(false); fireEvent.click(summary); expect(details?.open).toBe(true); expect(screen.getByText(/3 \/ 24 model calls used/)).toBeTruthy(); expect(screen.getByText(/\$0\.10 reserved or used · \$0\.40 remaining/)).toBeTruthy(); });
  it('keeps model spending separate from image services and discloses routed receipts on demand', () => {
    const routine = { taskId: 'task-1', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'routine-model', reservedMicros: 21_000, usage: { inputTokens: 1_000, outputTokens: 200, cachedInputTokens: 0, cacheWriteTokens: 1_000, estimatedCostMicros: 425 } };
    const repair = { ...routine, route: 'repair' as const, model: 'repair-model', reservedMicros: 210_000, usage: null };
    render(<GeneralImageProgress view={view({ modelCostMicros: 231_000, modelAllowanceMicros: 5_000_000, modelReceipts: [routine, repair] })} worker={null} allowanceMicros={500_000} onPaceChange={vi.fn()} now={() => 31_000} />);
    fireEvent.click(screen.getByText(COPY.details));
    expect(screen.getByText(`${COPY.modelUsage}: ${generalImageModelAllowanceCopy(231_000, 5_000_000)}`)).toBeTruthy();
    expect(screen.getByText(COPY.imageUsage, { exact: false })).toBeTruthy();
    const receiptSummary = screen.getByText(COPY.modelReceipts);
    expect(receiptSummary.closest('details')?.open).toBe(false);
    fireEvent.click(receiptSummary);
    expect(screen.getByText(COPY.modelReceiptMeaning)).toBeTruthy();
    expect(screen.getByText(generalImageModelReceiptCopy(routine))).toBeTruthy();
    expect(screen.getByText(generalImageModelReceiptCopy(repair))).toBeTruthy();
    expect(generalImageModelReceiptCopy(routine)).toContain(COPY.modelEstimate('$0.001'));
    expect(generalImageModelReceiptCopy(repair)).toContain(COPY.modelUsageUnknown);
  });
  it('names a running step in plain words when no request is in flight, and moves the review clock into the details once an outcome is recorded', () => {
    const rendered = render(<GeneralImageProgress view={view({ phase: 'experimenting', activeRequest: null })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(rendered.container.querySelector('[data-general-image-rail-status="live"]')?.getAttribute('data-general-image-rail-step')).toBe('painting');
    const recorded = view({ phase: 'ready', activeRequest: null, deadlineAt: 600_000, tasks: [{ taskId: 'task-1', outcome: 'ready' } as GeneralImageTaskView['tasks'][number]] });
    rendered.rerender(<GeneralImageProgress view={recorded} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(screen.queryByRole('region', { name: COPY.progress })).toBeNull();
    const details = rendered.container.querySelector('[data-panel-details="true"]')!;
    expect(details.contains(screen.getByLabelText(COPY.reviewTimeLeft))).toBe(true);
    expect(within(details as HTMLElement).getByText(COPY.recordedOutcomeTime)).toBeTruthy();
    // In its final minute a result that can still be kept says so in the open.
    rendered.rerender(<GeneralImageProgress view={{ ...recorded, deadlineAt: 61_000 }} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />);
    expect(within(screen.getByRole('region', { name: COPY.progress })).getByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeTruthy();
  });
  it('names the paused state one way: Paused before the hold point, the time limit keeps running, and one Pause name in the rail and the action bar', () => {
    for (const [holdPoint, sentence] of [['before-planner', 'Paused before planning the next step.'], ['before-critic', 'Paused before the draft is checked.'],
      ['before-image-edit', 'Paused before the image service is called.']] as const) {
      const rendered = render(<ProgressLine view={view({ phase: 'held', activeRequest: null, holdPoint })} worker={null} now={() => 31_000} />);
      const held = screen.getByText(`${sentence} The time limit keeps running.`);
      expect(held.className).toBe('text-[12px] leading-4 text-primary');
      const paused = rendered.container.querySelectorAll('[data-general-image-paused-mark]');
      expect(paused).toHaveLength(1);
      expect(paused[0]!.querySelector('animate, animateTransform')).toBeNull();
      // The sentence already says Paused; the bare word is not stacked above it.
      expect(screen.queryByText(COPY.stage.paused, { exact: true })).toBeNull();
      expect(rendered.container.textContent).not.toMatch(/\bHeld\b|\bhold\b/);
      rendered.unmount();
    }
    expect([GENERAL_IMAGE_COPY.holdAtNextStep, GENERAL_IMAGE_COPY.cancelHold]).toEqual([COPY.pauseAfterDraft, COPY.cancelPause]);
  });
  it('uses a non-live timer and shows held time semantics with or without a concrete boundary', () => { const rendered = render(<GeneralImageProgress view={view({ phase: 'held', activeRequest: null, holdPoint: 'before-planner' })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />); expect(within(screen.getByRole('region', { name: COPY.progress })).getByLabelText(COPY.timeLeft).getAttribute('aria-live')).toBe('off'); expect(screen.getByText('Paused before planning the next step. The time limit keeps running.')).toBeTruthy(); expect(screen.getByText(COPY.taskTimeContinues, { exact: false })).toBeTruthy(); expect(screen.queryByText(COPY.stage.paused, { exact: true })).toBeNull(); rendered.rerender(<GeneralImageProgress view={view({ phase: 'held', activeRequest: null, holdPoint: null })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />); expect(screen.getByText(COPY.taskTimeContinues)).toBeTruthy(); expect(screen.getByText(COPY.stage.paused, { exact: true })).toBeTruthy(); expect(screen.getByText(COPY.taskTimeContinues).className).toBe('text-[11px] leading-4 text-secondary'); });
  it('refreshes the visible timer without requiring a task-view update', () => { vi.useFakeTimers(); let current = 31_000; render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => current} />); current = 32_000; act(() => { vi.advanceTimersByTime(1_000); }); expect(within(screen.getByRole('region', { name: COPY.progress })).getByLabelText(COPY.timeLeft).textContent).toBe('0:29'); });
  it('keeps the final-minute warning visible before the disclosure opens only for a live task phase', () => { const rendered = render(<GeneralImageProgress view={view({ deadlineAt: 31_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />); expect(screen.getByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeTruthy(); expect(rendered.container.querySelector('.border-warn-border')).toBeTruthy(); rendered.rerender(<GeneralImageProgress view={view({ phase: 'published', activeRequest: null, deadlineAt: 31_000 })} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 1_000} />); expect(screen.queryByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeNull(); expect(rendered.container.querySelector('.border-warn-border')).toBeNull(); });
  it.each(['published', 'stopped', 'expired', 'failed'] as const)('stops the clock at %s while retaining usage and pace', phase => {
    vi.useFakeTimers();
    const now = vi.fn(() => 1_000);
    const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now };
    const rendered = render(<GeneralImageProgress {...props} view={view()} />);
    expect(vi.getTimerCount()).toBe(1);
    rendered.rerender(<GeneralImageProgress {...props} view={view({ phase, deadlineAt: 31_000 })} />);
    expect(vi.getTimerCount()).toBe(0);
    now.mockClear();
    act(() => { vi.advanceTimersByTime(2_000); });
    expect(now).not.toHaveBeenCalled();
    expect(rendered.container.querySelector('[data-general-image-now]')).toBeNull();
    expect(screen.queryByText(GENERAL_IMAGE_STATUS_COPY[phase], { exact: true })).toBeNull();
    expect(screen.queryByLabelText(COPY.timeLeft)).toBeNull();
    expect(rendered.container.querySelector('.animate-spin')).toBeNull();
    fireEvent.click(screen.getByText(COPY.details));
    expect(screen.getByRole('combobox', { name: COPY.pace })).toBeTruthy();
    expect(screen.getByText(/3 \/ 24 model calls used/)).toBeTruthy();
    act(() => { vi.runOnlyPendingTimers(); });
    expect(vi.getTimerCount()).toBe(0);
    rendered.rerender(<GeneralImageProgress {...props} view={view()} />);
    // The status line ticks, and the open usage disclosure ticks for its own elapsed time until it is closed.
    expect(vi.getTimerCount()).toBe(2);
    fireEvent.click(screen.getByText(COPY.details));
    act(() => { vi.runOnlyPendingTimers(); });
    expect(vi.getTimerCount()).toBe(1);
    rendered.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
  it('forwards every selected pace and keeps historical verdicts neutral after steering', () => { const onPaceChange = vi.fn(); const accepted = { sequence: 1, at: 1, kind: 'experiment' as const, requirementIds: ['req-1'], outcome: 'candidate' as const, candidateId: 'candidate-1', repeatOf: null, changedPixels: 1, outsideMaskDelta: null, verdict: 'accepted' as const, note: 'Accepted local measurement.' }; const revised = { ...accepted, sequence: 2, requirementIds: ['req-2'], candidateId: 'candidate-2', verdict: 'revise' as const, note: 'Revision requested.' }; const unreviewed = { ...accepted, sequence: 3, requirementIds: ['req-3'], candidateId: 'candidate-3', verdict: 'unreviewed' as const, note: 'No visual evidence shared.' }; const shown = (pace: 'until-accepted' | 'each-candidate') => <GeneralImageProgress view={view({ intentRevision: 1, attempts: [accepted, revised, unreviewed], noProgressStreak: 2, pace })} worker={null} allowanceMicros={null} onPaceChange={onPaceChange} now={() => 1_000} />; const { rerender } = render(shown('until-accepted')); const summary = screen.getByText(COPY.details); expect(summary.closest('details')?.open).toBe(false); fireEvent.click(summary); const select = screen.getByRole('combobox', { name: COPY.pace }); chooseSelectOption(select, GENERAL_IMAGE_COPY.paceUntilComplete); chooseSelectOption(select, GENERAL_IMAGE_COPY.paceEachCandidate); rerender(shown('each-candidate')); chooseSelectOption(screen.getByRole('combobox', { name: COPY.pace }), GENERAL_IMAGE_COPY.paceUntilAccepted); expect(onPaceChange).toHaveBeenNthCalledWith(1, 'until-complete'); expect(onPaceChange).toHaveBeenNthCalledWith(2, 'each-candidate'); expect(onPaceChange).toHaveBeenNthCalledWith(3, 'until-accepted'); expect(screen.getByText(COPY.attempts(3))).toBeTruthy(); expect(screen.getByText(COPY.attemptMeaning(3, 2))).toBeTruthy(); expect(screen.getByText(COPY.attemptEntry(2, revised.kind, revised.outcome))).toBeTruthy(); expect(screen.getByText(COPY.attemptRequirements(revised.requirementIds), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptReview(revised.verdict), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptReview(unreviewed.verdict), { exact: false })).toBeTruthy(); expect(screen.getByText(COPY.attemptDraft('1'))).toBeTruthy(); expect(screen.getByText(COPY.attemptNote(accepted.note))).toBeTruthy(); expect(screen.queryByText(/made no progress|requirements complete|current intent/i)).toBeNull(); });
});


describe('recorded task performance', () => {
  it('keeps performance details closed and labels timing and receipt limits', () => {
    const rendered = render(<GeneralImageProgress view={view()} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} />);
    const summary = screen.getByText(PERFORMANCE_COPY.title);
    expect(summary.closest('details')?.open).toBe(false);
    fireEvent.click(screen.getByText(COPY.details));
    fireEvent.click(summary);
    expect(screen.getByText(PERFORMANCE_COPY.elapsed(30_000))).toBeTruthy();
    expect(screen.getByText(PERFORMANCE_COPY.elapsedMeaning)).toBeTruthy();
    expect(screen.getByText(PERFORMANCE_COPY.receiptMeaning)).toBeTruthy();
    expect(screen.getByText(PERFORMANCE_COPY.noReceipts)).toBeTruthy();
    expect(rendered.container.querySelector('[aria-live="polite"]')).toBeNull();
  });
  it('uses only the matching task summary for terminal elapsed and leaves absent timing unknown', () => {
    const stopped = view({ phase: 'stopped' });
    expect(generalImagePerformance(stopped, 900_000).elapsedMs).toBeNull();
    const summary = { taskId: 'task-1', step: 1, outcome: 'stopped' as const, startedAt: 1_000, endedAt: 11_000, modelCalls: 3, experiments: 2, inspections: 1, candidates: 0, keptStep: null, lateResultsIgnored: 0 };
    expect(generalImagePerformance({ ...stopped, tasks: [summary] }, 900_000).elapsedMs).toBe(10_000);
    expect(generalImagePerformance({ ...stopped, tasks: [{ ...summary, taskId: 'old-task' }] }, 900_000).elapsedMs).toBeNull();
    expect(generalImagePerformance(view({ startedAt: null }), 900_000).elapsedMs).toBeNull();
  });
  it('pairs only recorded current-task hold boundaries without inventing request durations', () => {
    const entry = { sequence: 1, taskId: 'task-1', step: 1, at: 2_000, stage: 'plan' as const, summary: '', event: 'hold' as const };
    const metrics = generalImagePerformance(view({ journal: [
      { ...entry, taskId: 'old-task' },
      { ...entry, sequence: 2, event: 'resume', at: 3_000 },
      { ...entry, sequence: 3, at: 4_000 },
      { ...entry, sequence: 4, event: 'resume', at: 9_000 },
      { ...entry, sequence: 5, at: 10_000 },
    ] }), 31_000);
    expect(metrics.heldMs).toBe(5_000);
    expect(metrics.completedHolds).toBe(1);
    expect(metrics.openHold).toBe(true);
    expect(metrics.stages).toEqual([{ stage: 'plan', count: 4 }]);
  });
  it('keeps unknown usage reservations separate from observed estimates across assignment receipts', () => {
    const receipt = { taskId: 'old-task', intentEpoch: 0, policyId: 'a'.repeat(64), route: 'routine' as const, model: 'routine-model', reservedMicros: 21_000, usage: { inputTokens: 1_000, outputTokens: 200, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 425 } };
    const metrics = generalImagePerformance(view({ modelReceipts: [receipt, { ...receipt, taskId: 'task-1', usage: null }, { ...receipt, route: 'critic', usage: null }] }), 31_000);
    expect(metrics.routes).toEqual([
      { route: 'routine', count: 2, observedCount: 1, estimatedMicros: 425, unknownCount: 1, unknownReservedMicros: 21_000 },
      { route: 'critic', count: 1, observedCount: 0, estimatedMicros: 0, unknownCount: 1, unknownReservedMicros: 21_000 },
    ]);
  });
});


it('surfaces a review deadline below two minutes and hides it above the boundary', () => {
  const ready = view({ phase: 'ready', activeRequest: null, deadlineAt: 121_000, tasks: [{ taskId: 'task-1', outcome: 'ready' } as GeneralImageTaskView['tasks'][number]] });
  const props = { worker: null, allowanceMicros: null, onPaceChange: vi.fn(), now: () => 1_000 };
  const rendered = render(<ProgressLine {...props} view={ready} />);
  expect(screen.queryByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeNull();
  rendered.rerender(<ProgressLine {...props} view={{ ...ready, deadlineAt: 120_999 }} />);
  expect(screen.getByText(GENERAL_IMAGE_COPY.finalMinuteWarning)).toBeTruthy();
});

 it('shows actual image spend, provider usage, and the over-cap stop beside a finished result', () => {
  const receipt = {chargedMicros:308925,reservedMicros:250000,costStatus:'actual' as const,usage:{textInputTokens:500,imageInputTokens:1000,cachedTextInputTokens:100,cachedImageInputTokens:200,imageOutputTokens:10000}};
  const shown=render(<GeneralImageSpendLine view={view({phase:'stopped',imageCostMicros:308925,imageReceipts:[receipt]})} imageAllowanceMicros={1000000} />);
  expect(shown.container.textContent).toContain(imageReceiptCopy(receipt));
 });

it('states that reservations can be exceeded beside the detailed spend',()=>{
 const rendered=render(<GeneralImageSpendLine view={view()} imageAllowanceMicros={1000000}/>);
 expect(rendered.container.textContent).toContain('could exceed the image cap');
 expect(rendered.container.textContent).not.toContain('upper bound');
});

describe('which Stop the panel shows', () => {
  const phases: readonly GeneralImageTaskView['phase'][] = ['idle', 'planning', 'experimenting', 'reviewing', 'needs-input', 'ready', 'partial', 'unsupported', 'expired', 'stopped', 'held', 'failed', 'publishing', 'published'];
  it.each(phases)('reports the Progress Stop exactly as it renders for %s', phase => {
    const current = view({ phase, deadlineAt: 10_000_000 });
    render(<ProgressLine view={current} worker={null} allowanceMicros={null} onPaceChange={vi.fn()} now={() => 31_000} onStop={vi.fn()} />);
    const rendered = screen.queryAllByRole('button', { name: RESULT_COPY.stop }).length === 1;
    expect(generalImageProgressStopShown(current)).toBe(rendered);
    // The action bar's Stop takes over exactly when work is paused (held) or waiting on the person.
    expect(rendered).toBe(['planning', 'experimenting', 'reviewing', 'publishing'].includes(phase));
  });
});
