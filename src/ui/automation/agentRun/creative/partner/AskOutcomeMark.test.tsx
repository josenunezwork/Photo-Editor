// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { EngineStateMark } from '@/ui/automation/agentRun/generalImage/EngineStateMark';
import { AskCanvasStatus } from './AskCanvasStatus';
import { ASK_REFUSAL_COPY, askStageCopy } from './askCopy';
import { ASK_OUTCOME_KINDS, AskAvailableMark, AskOutcomeMark, AskOutcomeSeat, askOutcomeKind, askOutcomeKindForRefusal, useAskOutcomeRetry, type AskOutcomeKind } from './AskOutcomeMark';

afterEach(() => { cleanup(); vi.useRealTimers(); });

const EXPECTED: Readonly<Record<CreativeAssignmentRefusalV1, AskOutcomeKind>> = {
  'invalid-input': 'note', unsupported: 'cannot', 'mark-removal-not-isolated': 'cannot', 'mask-hides-photo': 'note', 'turn-hides-backdrop': 'note',
  'needs-source': 'needs-you', 'needs-target': 'needs-you', 'needs-clarification': 'needs-you',
  'stale-source': 'needs-you', 'stale-attempt': 'needs-you', 'stale-frame': 'needs-you', 'stale-region': 'needs-you', 'stale-context': 'needs-you',
  'ownership-changed': 'note', 'proof-unavailable': 'note', capacity: 'note', 'clause-budget': 'note', cancelled: 'stopped', busy: 'note',
  'permission-required': 'needs-you', 'allowance-exhausted': 'note', 'provider-unavailable': 'retry', 'recovery-required': 'note',
  'publication-refused': 'note', 'invalid-plan': 'cannot', 'internal-failure': 'retry',
};

/** Every absolute point a path visits (M, L, H, V, Q and the end of A), which is all these glyphs use. */
function pathPoints(d: string): [number, number][] {
  const points: [number, number][] = [];
  let x = 0; let y = 0;
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/gu)) {
    const n = (rest ?? '').match(/-?\d*\.?\d+/gu)?.map(Number) ?? [];
    if (command === 'Z') continue;
    if (command === 'H') { x = n[0]!; points.push([x, y]); continue; }
    if (command === 'V') { y = n[0]!; points.push([x, y]); continue; }
    if (command === 'A') { x = n[5]!; y = n[6]!; points.push([x, y]); continue; }
    if (command !== 'M' && command !== 'L' && command !== 'Q') throw new Error(`Unexpected path command ${String(command)}`);
    for (let i = 0; i + 1 < n.length; i += 2) { x = n[i]!; y = n[i + 1]!; points.push([x, y]); }
  }
  return points;
}

describe('askOutcomeKind', () => {
  it('maps every refusal sentence to its kind', () => {
    for (const refusal of Object.keys(ASK_REFUSAL_COPY) as CreativeAssignmentRefusalV1[]) {
      expect(askOutcomeKindForRefusal(refusal), refusal).toBe(EXPECTED[refusal]);
      expect(askOutcomeKind(ASK_REFUSAL_COPY[refusal]), refusal).toBe(EXPECTED[refusal]);
    }
  });

  it('reads the sentence Stop leaves as stopped, not as a plain note', () => {
    expect(askOutcomeKind(askStageCopy(creativeAssignmentViewFixtureV1({ execution: 'stopped' })))).toBe('stopped');
  });

  it('reads a line the table does not hold as a note', () => {
    expect(askOutcomeKind('Ask can’t change that part of the area yet.')).toBe('note');
    expect(askOutcomeKind('')).toBe('note');
    expect(askOutcomeKind(null)).toBe('note');
    expect(askOutcomeKindForRefusal(null)).toBe('note');
  });
});

