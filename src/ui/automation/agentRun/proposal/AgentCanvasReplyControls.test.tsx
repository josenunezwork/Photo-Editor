// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AgentCanvasReplyControls,
  AGENT_CANVAS_REPLY_CRITIC_DESCRIPTION_ID,
  AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID,
  AGENT_CANVAS_REPLY_HOLD_DELAY_MS,
  type AgentCanvasReplyFrameGroup,
} from './AgentCanvasReplyControls';
import {
  AgentWorkspacePeekProvider,
  type AgentWorkspacePeekContextValue,
} from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY,
  AGENT_CANVAS_REPLY_BUSY_COPY,
  AGENT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_CANVAS_REPLY_FAILURE_COPY,
  AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY,
  AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
  AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY,
  AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY,
  AGENT_CANVAS_REPLY_RESHOW_COPY,
  AGENT_CANVAS_REPLY_TRIGGER_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
  agentCanvasReplyAccessibleNameV1,
  agentInstantCanvasReplyAccessibleNameV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import {
  AGENT_IMAGE_INSPECTION_V1,
  type AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import type {
  CanvasReplyMeasuredFrameV1,
} from '@/ui/automation/agentRun/workspace/CriticFrameVoices';

const peekHosts: HTMLElement[] = [];
afterEach(() => {
  cleanup();
  while (peekHosts.length) peekHosts.pop()?.remove();
});

function frameGroups(
  onProposal: () => void,
  onCommitted: () => void,
  onAudition?: () => void,
): readonly AgentCanvasReplyFrameGroup[] {
  return [{
    id: 'canvas-reply',
    label: AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY,
    frames: [
      { id: 'proposal', label: AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY, onAudition, onCommit: onProposal },
      { id: 'committed', label: AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY, onCommit: onCommitted },
    ],
  }];
}

/**
 * The strip's three controls are peek-only, so every action case renders
 * through the peek host rather than the desktop column.
 */
function peekContext(): Partial<AgentWorkspacePeekContextValue> & { readonly peekHost: HTMLElement } {
  const peekHost = document.createElement('div');
  document.body.append(peekHost);
  peekHosts.push(peekHost);
  return { effectiveSheetMode: 'peek' as const, peekHost, sheetPresentation: true };
}

function renderControls(
  overrides: Partial<Parameters<typeof AgentCanvasReplyControls>[0]> = {},
  peek: Partial<AgentWorkspacePeekContextValue> = {},
) {
  const context: AgentWorkspacePeekContextValue = Object.freeze({
    effectiveSheetMode: 'review' as const,
    sheetPresentation: false,
    peekHost: null,
    registerPeek: () => () => undefined,
    ...peek,
  });
  return render(
    <AgentWorkspacePeekProvider value={context}>
      <AgentCanvasReplyControls
        frameGroups={frameGroups(() => undefined, () => undefined)}
        onReturnToReview={() => undefined}
        primaryAction={{ label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate: () => undefined }}
        selectedFrameId="proposal"
        status="showing"
        triggerAccessibleName={agentCanvasReplyAccessibleNameV1('Add Non-destructive Adjustment', 'Current document')}
        {...overrides}
      />
    </AgentWorkspacePeekProvider>,
  );
}

describe('AgentCanvasReplyControls trigger', () => {
  it('is a labelled button opening a listbox, named from the closed local humanization', () => {
    renderControls();
    const trigger = screen.getByRole('button', {
      name: `${AGENT_CANVAS_REPLY_TRIGGER_COPY} — ${agentCanvasReplyAccessibleNameV1(
        'Add Non-destructive Adjustment',
        'Current document',
      )}`,
    });

    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID);
    expect(trigger.textContent).toBe(AGENT_CANVAS_REPLY_TRIGGER_COPY);
    // A 44 px coarse-pointer target.
    expect(trigger.className.split(' ')).toContain('min-h-11');
  });

  it('reads as a re-show affordance once the frame is released, and as busy while deriving', () => {
    const { rerender } = renderControls({ status: 'idle' });
    expect(screen.getByRole('button', { name: /Agent preview:/ }).textContent).toBe(AGENT_CANVAS_REPLY_RESHOW_COPY);

    rerender(
      <AgentWorkspacePeekProvider
        value={Object.freeze({
          effectiveSheetMode: 'review' as const,
          sheetPresentation: false,
          peekHost: null,
          registerPeek: () => () => undefined,
        })}
      >
        <AgentCanvasReplyControls
          frameGroups={frameGroups(() => undefined, () => undefined)}
          onReturnToReview={() => undefined}
          primaryAction={{ label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate: () => undefined }}
          selectedFrameId="proposal"
          status="busy"
          triggerAccessibleName="x"
        />
      </AgentWorkspacePeekProvider>,
    );
    expect(screen.getByRole('button', {
      name: `${AGENT_CANVAS_REPLY_BUSY_COPY} — x`,
    }).textContent).toBe(AGENT_CANVAS_REPLY_BUSY_COPY);
  });

  it('says the frame is uncommitted, and says so honestly when it cannot be shown', () => {
    const { rerender, container } = renderControls();
    expect(screen.getByText(AGENT_CANVAS_REPLY_DETAIL_COPY)).toBeTruthy();
    // None of the four words that are false on a live canvas.
    for (const banned of ['above', 'thumbnail', 'branch', 'restored']) {
      expect(container.textContent?.toLowerCase()).not.toContain(banned);
    }

    rerender(
      <AgentWorkspacePeekProvider
        value={Object.freeze({
          effectiveSheetMode: 'review' as const,
          sheetPresentation: false,
          peekHost: null,
          registerPeek: () => () => undefined,
        })}
      >
        <AgentCanvasReplyControls
          frameGroups={frameGroups(() => undefined, () => undefined)}
          onReturnToReview={() => undefined}
          primaryAction={{ label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate: () => undefined }}
          selectedFrameId="committed"
          status="failed"
          triggerAccessibleName="x"
        />
      </AgentWorkspacePeekProvider>,
    );
    expect(screen.getByText(AGENT_CANVAS_REPLY_FAILURE_COPY)).toBeTruthy();
  });
});

