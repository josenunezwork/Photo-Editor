// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AGENT_WORKSPACE_SHORT_MAX_HEIGHT } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_SHORT_CHROME, ASK_SHORT_CHROME_MAX_HEIGHT, AskWorkspaceFrame } from './AskWorkspaceFrame';

afterEach(cleanup);

/**
 * jsdom has no layout, so the behavioural proof for CP1 §3 lives in the browser
 * canary (`tests/e2e/cp-ui.editor-canary.spec.ts`, which presses
 * `document.elementFromPoint` at each control's own centre at 720 × 500 and
 * 320 × 720). What this file holds is the structure that canary depends on: the
 * four bands, which of them may give room back, and the fact that resizing
 * never reparents the textarea.
 */
function frame(presentation: 'column' | 'sheet-review' | 'sheet-peek' | 'editor-panels') {
  return (
    <AskWorkspaceFrame
      body={<p>Body</p>}
      composer={<textarea data-ask-composer="true" defaultValue="unsent words" readOnly />}
      decision={<button type="button">Keep</button>}
      header={<h2 id="ask-title">Ask</h2>}
      presentation={presentation}
      titleId="ask-title"
    />
  );
}

function band(name: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-ask-${name}-band="true"]`);
  expect(element, `${name} band`).not.toBeNull();
  return element!;
}

describe('AskWorkspaceFrame', () => {
  it('keeps the decision and the composer pinned and lets only the header give room back', () => {
    render(frame('column'));

    // The header is the one band allowed to shrink: it scrolls inside its own
    // band rather than pushing the decision or the composer off screen.
    expect(band('header').className).toContain('shrink');
    expect(band('header').className).not.toContain('shrink-0');
    expect(band('header').className).toContain('overflow-y-auto');

    // The one current decision is never what gets pushed off, and a long
    // recovery card cannot become the whole column either.
    expect(band('decision').className).toContain('shrink-0');
    expect(band('decision').className).toContain('max-h-[45%]');
    expect(band('decision').className).toContain(ASK_SHORT_CHROME.decisionCap);

    // Belt to that braces: even if an intrinsic minimum pushes content past the
    // frame, the submit stays at the bottom of the scrollport.
    expect(band('composer').className).toContain('sticky');
    expect(band('composer').className).toContain('bottom-0');
    expect(band('composer').className).toContain('shrink-0');
  });

  it('gives the body every spare pixel without letting it starve the composer', () => {
    render(frame('column'));
    const body = screen.getByText('Body').parentElement;

    expect(body?.className).toContain('flex-1');
    // A floor, not a reservation: `min-h-64` was the reservation, and at a
    // 500 px layout viewport it was what put the composer below the fold.
    expect(body?.className).toContain('min-h-24');
    expect(body?.className).not.toContain('min-h-64');
    // R94 — and it gives that floor back on a short column, from the shared rule.
    expect(body?.className).toContain(ASK_SHORT_CHROME.bodyFloor);
  });

  it('hides the frame for peek and editor panels without unmounting the composer', () => {
    const view = render(frame('column'));
    const composer = screen.getByRole('textbox');
    expect(document.querySelector('[data-ask-experience="true"]')?.hasAttribute('hidden')).toBe(false);

    for (const presentation of ['sheet-peek', 'editor-panels', 'sheet-review', 'column'] as const) {
      view.rerender(frame(presentation));
      const hidden = presentation === 'sheet-peek' || presentation === 'editor-panels';
      const section = document.querySelector('[data-ask-experience="true"]');
      expect(section?.getAttribute('data-ask-presentation')).toBe(presentation);
      expect(section?.hasAttribute('hidden'), presentation).toBe(hidden);
      // Same node throughout: a reparent would take the unsent words with it.
      expect(screen.getByRole('textbox', { hidden: true })).toBe(composer);
      expect((composer as HTMLTextAreaElement).value).toBe('unsent words');
    }
  });

  it('gives an active task the full body height and leaves its actions to the task', () => {
    render(<AskWorkspaceFrame body={<div>Task</div>} composer={<textarea />} decision={<button type="button">Keep</button>}
      header={<h2 id="ask-title">Ask</h2>} presentation="column" titleId="ask-title" taskWorkspaceActive />);

    expect(screen.getByText('Task').parentElement?.className).toContain('min-h-0');
    expect(screen.getByText('Task').parentElement?.className).toContain('overflow-hidden');
    expect(document.querySelector('[data-ask-decision-band="true"]')).toBeNull();
    expect(document.querySelector('[data-ask-composer-band="true"]')).toBeNull();
  });
});

/**
 * R94. The frame, the header and the composer each hold part of the same
 * decision — how much room the chrome gives back on a short layout — and before
 * R94 each held its own copy of the number. Three copies keyed to 640 while the
 * shell had stopped agreeing with them is how 1440 × 660 ended up with a
 * scrolling header band and an unpressable Show Editor Panels. These are the
 * pins that keep the three from drifting again; the behaviour itself is proven
 * in the browser canary, because jsdom has no layout and no media queries.
 */
describe('Ask short-chrome threshold', () => {
  it('keys every compaction rule to one measured threshold', () => {
    const prefix = `[@media(max-height:${ASK_SHORT_CHROME_MAX_HEIGHT.toString()}px)]:`;
    const rules = Object.values(ASK_SHORT_CHROME);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of rules) {
      for (const utility of rule.split(' ')) expect(utility.startsWith(prefix), utility).toBe(true);
    }
  });

  it('compacts above the height at which the workspace becomes a sheet, and says which number is which', () => {
    // CP18 re-measured after the public Ask shell added its 44 px Autopilot
    // row: 1440 × 801 now has a 229/248 scrolling header band, while 820
    // restores it to 248/248. Moving this threshold means measuring again.
    expect(ASK_SHORT_CHROME_MAX_HEIGHT).toBe(820);
    // The two thresholds are separate on purpose (ledger decision 1, 2026-09-07):
    // the sheet threshold did not move, so between them the workspace keeps its
    // column AND compacts its chrome.
    expect(ASK_SHORT_CHROME_MAX_HEIGHT).toBeGreaterThan(AGENT_WORKSPACE_SHORT_MAX_HEIGHT);
  });
});