describe('AskOutcomeMark', () => {
  it.each(ASK_OUTCOME_KINDS)('draws %s on the grid, hidden from screen readers, in the current colour', kind => {
    const { container } = render(<AskOutcomeMark kind={kind} />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-ask-outcome-mark')).toBe(kind);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(Number(svg.getAttribute('stroke-width'))).toBeCloseTo(1.5 * 16 / 14, 5);
    expect(svg.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    expect(svg.innerHTML).not.toMatch(/var\(--|#[0-9a-f]{3,6}|rgb/iu);
    // Stroked shapes keep their centre lines inside 2.25..13.75; a filled shape is ink and may reach 1.5..14.5.
    for (const shape of svg.querySelectorAll('path, circle, rect')) {
      const filled = shape.getAttribute('fill') === 'currentColor';
      const [low, high] = filled ? [1.5, 14.5] : [2.25, 13.75];
      const points: [number, number][] = shape.tagName === 'path' ? pathPoints(shape.getAttribute('d')!)
        : shape.tagName === 'circle' ? (() => { const [cx, cy, r] = ['cx', 'cy', 'r'].map(name => Number(shape.getAttribute(name))) as [number, number, number]; return [[cx - r, cy - r], [cx + r, cy + r]] as [number, number][]; })()
        : (() => { const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(name => Number(shape.getAttribute(name))) as [number, number, number, number]; return [[x, y], [x + w, y + h]] as [number, number][]; })();
      expect(points.length).toBeGreaterThan(0);
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(low); expect(x).toBeLessThanOrEqual(high);
        expect(y).toBeGreaterThanOrEqual(low); expect(y).toBeLessThanOrEqual(high);
      }
    }
  });

  it('tells the kinds apart by shape, not colour', () => {
    const shapes = ASK_OUTCOME_KINDS.map(kind => { const view = render(<AskOutcomeMark kind={kind} />); const html = view.container.querySelector('svg')!.innerHTML; view.unmount(); return html; });
    expect(new Set(shapes).size).toBe(ASK_OUTCOME_KINDS.length);
    // Refused is one drawing for Ask and the image engine: the ring with a level bar.
    const cannot = render(<AskOutcomeMark kind="cannot" />).container.querySelector('svg')!;
    const refused = render(<EngineStateMark kind="refused" size={14} />).container.querySelector('svg')!;
    expect(cannot.querySelector('path')!.getAttribute('d')).toBe(refused.querySelector('path')!.getAttribute('d'));
    expect(cannot.querySelector('circle')!.getAttribute('r')).toBe(refused.querySelector('circle')!.getAttribute('r'));
  });

  it('draws the available mark as the shared ring and tick, still where nothing can animate', () => {
    const { container } = render(<AskAvailableMark draw />);
    const svg = container.querySelector('[data-ask-available-mark]')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('circle')?.getAttribute('r')).toBe('5.75');
    const tick = svg.querySelector('path')!;
    expect(tick.getAttribute('d')).toBe('M5.2 8.3l2 2 3.6-4');
    expect(tick.getAttribute('stroke-dasharray')).toBeNull();
  });
});

function Row({ line, disabled = false, onSend }: Readonly<{ line: string; disabled?: boolean; onSend: () => void }>) {
  const retry = useAskOutcomeRetry(line);
  return <div data-row="true" onClickCapture={retry.onClickCapture}>
    <AskOutcomeSeat kind={askOutcomeKind(line)} reveal phase={retry.phase} onTurned={retry.onTurned} working={<i data-working="true" />} />
    <button type="button" data-ask-outcome-retry="true" aria-disabled={disabled || undefined} onClick={onSend}>Try Again</button>
    <button type="button" data-other="true">Other</button>
  </div>;
}

describe('the outcome seat after Try Again', () => {
  const line = ASK_REFUSAL_COPY['internal-failure'];
  const seat = () => document.querySelector('[data-ask-outcome-seat]')!;

  it('never shows the working mark from the press alone, and still lets the chip send (the still form: no Web Animations here)', () => {
    const onSend = vi.fn();
    render(<Row line={line} onSend={onSend} />);
    expect(seat().getAttribute('data-ask-outcome-seat')).toBe('still');
    expect(seat().querySelector('[data-ask-outcome-mark="retry"]')).not.toBeNull();
    fireEvent.click(document.querySelector('[data-ask-outcome-retry]')!);
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(seat().getAttribute('data-ask-outcome-seat')).toBe('still');
    expect(seat().querySelector('[data-working]')).toBeNull();
  });

  it('does not move for a chip that cannot send, or for another control in the row', () => {
    render(<Row line={line} disabled onSend={vi.fn()} />);
    fireEvent.click(document.querySelector('[data-ask-outcome-retry]')!);
    fireEvent.click(document.querySelector('[data-other]')!);
    expect(seat().getAttribute('data-ask-outcome-seat')).toBe('still');
  });

  it('turns once where it can animate, then rests on the still mark', () => {
    const turn: { onfinish: (() => void) | null; cancel: () => void } = { onfinish: null, cancel: vi.fn() };
    const animate = vi.fn(() => turn);
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      render(<Row line={line} onSend={vi.fn()} />);
      expect(animate).toHaveBeenLastCalledWith([{ opacity: 0, transform: 'scale(0.6)' }, { opacity: 1, transform: 'scale(1)' }], expect.objectContaining({ duration: 240 }));
      fireEvent.click(document.querySelector('[data-ask-outcome-retry]')!);
      expect(seat().getAttribute('data-ask-outcome-seat')).toBe('turning');
      expect(animate).toHaveBeenLastCalledWith([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], expect.objectContaining({ duration: 320 }));
      act(() => { turn.onfinish?.(); });
      expect(seat().getAttribute('data-ask-outcome-seat')).toBe('still');
      expect(seat().querySelector('[data-working]')).toBeNull();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });

  it('starts a new line with its own still mark, even mid-turn', () => {
    const turn: { onfinish: (() => void) | null; cancel: () => void } = { onfinish: null, cancel: vi.fn() };
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: vi.fn(() => turn) });
    try {
      const view = render(<Row line={line} onSend={vi.fn()} />);
      fireEvent.click(document.querySelector('[data-ask-outcome-retry]')!);
      expect(seat().getAttribute('data-ask-outcome-seat')).toBe('turning');
      view.rerender(<Row line={ASK_REFUSAL_COPY['provider-unavailable']} onSend={vi.fn()} />);
      expect(seat().getAttribute('data-ask-outcome-seat')).toBe('still');
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
    }
  });
});

describe('the strip beside the photo', () => {
  it('wears the outcome mark and a neutral border for a failure only', () => {
    const view = creativeAssignmentViewFixtureV1();
    const shown = render(<AskCanvasStatus view={{ ...view, execution: 'rendering' }} onInput={vi.fn()} onRequestReview={vi.fn()} />);
    const strip = () => document.querySelector('[data-ask-canvas-status]')!;
    expect(strip().className).toContain('border-ask');
    expect(strip().querySelector('[data-ask-outcome-mark]')).toBeNull();
    shown.rerender(<AskCanvasStatus view={{ ...view, refusal: 'internal-failure' }} onInput={vi.fn()} onRequestReview={vi.fn()} />);
    expect(strip().className).toContain('border-border');
    expect(strip().className).not.toContain('border-ask');
    const mark = strip().querySelector('[data-ask-outcome-mark]')!;
    expect(mark.getAttribute('data-ask-outcome-mark')).toBe('retry');
    expect(strip().firstElementChild?.contains(mark)).toBe(true);
    expect(strip().querySelector('[role="status"]')?.contains(mark)).toBe(false);
  });
});