describe('AgentCanvasReplyControls frame listbox', () => {
  it('renders caller-registered groups in order and marks the selected frame', () => {
    const extra: AgentCanvasReplyFrameGroup = {
      id: 'strength',
      label: 'Strength',
      frames: [{ id: 'strength-50', label: 'Half', onCommit: () => undefined }],
    };
    renderControls({ frameGroups: [...frameGroups(() => undefined, () => undefined), extra] });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));

    const listbox = screen.getByRole('listbox', { name: AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY });
    const groups = within(listbox).getAllByRole('group');
    expect(groups.map((group) => group.getAttribute('aria-label'))).toEqual([
      AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY,
      'Strength',
    ]);
    const options = within(listbox).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY,
      AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
      'Half',
    ]);
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    expect(options[1]!.getAttribute('aria-selected')).toBe('false');
  });

  it('moves the active option with the arrow keys and commits only on Enter or Space', () => {
    const onProposal = vi.fn();
    const onCommitted = vi.fn();
    const onAudition = vi.fn();
    renderControls({ frameGroups: frameGroups(onProposal, onCommitted, onAudition) });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    const listbox = screen.getByRole('listbox');

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(listbox.getAttribute('aria-activedescendant')).toBe('agent-canvas-reply-frame-committed');
    // Moving the active option auditioned nothing yet: neither commit ran.
    expect(onProposal).not.toHaveBeenCalled();
    expect(onCommitted).not.toHaveBeenCalled();

    fireEvent.keyDown(listbox, { key: 'Enter' });
    expect(onCommitted).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('auditions a frame on hover without ever committing it', () => {
    const onProposal = vi.fn();
    const onAudition = vi.fn();
    renderControls({ frameGroups: frameGroups(onProposal, () => undefined, onAudition) });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));

    fireEvent.pointerEnter(screen.getAllByRole('option')[0]!);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onProposal, 'hover never commits a frame').not.toHaveBeenCalled();
  });

  it('closes on Escape without also closing the preview or resolving the proposal', () => {
    const onReturnToReview = vi.fn();
    renderControls({ onReturnToReview });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));

    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onReturnToReview, 'the listbox layer owns this Escape').not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Agent preview:/ }));
  });
});

