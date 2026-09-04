// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1,
  AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1,
  AgentInstantRunHistoryFrames,
  buildAgentInstantRunHistoryFrameGroupV1,
  type AgentInstantRunHistoryEditV1,
  type AgentInstantRunHistoryFrameGroupInputV1,
} from './AgentInstantRunHistoryFrames';
import type { AgentCanvasReplyFrameGroup } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import {
  AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
  AGENT_INSTANT_FRAMES_IDLE_LABEL_V1,
  AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1,
  AGENT_INSTANT_HAND_BOUNDARY_COPY_V1,
  AGENT_INSTANT_REWIND_ACTION_LABEL_V1,
  AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1,
  agentInstantRewindConfirmationCopyV1,
  agentInstantRunHistoryCheckpointNameV1,
  agentInstantRunHistoryGroupLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';

const uninstallSurface = vi.fn();
const installSurface = vi.fn(() => uninstallSurface);

vi.mock('@/automationRuntime/agentInstantSurfacePort', () => ({
  installAgentInstantHistorySurfaceV1: () => installSurface(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function edit(index: number, overrides: Partial<AgentInstantRunHistoryEditV1> = {}): AgentInstantRunHistoryEditV1 {
  return {
    historyCommandId: `agent-history-${index.toString()}`,
    historyLabel: `Brightness ${index.toString()}`,
    pastHandBoundary: false,
    thumbnailStatus: 'ready',
    thumbnailUrl: `data:image/png;base64,frame-${index.toString()}`,
    ...overrides,
  };
}

function spies() {
  return {
    onArmRewind: vi.fn(),
    onAuditionCheckpoint: vi.fn(),
    onAuditionEdit: vi.fn(),
    onConfirmRewind: vi.fn(),
    onDisarmRewind: vi.fn(),
    onReleaseCheckpoint: vi.fn(),
    onSelectRewindTarget: vi.fn(),
  };
}

function group(
  edits: readonly AgentInstantRunHistoryEditV1[],
  overrides: Partial<AgentInstantRunHistoryFrameGroupInputV1> = {},
  supplied = spies(),
) {
  return {
    group: buildAgentInstantRunHistoryFrameGroupV1({
      armed: false,
      edits,
      selectedCheckpointIndex: null,
      ...supplied,
      ...overrides,
    }),
    spies: supplied,
  };
}

describe('the run-history frame group', () => {
  it('is one group with the before-checkpoint first, then one frame per applied edit', () => {
    const { group: built } = group([edit(1), edit(2)]);
    expect(built.id).toBe(AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1);
    expect(built.label).toBe('2 agent edits · undoable · hold to compare');
    expect(built.frames).toHaveLength(3);
    expect(built.frames[0]).toMatchObject({
      id: AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1,
      label: AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
    });
    expect(built.frames[1]?.label).toBe('Agent edit 1 · Brightness 1');
    expect(built.frames[1]?.thumbnailUrl).toBe('data:image/png;base64,frame-1');
    expect(Object.isFrozen(built)).toBe(true);
  });

  it('says N in the singular, the plural, and the zero case', () => {
    expect(agentInstantRunHistoryGroupLabelV1(0)).toBe(AGENT_INSTANT_FRAMES_IDLE_LABEL_V1);
    expect(agentInstantRunHistoryGroupLabelV1(1)).toBe('1 agent edit · undoable · hold to compare');
    expect(agentInstantRunHistoryGroupLabelV1(4)).toBe('4 agent edits · undoable · hold to compare');
    // A malformed count is the idle sentence, never "NaN agent edits".
    expect(agentInstantRunHistoryGroupLabelV1(Number.NaN)).toBe(AGENT_INSTANT_FRAMES_IDLE_LABEL_V1);
  });

  it('says so when a thumbnail is missing rather than borrowing a neighbouring frame', () => {
    const { group: built } = group([
      edit(1, { thumbnailStatus: 'missing', thumbnailUrl: undefined }),
      edit(2),
    ]);
    expect(built.frames[1]?.label).toContain(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1);
    expect(built.frames[1]?.thumbnailUrl).toBeUndefined();
    // A pending capture is not a missing one and must not claim to be.
    const pending = group([edit(1, { thumbnailStatus: 'pending', thumbnailUrl: undefined })]);
    expect(pending.group.frames[1]?.label).not.toContain(AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1);
  });
});

describe('the run-history frame group selects and previews, and never executes', () => {
  it('auditions the run checkpoint for the before frame and the scrub path for an edit', () => {
    const { group: built, spies: called } = group([edit(1), edit(2)]);
    built.frames[0]?.onAudition?.();
    expect(called.onAuditionCheckpoint).toHaveBeenCalledOnce();
    expect(called.onAuditionEdit).not.toHaveBeenCalled();

    built.frames[2]?.onAudition?.();
    expect(called.onAuditionEdit).toHaveBeenCalledExactlyOnceWith(2);
    // Auditioning is a preview: it never touches the rewind target.
    expect(called.onSelectRewindTarget).not.toHaveBeenCalled();
  });

  it('commits a frame to a rewind TARGET only — the host’s onCommit selects and stops', () => {
    const { group: built, spies: called } = group([edit(1), edit(2)]);
    built.frames[0]?.onCommit();
    built.frames[2]?.onCommit();
    expect(called.onSelectRewindTarget.mock.calls).toEqual([[0], [2]]);
    expect(called.onConfirmRewind, 'selecting a target reverses nothing').not.toHaveBeenCalled();
  });

  it('marks a frame past a hand edit disabled, so the host never delivers its commit', () => {
    const { group: built } = group([edit(1), edit(2, { pastHandBoundary: true })]);
    // The boundary is disclosed in the frame's own label AND in the flag the
    // host reads: the announcement explains it, the flag enforces it, and the
    // enforcement is the host's — not a refusal hidden inside `onCommit`,
    // which the person would only discover after pressing.
    expect(built.frames[2]?.label).toContain(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1);
    expect(built.frames[2]?.disabled).toBe(true);
    // Comparing across the boundary is always safe, so the audition stays.
    expect(built.frames[2]?.onAudition).toBeTypeOf('function');
    // The frames before it are ordinary, selectable frames.
    expect(built.frames[1]?.disabled).toBeUndefined();
    expect(built.frames[0]?.disabled).toBeUndefined();
  });

  it('asks the second confirmation without ever calling it Undo', () => {
    const copy = agentInstantRewindConfirmationCopyV1(3, AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1);
    expect(copy).toBe(
      'Rewind 3 agent edits to Before this window? This ends Instant. You can still use Redo in History.',
    );
    expect(agentInstantRewindConfirmationCopyV1(1, 'Agent edit 1')).toContain('1 agent edit to');
    expect(copy).not.toMatch(/\bundo\b/iu);
    expect(agentInstantRunHistoryCheckpointNameV1(0)).toBe(AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1);
    expect(agentInstantRunHistoryCheckpointNameV1(2)).toBe('Agent edit 2');
  });
});

describe('the run-history hold auditions the checkpoint and always releases it', () => {
  it('nominates the before-window frame and shows it without selecting anything', () => {
    const { group: built, spies: called } = group([edit(1), edit(2)]);
    expect(built.hold?.frameId).toBe(AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1);

    built.hold?.onHoldStart(built.frames[0]!);
    expect(called.onAuditionCheckpoint).toHaveBeenCalledOnce();
    expect(called.onSelectRewindTarget).not.toHaveBeenCalled();
    expect(called.onArmRewind).not.toHaveBeenCalled();
    expect(called.onConfirmRewind, 'a captured release reverses nothing').not.toHaveBeenCalled();

    built.hold?.onHoldEnd();
    expect(called.onReleaseCheckpoint, 'every end restores the current pixels').toHaveBeenCalledOnce();
  });
});

describe('the run-history rewind is two labelled presses', () => {
  it('offers the action only for a target that removes at least one edit', () => {
    expect(group([edit(1), edit(2)], { selectedCheckpointIndex: null }).group.action?.disabled).toBe(true);
    // The newest checkpoint removes nothing, so there is nothing to confirm.
    expect(group([edit(1), edit(2)], { selectedCheckpointIndex: 2 }).group.action?.disabled).toBe(true);
    expect(group([edit(1), edit(2)], { selectedCheckpointIndex: 1 }).group.action?.disabled).toBe(false);
    // A target past a hand edit is refused by the same predicate the frame uses.
    expect(
      group([edit(1), edit(2, { pastHandBoundary: true })], { selectedCheckpointIndex: 2 }).group.action?.disabled,
    ).toBe(true);
  });

  it('arms on the first press and reverses nothing until the second', () => {
    const called = spies();
    const armedNot = group([edit(1), edit(2)], { selectedCheckpointIndex: 0 }, called).group;
    expect(armedNot.action?.label).toBe(AGENT_INSTANT_REWIND_ACTION_LABEL_V1);
    expect(armedNot.action?.description, 'the question is not asked until it is armed').toBeUndefined();

    armedNot.action?.onInvoke(armedNot.frames[0]!);
    expect(called.onArmRewind).toHaveBeenCalledOnce();
    expect(called.onConfirmRewind, 'the first press asks; it does not answer').not.toHaveBeenCalled();

    const armed = group([edit(1), edit(2)], { armed: true, selectedCheckpointIndex: 0 }, called).group;
    expect(armed.action?.label).toBe(AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1);
    expect(armed.action?.description).toBe(
      agentInstantRewindConfirmationCopyV1(2, AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1),
    );
    armed.action?.onInvoke(armed.frames[0]!);
    expect(called.onConfirmRewind).toHaveBeenCalledExactlyOnceWith(0);
  });

  it('confirms nothing while the action is unavailable, armed or not', () => {
    const called = spies();
    const built = group([edit(1)], { armed: true, selectedCheckpointIndex: null }, called).group;
    built.action?.onInvoke(built.frames[0]!);
    expect(called.onConfirmRewind).not.toHaveBeenCalled();
    expect(called.onArmRewind).not.toHaveBeenCalled();
  });

  it('withdraws the question when the control loses focus', () => {
    const called = spies();
    const built = group([edit(1)], { armed: true, selectedCheckpointIndex: 0 }, called).group;
    built.action?.onDismiss?.();
    expect(called.onDisarmRewind).toHaveBeenCalledOnce();
  });
});

describe('the frames component publishes a group and owns the History badge lifetime', () => {
  function renderFrames(overrides: Partial<Parameters<typeof AgentInstantRunHistoryFrames>[0]> = {}) {
    return render(
      <AgentInstantRunHistoryFrames
        edits={[edit(1)]}
        onAuditionCheckpoint={() => undefined}
        onAuditionEdit={() => undefined}
        onConfirmRewind={() => undefined}
        onGroupChange={() => undefined}
        onReleaseCheckpoint={() => undefined}
        onSelectRewindTarget={() => undefined}
        selectedCheckpointIndex={null}
        {...overrides}
      />,
    );
  }

  it('renders no DOM, publishes the group, and clears it on unmount', () => {
    const published: (AgentCanvasReplyFrameGroup | null)[] = [];
    const onGroupChange = vi.fn((next: AgentCanvasReplyFrameGroup | null) => { published.push(next); });
    const view = renderFrames({ onGroupChange });
    expect(view.container.innerHTML).toBe('');
    expect(published[0]?.label).toBe('1 agent edit · undoable · hold to compare');
    view.unmount();
    expect(published[published.length - 1]).toBeNull();
  });

  it('owns the two-press state, and a moved target starts the question over', () => {
    const published: (AgentCanvasReplyFrameGroup | null)[] = [];
    const onGroupChange = vi.fn((next: AgentCanvasReplyFrameGroup | null) => { published.push(next); });
    const onConfirmRewind = vi.fn();
    const edits = [edit(1), edit(2)];
    const view = renderFrames({ edits, onConfirmRewind, onGroupChange, selectedCheckpointIndex: 0 });

    const latest = (): AgentCanvasReplyFrameGroup => {
      const live = published.filter((entry) => entry !== null);
      const found = live[live.length - 1];
      expect(found).toBeTruthy();
      return found as AgentCanvasReplyFrameGroup;
    };
    expect(latest().action?.label).toBe(AGENT_INSTANT_REWIND_ACTION_LABEL_V1);

    act(() => { latest().action?.onInvoke(latest().frames[0]!); });
    expect(latest().action?.label).toBe(AGENT_INSTANT_REWIND_CONFIRM_LABEL_V1);
    expect(onConfirmRewind).not.toHaveBeenCalled();

    // A different target is a different question.
    view.rerender(
      <AgentInstantRunHistoryFrames
        edits={edits}
        onAuditionCheckpoint={() => undefined}
        onAuditionEdit={() => undefined}
        onConfirmRewind={onConfirmRewind}
        onGroupChange={onGroupChange}
        onReleaseCheckpoint={() => undefined}
        onSelectRewindTarget={() => undefined}
        selectedCheckpointIndex={1}
      />,
    );
    expect(latest().action?.label, 'a moved target disarms').toBe(AGENT_INSTANT_REWIND_ACTION_LABEL_V1);

    act(() => { latest().action?.onInvoke(latest().frames[1]!); });
    act(() => { latest().action?.onInvoke(latest().frames[1]!); });
    expect(onConfirmRewind).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('installs the History row badge for exactly as long as it is mounted', () => {
    const view = renderFrames({ edits: [] });
    expect(installSurface).toHaveBeenCalledOnce();
    expect(uninstallSurface).not.toHaveBeenCalled();
    view.unmount();
    expect(uninstallSurface).toHaveBeenCalledOnce();
  });
});
