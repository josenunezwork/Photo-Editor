// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AgentLookFindingV1 } from '@/lib/automation/agent/agentLookFinding';

import { AgentLookFindings } from './AgentLookFindings';
import {
  AGENT_LOOK_APPROVE_COPY,
  AGENT_LOOK_CANCEL_COPY,
  AGENT_LOOK_EXPLAINER_COPY,
  AGENT_LOOK_LOADING_COPY,
  AGENT_LOOK_REGION_NAME_COPY,
} from './agentLookCopy';

afterEach(cleanup);

function finding(id: string, ordinal: 1 | 2 | 3): AgentLookFindingV1 {
  return Object.freeze({
    version: 'agent-look-finding-v1',
    id,
    ordinal,
    cellIndex: ordinal - 1,
    rect: Object.freeze({ x: 0, y: 0, width: 10, height: 10 }),
    anchor: Object.freeze({ x: 5, y: 5 }),
    code: 'highlight-clipping-present',
    actionId: 'editor.image.auto-levels',
    observedBp: 400,
    thresholdBp: 100,
    severityRatioBp: 40_000,
    expectation: Object.freeze({ version: 'agent-outcome-expectation-v1', scope: 'whole-image', assertions: [] }),
    executionAuthority: 'none',
  }) as AgentLookFindingV1;
}

const FINDINGS = [finding('a', 1), finding('b', 2)];
const SENTENCES = { a: 'Finding A sentence.', b: 'Finding B sentence.' };

function renderFindings(overrides: Partial<Parameters<typeof AgentLookFindings>[0]> = {}) {
  const onAudition = vi.fn();
  const onApprove = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <AgentLookFindings
      activeFindingId={null}
      auditionReady={false}
      busy={false}
      findings={FINDINGS}
      onApprove={onApprove}
      onAudition={onAudition}
      onCancel={onCancel}
      sentences={SENTENCES}
      statusMessage={AGENT_LOOK_LOADING_COPY}
      {...overrides}
    />,
  );
  return { onApprove, onAudition, onCancel, view };
}