describe('AgentCanvasReplyControls actions', () => {
  it('runs the caller-supplied primary action only on a labelled press', () => {
    const onActivate = vi.fn();
    renderControls(
      { primaryAction: { label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate } },
      peekContext(),
    );

    const approve = screen.getByRole('button', { name: AGENT_CANVAS_REPLY_APPROVE_COPY });
    expect(approve.getAttribute('type')).toBe('button');
    fireEvent.click(approve);
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it('fixes the return control label and offers an optional third control', () => {
    const onSecondary = vi.fn();
    renderControls({ secondaryAction: { label: 'Cancel', onActivate: onSecondary } }, peekContext());

    expect(screen.getByRole('button', { name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });

  it('renders no second approval control on the desktop column', () => {
    // §5.2 — on desktop this host is the chip and its listbox, nothing more.
    // The review card's own Approve stays the single consent control there, so
    // the strip's primary, its `Back to Review`, and any third control are
    // absent; the frame is released through `Committed canvas` or Escape.
    const onActivate = vi.fn();
    const { container } = renderControls({
      primaryAction: { label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate },
      secondaryAction: { label: 'Cancel', onActivate: () => undefined },
    });

    expect(screen.queryByRole('button', { name: AGENT_CANVAS_REPLY_APPROVE_COPY })).toBeNull();
    expect(screen.queryByRole('button', { name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(container.querySelector('[data-agent-canvas-reply-primary]')).toBeNull();
    expect(container.querySelector('[data-agent-canvas-reply-back]')).toBeNull();
    expect(container.querySelector('[data-agent-canvas-reply-secondary]')).toBeNull();
    // The twin itself is still fully present and operable.
    expect(screen.getByRole('button', { name: /Agent preview:/ })).toBeTruthy();
    expect(onActivate, 'nothing on the desktop column can reach the caller action').not.toHaveBeenCalled();
  });

  it('returns to review on Escape outside the listbox, and never resolves the proposal', () => {
    const onReturnToReview = vi.fn();
    const onActivate = vi.fn();
    const { container } = renderControls({ onReturnToReview, primaryAction: { label: 'Approve', onActivate } });

    fireEvent.keyDown(container.querySelector('[data-agent-canvas-reply-controls]')!, { key: 'Escape' });
    expect(onReturnToReview).toHaveBeenCalledTimes(1);
    expect(onActivate).not.toHaveBeenCalled();
  });
});

describe('AgentCanvasReplyControls phone peek', () => {
  it('portals into the peek host so it is never inside the inert review subtree', () => {
    const { peekHost } = peekContext();
    const { container } = renderControls({}, { effectiveSheetMode: 'peek', sheetPresentation: true, peekHost });

    expect(container.querySelector('[data-agent-canvas-reply-controls]')).toBeNull();
    const strip = peekHost.querySelector('[data-agent-canvas-reply-controls]');
    expect(strip).toBeTruthy();
    // Keyboard ownership is DOM-based, so the marker travels with the portal.
    expect(strip!.getAttribute('data-automation-workspace-host')).toBe('true');
    // No fixed height: the strip is as tall as its own content.
    expect(strip!.className).not.toContain('h-[72px]');
    peekHost.remove();
  });

  it('keeps all three controls at the coarse-pointer floor in peek', () => {
    const { peekHost } = peekContext();
    renderControls(
      { secondaryAction: { label: 'Cancel', onActivate: () => undefined } },
      { effectiveSheetMode: 'peek', sheetPresentation: true, peekHost },
    );

    for (const button of Array.from(peekHost.querySelectorAll('button'))) {
      expect(button.className.split(' '), button.textContent ?? '').toContain('min-h-11');
    }
    peekHost.remove();
  });
});

describe('AgentCanvasReplyControls press-and-hold audition', () => {
  function holdGroup(
    onHoldStart: (frame: { readonly id: string }) => void,
    onHoldEnd: () => void,
    frames?: readonly AgentCanvasReplyFrameGroup['frames'][number][],
  ): AgentCanvasReplyFrameGroup {
    return {
      id: 'history',
      label: 'Run history',
      frames: frames ?? [
        { id: 'before', label: 'Before this window', onCommit: () => undefined },
        { id: 'edit-1', label: 'Edit 1', onCommit: () => undefined },
      ],
      hold: { onHoldEnd, onHoldStart },
    };
  }

  function trigger(): HTMLElement {
    return screen.getByRole('button', { name: /Agent preview:/ });
  }

  it('auditions the group’s nominated frame once the press outlasts the delay', () => {
    vi.useFakeTimers();
    try {
      const onHoldStart = vi.fn();
      const onHoldEnd = vi.fn();
      const onCommit = vi.fn();
      renderControls({
        frameGroups: [holdGroup(onHoldStart, onHoldEnd, [
          { id: 'before', label: 'Before this window', onCommit },
        ])],
      });
      const button = trigger();
      button.setPointerCapture = vi.fn();

      fireEvent.pointerDown(button, { pointerId: 7 });
      // jsdom has no PointerEvent, so the id it forwards is `undefined`; what
      // this pins is that the press asks for the capture at all.
      expect(button.setPointerCapture, 'the press owns the pointer').toHaveBeenCalledTimes(1);
      expect(onHoldStart, 'a press shorter than the delay auditions nothing').not.toHaveBeenCalled();

      vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
      expect(onHoldStart).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: 'before' }),
      );
      // The audition shows a frame. It selects nothing and opens nothing.
      expect(onCommit).not.toHaveBeenCalled();
      expect(screen.queryByRole('listbox')).toBeNull();

      fireEvent.pointerUp(button, { pointerId: 7 });
      expect(onHoldEnd).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never lets a completed hold fall through to the click that opens the listbox', () => {
    vi.useFakeTimers();
    try {
      renderControls({ frameGroups: [holdGroup(() => undefined, () => undefined)] });
      const button = trigger();

      fireEvent.pointerDown(button, { pointerId: 1 });
      vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
      fireEvent.pointerUp(button, { pointerId: 1 });
      fireEvent.click(button);
      expect(screen.queryByRole('listbox'), 'a hold is not a click').toBeNull();

      // The press after it is an ordinary click again.
      fireEvent.pointerDown(button, { pointerId: 2 });
      fireEvent.pointerUp(button, { pointerId: 2 });
      fireEvent.click(button);
      expect(screen.getByRole('listbox')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['pointerup', (button: HTMLElement) => fireEvent.pointerUp(button, { pointerId: 3 })],
    ['pointercancel', (button: HTMLElement) => fireEvent.pointerCancel(button, { pointerId: 3 })],
    ['lostpointercapture', (button: HTMLElement) => fireEvent.lostPointerCapture(button, { pointerId: 3 })],
    ['blur', (button: HTMLElement) => fireEvent.blur(button)],
  ])('ends the hold exactly once on %s', (_name, release) => {
    vi.useFakeTimers();
    try {
      const onHoldEnd = vi.fn();
      renderControls({ frameGroups: [holdGroup(() => undefined, onHoldEnd)] });
      const button = trigger();

      fireEvent.pointerDown(button, { pointerId: 3 });
      vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
      release(button);
      expect(onHoldEnd).toHaveBeenCalledTimes(1);

      // Every other release path arrives behind it and finds nothing to end.
      fireEvent.pointerUp(button, { pointerId: 3 });
      fireEvent.pointerCancel(button, { pointerId: 3 });
      fireEvent.lostPointerCapture(button, { pointerId: 3 });
      fireEvent.blur(button);
      expect(onHoldEnd, 'exactly one end per hold').toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends the hold when the tab is hidden and when the host unmounts', () => {
    vi.useFakeTimers();
    try {
      const onHoldEnd = vi.fn();
      const view = renderControls({ frameGroups: [holdGroup(() => undefined, onHoldEnd)] });
      const button = trigger();

      fireEvent.pointerDown(button, { pointerId: 4 });
      vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
      expect(onHoldEnd).toHaveBeenCalledTimes(1);
      visibility.mockRestore();

      fireEvent.pointerDown(button, { pointerId: 5 });
      vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
      view.unmount();
      expect(onHoldEnd, 'an unmount mid-hold leaves no audition standing').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('auditions on a held Space or Enter and ends on keyup, and a short key press is a click', () => {
    vi.useFakeTimers();
    try {
      const onHoldStart = vi.fn();
      const onHoldEnd = vi.fn();
      renderControls({ frameGroups: [holdGroup(onHoldStart, onHoldEnd)] });
      const button = trigger();

      for (const key of [' ', 'Enter']) {
        fireEvent.keyDown(button, { key });
        fireEvent.keyDown(button, { key, repeat: true });
        vi.advanceTimersByTime(AGENT_CANVAS_REPLY_HOLD_DELAY_MS);
        fireEvent.keyUp(button, { key });
      }
      expect(onHoldStart).toHaveBeenCalledTimes(2);
      expect(onHoldEnd).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('listbox'), 'a held key opens nothing').toBeNull();

      fireEvent.keyDown(button, { key: 'Enter' });
      fireEvent.keyUp(button, { key: 'Enter' });
      expect(screen.getByRole('listbox'), 'a short key press still opens the listbox').toBeTruthy();
      expect(onHoldStart, 'and auditions nothing').toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves the trigger’s native activation alone when no group offers a hold', () => {
    renderControls();
    const button = trigger();
    fireEvent.pointerDown(button, { pointerId: 9 });
    fireEvent.pointerUp(button, { pointerId: 9 });
    fireEvent.click(button);
    expect(screen.getByRole('listbox')).toBeTruthy();
  });
});

describe('AgentCanvasReplyControls group action', () => {
  const actionGroup = (
    onInvoke: (frame: { readonly id: string }) => void,
    overrides: Partial<NonNullable<AgentCanvasReplyFrameGroup['action']>> = {},
  ): AgentCanvasReplyFrameGroup => ({
    id: 'history',
    label: 'Run history',
    frames: [
      { id: 'before', label: 'Before this window', onCommit: () => undefined },
      { id: 'edit-1', label: 'Edit 1', onCommit: () => undefined },
    ],
    action: { label: 'Rewind to This Point…', onInvoke, ...overrides },
  });

  it('renders one labelled button per group, named for its action and its group', () => {
    const onInvoke = vi.fn();
    renderControls({ frameGroups: [actionGroup(onInvoke)], selectedFrameId: 'before' });

    const button = screen.getByRole('button', { name: 'Rewind to This Point… — Run history' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.textContent).toBe('Rewind to This Point…');
    expect(button.className.split(' ')).toContain('min-h-11');

    fireEvent.click(button);
    expect(onInvoke, 'it acts on the group’s selected frame').toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'before' }),
    );
  });

  it('reads its sentence as the button’s description', () => {
    renderControls(
      { frameGroups: [actionGroup(() => undefined, { description: 'Rewind 2 agent edits?' })], selectedFrameId: 'before' },
    );
    const button = screen.getByRole('button', { name: /^Rewind to This Point…/ });
    const description = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent).toBe('Rewind 2 agent edits?');
  });

  it('refuses to invoke when the group asks, and when the selection is outside the group', () => {
    const onInvoke = vi.fn();
    const { rerender } = renderControls(
      { frameGroups: [actionGroup(onInvoke, { disabled: true })], selectedFrameId: 'before' },
    );
    const disabledByGroup = screen.getByRole('button', { name: /^Rewind to This Point…/ });
    expect(disabledByGroup.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(disabledByGroup);
    expect(onInvoke).not.toHaveBeenCalled();

    rerender(
      <AgentWorkspacePeekProvider
        value={Object.freeze({
          effectiveSheetMode: 'review' as const,
          sheetPresentation: false,
          peekHost: null,
          registerPeek: () => () => undefined,
        })}
      >
        <AgentCanvasReplyControls
          frameGroups={[actionGroup(onInvoke)]}
          onReturnToReview={() => undefined}
          primaryAction={{ label: AGENT_CANVAS_REPLY_APPROVE_COPY, onActivate: () => undefined }}
          selectedFrameId="a-frame-in-another-group"
          status="showing"
          triggerAccessibleName="x"
        />
      </AgentWorkspacePeekProvider>,
    );
    const unselected = screen.getByRole('button', { name: /^Rewind to This Point…/ });
    expect(unselected.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(unselected);
    expect(onInvoke, 'a group action always acts on a frame chosen inside it').not.toHaveBeenCalled();
  });

  it('tells the group when its control loses focus', () => {
    const onDismiss = vi.fn();
    renderControls({ frameGroups: [actionGroup(() => undefined, { onDismiss })], selectedFrameId: 'before' });
    fireEvent.blur(screen.getByRole('button', { name: /^Rewind to This Point…/ }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders in phone peek too, where the review column has left the tree', () => {
    const { peekHost } = peekContext();
    renderControls(
      { frameGroups: [actionGroup(() => undefined)], selectedFrameId: 'before' },
      { effectiveSheetMode: 'peek', sheetPresentation: true, peekHost },
    );
    expect(peekHost.querySelector('[data-agent-canvas-reply-group-action]')).toBeTruthy();
    for (const button of Array.from(peekHost.querySelectorAll('button')))
      expect(button.className.split(' '), button.textContent ?? '').toContain('min-h-11');
    peekHost.remove();
  });
});

describe('AgentCanvasReplyControls disabled frames', () => {
  const boundaryGroups = (onBoundary: () => void, onOpen: () => void): readonly AgentCanvasReplyFrameGroup[] => [{
    id: 'history',
    label: 'Run history',
    frames: [
      { id: 'before', label: 'Before this window', onCommit: onOpen },
      { id: 'boundary', label: 'Hand edit after this', disabled: true, onCommit: onBoundary },
      { id: 'edit-2', label: 'Edit 2', onCommit: onOpen },
    ],
  }];

  it('renders and announces a disabled frame without ever committing it', () => {
    const onBoundary = vi.fn();
    renderControls({ frameGroups: boundaryGroups(onBoundary, () => undefined), selectedFrameId: 'before' });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));

    const boundary = screen.getByRole('option', { name: 'Hand edit after this' });
    expect(boundary.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(boundary);
    expect(onBoundary, 'a tap on a disabled frame commits nothing').not.toHaveBeenCalled();
    expect(screen.getByRole('listbox'), 'and the listbox stays open on the explanation').toBeTruthy();
  });

  it('steps over a disabled frame with the arrow keys, and Enter never reaches one', () => {
    const onBoundary = vi.fn();
    renderControls({ frameGroups: boundaryGroups(onBoundary, () => undefined), selectedFrameId: 'before' });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    const listbox = screen.getByRole('listbox');

    fireEvent.keyDown(listbox, { key: 'ArrowDown' });
    expect(listbox.getAttribute('aria-activedescendant')).toBe('agent-canvas-reply-frame-edit-2');
    fireEvent.keyDown(listbox, { key: 'ArrowUp' });
    expect(listbox.getAttribute('aria-activedescendant')).toBe('agent-canvas-reply-frame-before');

    // Hover can still put the active option on it — comparing is safe — but
    // the commit key cannot take it.
    fireEvent.pointerEnter(screen.getByRole('option', { name: 'Hand edit after this' }));
    fireEvent.keyDown(listbox, { key: 'Enter' });
    expect(onBoundary).not.toHaveBeenCalled();
    expect(screen.getByRole('listbox')).toBeTruthy();
  });
});

/**
 * CR4-mount — the seat where the run-history group is the ONLY group in the
 * host (north-star § 11.21). Nothing is pending review there, so two of CR1's
 * defaults would be false: the fixed `Back to Review` control would return to
 * nowhere, and the desktop sentence would call applied edits an uncommitted
 * view that Approve still has to resolve.
 */
describe('AgentCanvasReplyControls run-history-only seat', () => {
  const runHistoryGroups = (onSelect: () => void): readonly AgentCanvasReplyFrameGroup[] => [{
    id: 'agent-instant-run-history',
    label: agentInstantRunHistoryGroupLabelV1(1),
    action: { label: AGENT_INSTANT_REWIND_ACTION_LABEL_V1, onInvoke: () => undefined },
    frames: [
      { id: 'agent-instant-run-history-before', label: 'Before this window', onCommit: onSelect },
      { id: 'agent-instant-run-history-edit-1', label: 'Agent edit 1 · Brightness', onCommit: onSelect },
    ],
  }];

  function renderRunHistorySeat(
    peek: Partial<AgentWorkspacePeekContextValue> = {},
    overrides: Partial<Parameters<typeof AgentCanvasReplyControls>[0]> = {},
  ) {
    return renderControls(
      {
        detail: AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY,
        frameGroups: runHistoryGroups(() => undefined),
        onReturnToReview: null,
        primaryAction: { label: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, onActivate: () => undefined },
        secondaryAction: { label: AGENT_INSTANT_EXIT_ACTION_COPY, onActivate: () => undefined },
        selectedFrameId: 'agent-instant-run-history-before',
        status: 'idle',
        triggerAccessibleName: agentInstantCanvasReplyAccessibleNameV1(
          agentInstantRunHistoryGroupLabelV1(1),
        ),
        ...overrides,
      },
      peek,
    );
  }

  it('renders no Back to Review when the caller has no review to return to', () => {
    const { peekHost } = peekContext();
    renderRunHistorySeat({ effectiveSheetMode: 'peek', sheetPresentation: true, peekHost });

    expect(peekHost.querySelector('[data-agent-canvas-reply-back]')).toBeNull();
    expect(
      within(peekHost).queryByRole('button', { name: AGENT_CANVAS_REPLY_BACK_TO_REVIEW_COPY }),
    ).toBeNull();
    peekHost.remove();
  });

  it('makes Keep the strip primary and the Instant exit the third control', () => {
    const keep = vi.fn();
    const exit = vi.fn();
    const { peekHost } = peekContext();
    renderRunHistorySeat(
      { effectiveSheetMode: 'peek', sheetPresentation: true, peekHost },
      {
        primaryAction: { label: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, onActivate: keep },
        secondaryAction: { label: AGENT_INSTANT_EXIT_ACTION_COPY, onActivate: exit },
      },
    );

    const primary = peekHost.querySelector<HTMLButtonElement>('[data-agent-canvas-reply-primary]');
    expect(primary?.textContent).toBe(AGENT_CANVAS_REPLY_VERB_KEEP_COPY);
    const secondary = peekHost.querySelector<HTMLButtonElement>('[data-agent-canvas-reply-secondary]');
    expect(secondary?.textContent).toBe(AGENT_INSTANT_EXIT_ACTION_COPY);
    // Both are labelled presses, and neither fires until one arrives.
    expect(keep).not.toHaveBeenCalled();
    fireEvent.click(primary!);
    expect(keep).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    fireEvent.click(secondary!);
    expect(exit).toHaveBeenCalledTimes(1);
    peekHost.remove();
  });

  it('keeps Keep off the desktop column and states the applied-edit sentence there', () => {
    const { container } = renderRunHistorySeat();

    expect(container.querySelector('[data-agent-canvas-reply-primary]')).toBeNull();
    expect(container.querySelector('[data-agent-canvas-reply-back]')).toBeNull();
    expect(screen.queryByRole('button', { name: AGENT_CANVAS_REPLY_VERB_KEEP_COPY })).toBeNull();
    // The chip, its listbox and the group's own action are what desktop gets.
    expect(screen.getByRole('button', { name: /Agent run history:/ })).toBeTruthy();
    expect(container.querySelector('[data-agent-canvas-reply-group-action]')).toBeTruthy();
    expect(screen.getByText(AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY)).toBeTruthy();
    expect(screen.queryByText(AGENT_CANVAS_REPLY_DETAIL_COPY)).toBeNull();
  });

  it('leaves Escape alone when there is no review to return to', () => {
    const { container } = renderRunHistorySeat();
    const strip = container.querySelector('[data-agent-canvas-reply-controls]')!;
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });

    strip.dispatchEvent(escape);
    expect(escape.defaultPrevented, 'the host does not swallow a key it cannot answer').toBe(false);
  });
});

describe('AgentCanvasReplyControls — CR8 § 3.2, the one critic mount', () => {
  const SUBJECT = {
    documentId: 'doc-1',
    documentRevision: 7,
    documentGeneration: 3,
    proposalFingerprint: 'fp-1',
    reportGeneration: 1,
  } as const;

  function histogramBins(): Record<string, number> {
    const bins: Record<string, number> = {};
    for (let bin = 0; bin < 16; bin += 1) bins[`bin${String(bin).padStart(2, '0')}`] = 625;
    return bins;
  }

  function inspection(clippingHighlights: number): AgentImageInspectionV1 {
    return {
      version: AGENT_IMAGE_INSPECTION_V1,
      scope: 'document',
      sampleCount: 64,
      metrics: {
        clipping: { highlights: clippingHighlights, shadows: 0 },
        'white-balance': { redGreen: 5000, blueGreen: 5000 },
        'zone-stats': { highlightsMean: 8000, midtonesMean: 5000, shadowsMean: 2000 },
        saturation: { gamutClipped: 0, meanChroma: 1200, p95Chroma: 4000 },
        'luminance-histogram': histogramBins(),
      },
      digest: 'a'.repeat(64),
    } as AgentImageInspectionV1;
  }

  function measured(frameId: string, clippingHighlights: number): CanvasReplyMeasuredFrameV1 {
    return {
      ...SUBJECT,
      frameId,
      choice: { kind: 'shipped-scale', id: `${frameId}-scale`, scalePercent: 100 },
      beforeInspection: inspection(0),
      afterInspection: inspection(clippingHighlights),
      checkpointDiff: null,
    };
  }

  const MEASUREMENTS = [measured('proposal', 900), measured('committed', 0)];

  it('renders no critic region at all when the caller supplied no evidence', () => {
    renderControls();
    expect(screen.queryByRole('region')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    for (const option of screen.getAllByRole('option')) {
      expect(option.getAttribute('aria-describedby')).toBeNull();
    }
  });

  it('speaks for the selected frame and links the option to what it says', async () => {
    renderControls({ frameMeasurements: MEASUREMENTS });
    const region = await screen.findByRole('region', { name: 'Frame suggestions' });
    expect(region.getAttribute('data-critic-frame-id')).toBe('proposal');
    expect(region.textContent).toContain('Highlight clipping increased 9.0%.');

    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    const options = screen.getAllByRole('option');
    expect(options[0]?.getAttribute('aria-describedby'))
      .toBe(AGENT_CANVAS_REPLY_CRITIC_DESCRIPTION_ID);
    // Only the frame the canvas is actually showing carries the description.
    expect(options[1]?.getAttribute('aria-describedby')).toBeNull();
  });

  it('follows the frame the canvas is showing while the listbox is open', async () => {
    renderControls({ frameMeasurements: MEASUREMENTS });
    await screen.findByRole('region', { name: 'Frame suggestions' });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    await waitFor(() => {
      expect(
        screen.getByRole('region', { name: 'Frame suggestions' })
          .getAttribute('data-critic-frame-id'),
      ).toBe('committed');
    });
  });

  it('changes none of the host’s own semantics when the critics are present', async () => {
    renderControls({ frameMeasurements: MEASUREMENTS });
    await screen.findByRole('region', { name: 'Frame suggestions' });
    const trigger = screen.getByRole('button', { name: /Agent preview:/ });
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-controls')).toBe(AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID);
    expect(trigger.textContent).toBe(AGENT_CANVAS_REPLY_TRIGGER_COPY);

    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    expect(listbox.getAttribute('aria-label')).toBe(AGENT_CANVAS_REPLY_FRAMES_LABEL_COPY);
    expect(within(listbox).getAllByRole('option')).toHaveLength(2);
    // The critic's own controls are outside the listbox, because a button
    // inside a `role="option"` is neither an option nor a button.
    expect(within(listbox).queryByRole('region')).toBeNull();
  });

  it('never commits a frame by rendering, arrowing, or being measured', async () => {
    const onProposal = vi.fn();
    const onCommitted = vi.fn();
    renderControls({
      frameGroups: frameGroups(onProposal, onCommitted),
      frameMeasurements: MEASUREMENTS,
    });
    await screen.findByRole('region', { name: 'Frame suggestions' });
    fireEvent.click(screen.getByRole('button', { name: /Agent preview:/ }));
    fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' });
    expect(onProposal).not.toHaveBeenCalled();
    expect(onCommitted).not.toHaveBeenCalled();
  });
});
