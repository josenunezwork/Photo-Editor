// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1,
  AGENT_INSTANT_FRAMES_IDLE_LABEL_V1,
  AGENT_INSTANT_FRAME_THUMBNAIL_UNAVAILABLE_V1,
  AGENT_INSTANT_HAND_BOUNDARY_COPY_V1,
  AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1,
  AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1,
  AgentInstantRunHistoryFrames,
  agentInstantRewindConfirmationCopyV1,
  agentInstantRunHistoryGroupLabelV1,
  buildAgentInstantRunHistoryFrameGroupV1,
  type AgentInstantRunHistoryEditV1,
} from './AgentInstantRunHistoryFrames';
import type { AgentCanvasReplyFrameGroup } from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';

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

function group(edits: readonly AgentInstantRunHistoryEditV1[], spies = {
  onAuditionCheckpoint: vi.fn(),
  onAuditionEdit: vi.fn(),
  onSelectRewindTarget: vi.fn(),
}) {
  return { group: buildAgentInstantRunHistoryFrameGroupV1({ edits, ...spies }), spies };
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
    const { group: built, spies } = group([edit(1), edit(2)]);
    built.frames[0]?.onAudition?.();
    expect(spies.onAuditionCheckpoint).toHaveBeenCalledOnce();
    expect(spies.onAuditionEdit).not.toHaveBeenCalled();

    built.frames[2]?.onAudition?.();
    expect(spies.onAuditionEdit).toHaveBeenCalledExactlyOnceWith(2);
    // Auditioning is a preview: it never touches the rewind target.
    expect(spies.onSelectRewindTarget).not.toHaveBeenCalled();
  });

  it('commits a frame to a rewind TARGET only — the host’s onCommit selects and stops', () => {
    const { group: built, spies } = group([edit(1), edit(2)]);
    built.frames[0]?.onCommit();
    built.frames[2]?.onCommit();
    expect(spies.onSelectRewindTarget.mock.calls).toEqual([[0], [2]]);
  });

  it('refuses to select a target past a hand edit, while still allowing the comparison', () => {
    const { group: built, spies } = group([edit(1), edit(2, { pastHandBoundary: true })]);
    expect(built.frames[2]?.label).toContain(AGENT_INSTANT_HAND_BOUNDARY_COPY_V1);
    built.frames[2]?.onCommit();
    expect(spies.onSelectRewindTarget).not.toHaveBeenCalled();
    built.frames[2]?.onAudition?.();
    expect(spies.onAuditionEdit).toHaveBeenCalledExactlyOnceWith(2);
    // The frames before the boundary are still selectable.
    built.frames[1]?.onCommit();
    expect(spies.onSelectRewindTarget).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('asks the second confirmation without ever calling it Undo', () => {
    const copy = agentInstantRewindConfirmationCopyV1(3, AGENT_INSTANT_BEFORE_WINDOW_FRAME_LABEL_V1);
    expect(copy).toBe(
      'Rewind 3 agent edits to Before this window? This ends Instant. You can still use Redo in History.',
    );
    expect(agentInstantRewindConfirmationCopyV1(1, 'Agent edit 1')).toContain('1 agent edit to');
    expect(copy).not.toMatch(/\bundo\b/iu);
  });
});

describe('the frames component publishes a group and owns the History badge lifetime', () => {
  it('renders no DOM, publishes the group, and clears it on unmount', () => {
    const published: (AgentCanvasReplyFrameGroup | null)[] = [];
    const onGroupChange = vi.fn((next: AgentCanvasReplyFrameGroup | null) => { published.push(next); });
    const view = render(
      <AgentInstantRunHistoryFrames
        edits={[edit(1)]}
        onAuditionCheckpoint={() => undefined}
        onAuditionEdit={() => undefined}
        onGroupChange={onGroupChange}
        onSelectRewindTarget={() => undefined}
      />,
    );
    expect(view.container.innerHTML).toBe('');
    expect(published[0]?.label).toBe('1 agent edit · undoable · hold to compare');
    view.unmount();
    expect(published[published.length - 1]).toBeNull();
  });

  it('installs the History row badge for exactly as long as it is mounted', () => {
    const view = render(
      <AgentInstantRunHistoryFrames
        edits={[]}
        onAuditionCheckpoint={() => undefined}
        onAuditionEdit={() => undefined}
        onGroupChange={() => undefined}
        onSelectRewindTarget={() => undefined}
      />,
    );
    expect(installSurface).toHaveBeenCalledOnce();
    expect(uninstallSurface).not.toHaveBeenCalled();
    view.unmount();
    expect(uninstallSurface).toHaveBeenCalledOnce();
  });
});