describe('the Look findings region', () => {
  it('is a labelled region carrying the centralized explainer and one live status', () => {
    renderFindings();
    const region = screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY });
    expect(region).toBeTruthy();
    expect(screen.getByText(AGENT_LOOK_EXPLAINER_COPY)).toBeTruthy();
    const status = screen.getByRole('status');
    expect(status.textContent).toBe(AGENT_LOOK_LOADING_COPY);
    // Exactly one live channel in this region; CanvasView's five are untouched.
    expect(region.querySelectorAll('[aria-live]')).toHaveLength(1);
  });

  it('renders one focusable row per finding, in deterministic rank order', () => {
    renderFindings();
    const rows = screen.getAllByRole('button').filter((button) => button.dataset.agentLookFindingId);
    expect(rows.map((row) => row.dataset.agentLookFindingId)).toEqual(['a', 'b']);
    expect(rows.map((row) => row.textContent)).toEqual(['1Finding A sentence.', '2Finding B sentence.']);
  });

  it('auditions on focus and never approves from it', async () => {
    const user = userEvent.setup();
    const { onAudition, onApprove } = renderFindings();
    await user.tab();
    expect(onAudition).toHaveBeenCalledWith('a');
    expect(onApprove).not.toHaveBeenCalled();
  });

  /*
    The phantom cursor a tap leaves behind, and why this row must not answer it.

    Pressing Look renders this list exactly where the door was, so on a
    touchscreen the tap's residual mouse position is already inside the first
    row. Chromium re-hit-tests on the layout change and fires
    `pointerover`/`pointerenter` with `pointerType: 'mouse'` and no movement at
    all (measured at 375 x 812 on 2026-09-04). An enter-driven audition staged
    a correction the operator never chose — and worse, made their genuine first
    tap on that finding the SECOND gesture of the pair, which commits. Every
    real hover carries the move that produced it.
  */
  it('ignores a boundary event with no movement, and auditions once per stay', () => {
    const { onAudition } = renderFindings();
    const [row] = screen.getAllByRole('button');
    fireEvent.pointerOver(row!, { pointerType: 'mouse', buttons: 0 });
    fireEvent.pointerEnter(row!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition).not.toHaveBeenCalled();
    fireEvent.pointerMove(row!, { pointerType: 'mouse', buttons: 0 });
    fireEvent.pointerMove(row!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition.mock.calls.filter(([id]) => id === 'a')).toHaveLength(1);
    fireEvent.pointerOut(row!, { pointerType: 'mouse' });
    fireEvent.pointerMove(row!, { pointerType: 'mouse', buttons: 0 });
    expect(onAudition.mock.calls.filter(([id]) => id === 'a')).toHaveLength(2);
  });

  /*
    One tap is one gesture, and a browser spends it in two parts.

    Measured in Chromium at 375 x 812 on 2026-09-04 with a real CDP touch:
    `pointerdown` at 5067 ms, `focusin` at 5084 — which auditions and, on this
    fixture, staged the correction within 2 ms — and `click` at 5089, which then
    found the row already current and COMMITTED. A single tap applied an edit,
    which is the one-press "Look and Apply" ADR 0072 decision 10 refuses.

    Every test above renders `activeFindingId` as a static prop, so the audition
    can never become current between the focus and the click; this one drives it
    the way the controller does, which is the only way jsdom can see the defect.
  */
  describe('the gesture that created an audition may not also resolve it', () => {
    function renderLive() {
      const onApprove = vi.fn();
      const onAudition = vi.fn();
      function Harness() {
        const [active, setActive] = useState<string | null>(null);
        return (
          <AgentLookFindings
            activeFindingId={active}
            // The fast device: staging resolves before the click arrives.
            auditionReady={active !== null}
            busy={false}
            findings={FINDINGS}
            onApprove={onApprove}
            onAudition={(id) => { onAudition(id); setActive(id); }}
            onCancel={() => undefined}
            sentences={SENTENCES}
            statusMessage={AGENT_LOOK_LOADING_COPY}
          />
        );
      }
      render(<Harness />);
      return { onApprove, onAudition, row: screen.getAllByRole('button')[0]! };
    }

    it('does not commit on the tap whose own focus auditioned the finding', () => {
      const { onApprove, onAudition, row } = renderLive();
      fireEvent.pointerDown(row, { pointerType: 'touch' });
      fireEvent.focus(row);
      expect(onAudition).toHaveBeenLastCalledWith('a');
      fireEvent.click(row);
      expect(onApprove).not.toHaveBeenCalled();
      // The second tap on the same still-current finding is the explicit one.
      fireEvent.pointerDown(row, { pointerType: 'touch' });
      fireEvent.click(row);
      expect(onApprove).toHaveBeenCalledWith('a');
    });

    it('still commits when the audition came from a hover, as it does on a desktop', () => {
      const { onApprove, row } = renderLive();
      fireEvent.pointerMove(row, { pointerType: 'mouse', buttons: 0 });
      fireEvent.pointerDown(row, { pointerType: 'mouse' });
      fireEvent.focus(row);
      fireEvent.click(row);
      expect(onApprove).toHaveBeenCalledWith('a');
    });

    it('still commits when the audition came from a Tab, as it does for a keyboard', () => {
      const { onApprove, row } = renderLive();
      fireEvent.focus(row);
      fireEvent.click(row);
      expect(onApprove).toHaveBeenCalledWith('a');
    });
  });

  it('makes a first activation an audition and a second on the SAME finding the approval', async () => {
    const user = userEvent.setup();
    const first = renderFindings();
    await user.click(screen.getAllByRole('button')[0]!);
    expect(first.onAudition).toHaveBeenCalledWith('a');
    expect(first.onApprove).not.toHaveBeenCalled();
    cleanup();

    // The same press, now that the audition is on the canvas.
    const second = renderFindings({ activeFindingId: 'a', auditionReady: true });
    await user.click(screen.getAllByRole('button')[0]!);
    expect(second.onApprove).toHaveBeenCalledWith('a');
    expect(second.onApprove).toHaveBeenCalledTimes(1);
  });

  it('treats an activation of a DIFFERENT finding as that finding’s first activation', async () => {
    const user = userEvent.setup();
    const { onAudition, onApprove } = renderFindings({ activeFindingId: 'a', auditionReady: true });
    await user.click(screen.getAllByRole('button')[1]!);
    expect(onAudition).toHaveBeenLastCalledWith('b');
    expect(onApprove).not.toHaveBeenCalled();
  });

  it('offers the Approve control only once a staged preview is on the canvas', () => {
    renderFindings({ activeFindingId: 'a', auditionReady: false });
    expect(screen.queryByRole('button', { name: AGENT_LOOK_APPROVE_COPY })).toBeNull();
    cleanup();
    renderFindings({ activeFindingId: 'a', auditionReady: true });
    expect(screen.getByRole('button', { name: AGENT_LOOK_APPROVE_COPY })).toBeTruthy();
  });

  it('refuses every activation while a commit is in flight', async () => {
    const user = userEvent.setup();
    const { onApprove, onAudition } = renderFindings({ activeFindingId: 'a', auditionReady: true, busy: true });
    const approve = screen.getByRole('button', { name: AGENT_LOOK_APPROVE_COPY });
    expect(approve.hasAttribute('disabled')).toBe(true);
    await user.click(screen.getAllByRole('button')[0]!).catch(() => undefined);
    expect(onApprove).not.toHaveBeenCalled();
    expect(onAudition).not.toHaveBeenCalled();
  });

  it('clears the audition on a first Escape and cancels Look on a second', () => {
    const active = renderFindings({ activeFindingId: 'a', auditionReady: true });
    fireEvent.keyDown(screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY }), { key: 'Escape' });
    expect(active.onAudition).toHaveBeenCalledWith(null);
    expect(active.onCancel).not.toHaveBeenCalled();
    cleanup();
    const idle = renderFindings({ activeFindingId: null });
    fireEvent.keyDown(screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY }), { key: 'Escape' });
    expect(idle.onCancel).toHaveBeenCalledTimes(1);
  });

  it('keeps the preview while focus moves inside the region, and clears it on the way out', () => {
    const { onAudition } = renderFindings({ activeFindingId: 'a', auditionReady: true });
    const region = screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY });
    const rows = screen.getAllByRole('button');
    // Row → Approve, inside the same focus-within boundary.
    fireEvent.blur(region, { relatedTarget: rows[rows.length - 1] });
    expect(onAudition).not.toHaveBeenCalled();
    fireEvent.blur(region, { relatedTarget: window.document.body });
    expect(onAudition).toHaveBeenCalledWith(null);
  });

  /*
    The blur the product itself caused.

    On a phone the audition is what puts the canvas in CR1's peek, and peek
    makes the whole review column `inert`, so the browser blurs the row the tap
    had just focused. Measured in Chromium at 375 x 812 on 2026-09-04: tap 5045,
    audition 5062, frame 5066, peek 5178, blur 5193 — and this boundary revoked
    the audition at 5195, which took peek back down at 5206. Tapping a finding
    produced a 110 ms flash and nothing else.
  */
  it('keeps the preview when the blur is the peek inerting this column', () => {
    const { onAudition } = renderFindings({ activeFindingId: 'a', auditionReady: true });
    const region = screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY });
    // The review column the Shell inerts is an ancestor of this region.
    const column = region.parentElement!;
    column.setAttribute('inert', '');
    fireEvent.blur(region, { relatedTarget: null });
    expect(onAudition).not.toHaveBeenCalled();
    // And an ordinary departure, with the column live again, still clears.
    column.removeAttribute('inert');
    fireEvent.blur(region, { relatedTarget: window.document.body });
    expect(onAudition).toHaveBeenCalledWith(null);
  });

  it('offers Cancel and never an unapproved commit path', async () => {
    const user = userEvent.setup();
    const { onCancel, onApprove } = renderFindings();
    await user.click(screen.getByRole('button', { name: AGENT_LOOK_CANCEL_COPY }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onApprove).not.toHaveBeenCalled();
  });

  /**
   * The phone twin one component away already gets `status={busy ? 'busy' : …}`.
   * The desktop region carried the same `busy` prop and said nothing with it:
   * no `aria-busy`, and rows that stayed pressable-looking while `disabled`.
   */
  it('marks the region busy and dims its rows while a commit is running', () => {
    renderFindings({ activeFindingId: 'a', auditionReady: true, busy: true });
    expect(
      screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY }).getAttribute('aria-busy'),
    ).toBe('true');
    const rows = window.document.querySelectorAll('[data-agent-look-finding-id]');
    expect(rows).toHaveLength(FINDINGS.length);
    for (const row of rows) {
      expect(row.className).toContain('disabled:opacity-45');
      expect(row.className).toContain('disabled:cursor-not-allowed');
    }
  });

  it('reports the region at rest when no commit is running', () => {
    renderFindings({ activeFindingId: 'a', auditionReady: true });
    expect(
      screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY }).getAttribute('aria-busy'),
    ).toBe('false');
  });

  it('quotes no sentence of its own: every string comes from the copy module', () => {
    renderFindings({ activeFindingId: 'a', auditionReady: true });
    const region = screen.getByRole('region', { name: AGENT_LOOK_REGION_NAME_COPY });
    const rendered = region.textContent ?? '';
    for (const constant of [AGENT_LOOK_EXPLAINER_COPY, AGENT_LOOK_LOADING_COPY, AGENT_LOOK_APPROVE_COPY, AGENT_LOOK_CANCEL_COPY]) {
      expect(rendered).toContain(constant);
    }
  });
});
