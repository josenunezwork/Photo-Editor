// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1,
  AGENT_INSTANT_RUN_HISTORY_GROUP_ID_V1,
  agentInstantRunHistoryFrameMeasurementsV1,
  agentInstantRunHistoryReadingV1,
  AgentInstantRunHistoryFrames,
  buildAgentInstantRunHistoryFrameGroupV1,
  type AgentInstantRunHistoryEditV1,
  type AgentInstantRunHistoryEvidenceHalfV1,
  type AgentInstantRunHistoryFrameGroupInputV1,
} from './AgentInstantRunHistoryFrames';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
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

/*
  ══ CR8-evidence: readings belong to one command, or to none ═══════════════

  § 3.3 requires the comparison to be "frame-after versus that frame's real
  predecessor, never recomputed against whichever frame happens to be selected
  later". The run loop captures its two halves several awaits apart and marks
  the command later still, so the ONLY thing standing between an honest reading
  and a reading of somebody else's edit is the revision arithmetic below.

  These cases are the mutation the lane's verification runs: neutralise the
  predecessor conjunct and the "wrong command" case goes green, which is what
  a frame silently carrying its neighbour's numbers looks like from the inside.
*/

function inspection(highlightsBp: number): AgentImageInspectionV1 {
  return {
    digest: 'd'.repeat(64),
    metrics: { clipping: { highlights: highlightsBp, shadows: 0 } },
    sampleCount: 4_096,
    scope: 'document',
    version: 'agent-image-inspection-v1',
  };
}

/** The one metric these cases vary, read back out of the opaque metric map. */
function highlightsOf(value: AgentImageInspectionV1 | null | undefined): number | null {
  const metrics = value?.metrics as
    | Readonly<Record<string, { readonly highlights?: number } | undefined>>
    | undefined;
  return metrics?.['clipping']?.highlights ?? null;
}

function half(
  revision: number,
  highlightsBp: number,
  documentId = 'doc-1',
): AgentInstantRunHistoryEvidenceHalfV1 {
  return { documentId, inspection: inspection(highlightsBp), revision };
}

describe('a marked command carries the readings of that command, or none', () => {
  it('pairs the capture whose after IS the published revision and whose before is its predecessor', () => {
    const reading = agentInstantRunHistoryReadingV1({
      after: half(6, 240),
      before: half(5, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 6,
    });
    expect(reading).not.toBeNull();
    expect(highlightsOf(reading?.beforeInspection)).toBe(0);
    expect(highlightsOf(reading?.afterInspection)).toBe(240);
    expect(reading?.documentRevision).toBe(6);
    expect(reading?.documentGeneration).toBe(3);
  });

  it('refuses a before that is not this command’s immediate predecessor', () => {
    // The capture of the PREVIOUS edit (4 → 5), offered to the mark of the next
    // one (6 → 7). Every field is well formed and the numbers are real; they
    // are just somebody else's, which is the whole point.
    expect(agentInstantRunHistoryReadingV1({
      after: half(7, 240),
      before: half(4, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 7,
    })).toBeNull();
  });

  it('refuses an after that is not the published revision', () => {
    expect(agentInstantRunHistoryReadingV1({
      after: half(6, 240),
      before: half(5, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 7,
    })).toBeNull();
  });

  it('refuses a pair read from a different document', () => {
    expect(agentInstantRunHistoryReadingV1({
      after: half(6, 240, 'doc-2'),
      before: half(5, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 6,
    })).toBeNull();
    expect(agentInstantRunHistoryReadingV1({
      after: half(6, 240),
      before: half(5, 0, 'doc-2'),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 6,
    })).toBeNull();
  });

  it('refuses a lone half, and a non-integer revision', () => {
    for (const input of [
      { after: half(6, 240), before: null },
      { after: null, before: half(5, 0) },
      { after: null, before: null },
    ])
      expect(agentInstantRunHistoryReadingV1({
        ...input,
        documentGeneration: 3,
        documentId: 'doc-1',
        revisionAfter: 6,
      })).toBeNull();
    expect(agentInstantRunHistoryReadingV1({
      after: half(6, 240),
      before: half(5, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter: 6.5,
    })).toBeNull();
  });
});

describe('the run-history frames carry their readings, keyed by frame id', () => {
  const reading = (revisionAfter: number, highlightsBp: number) =>
    agentInstantRunHistoryReadingV1({
      after: half(revisionAfter, highlightsBp),
      before: half(revisionAfter - 1, 0),
      documentGeneration: 3,
      documentId: 'doc-1',
      revisionAfter,
    }) ?? undefined;

  it('keys each reading to the frame the host displays for that edit', () => {
    const measurements = agentInstantRunHistoryFrameMeasurementsV1([
      edit(1, { reading: reading(6, 240) }),
      edit(2, { reading: reading(7, 10) }),
    ]);
    const group = buildAgentInstantRunHistoryFrameGroupV1({
      ...spies(),
      armed: false,
      edits: [edit(1), edit(2)],
      selectedCheckpointIndex: null,
    });
    // Frame 1 is "after the first edit", so its reading is the first edit's.
    expect(measurements.map((frame) => frame.frameId))
      .toEqual([group.frames[1]?.id, group.frames[2]?.id]);
    expect(highlightsOf(measurements[0]?.afterInspection)).toBe(240);
    expect(highlightsOf(measurements[1]?.afterInspection)).toBe(10);
  });

  it('gives the before-window frame no reading at all', () => {
    const measurements = agentInstantRunHistoryFrameMeasurementsV1([
      edit(1, { reading: reading(6, 240) }),
    ]);
    expect(
      measurements.some((frame) => frame.frameId === AGENT_INSTANT_RUN_HISTORY_BEFORE_FRAME_ID_V1),
    ).toBe(false);
  });

  it('omits an unmeasured edit rather than publishing an empty record', () => {
    // § 3.3's degradation, and the reason cr8a-feed refused this seat: a frame
    // with no record shows no reading line, never "8 checks not measured".
    const measurements = agentInstantRunHistoryFrameMeasurementsV1([
      edit(1),
      edit(2, { reading: reading(7, 240) }),
    ]);
    expect(measurements).toHaveLength(1);
    const group = buildAgentInstantRunHistoryFrameGroupV1({
      ...spies(),
      armed: false,
      edits: [edit(1), edit(2)],
      selectedCheckpointIndex: null,
    });
    expect(measurements[0]?.frameId).toBe(group.frames[2]?.id);
  });

  it('marks every reading as a history state, which is what refuses it a control', () => {
    const measurements = agentInstantRunHistoryFrameMeasurementsV1([
      edit(1, { reading: reading(6, 240) }),
    ]);
    expect(measurements[0]?.choice).toEqual({
      historyCommandId: 'agent-history-1',
      kind: 'run-history',
    });
    // No diff receipt describes exactly this command, so the perceptual pair
    // stays honestly unmeasured rather than borrowing another turn's.
    expect(measurements[0]?.checkpointDiff).toBeNull();
  });

  it('publishes nothing for a window that has applied nothing', () => {
    expect(agentInstantRunHistoryFrameMeasurementsV1([])).toEqual([]);
  });
});
