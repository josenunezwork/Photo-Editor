// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AgentCanvasReplyControls,
  AGENT_CANVAS_REPLY_FRAMES_LISTBOX_ID,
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
  agentCanvasReplyAccessibleNameV1,
} from '@/ui/automation/agentRun/workspace/copy';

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
      name: 'Agent preview: Add Non-destructive Adjustment on Current document. Nothing applied.',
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
    expect(screen.getByRole('button', { name: 'x' }).textContent).toBe(AGENT_CANVAS_REPLY_BUSY_COPY);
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
