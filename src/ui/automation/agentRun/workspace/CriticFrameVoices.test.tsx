// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as agentEditCriticModule from '@/lib/automation/agent/agentEditCritic';
import {
  AGENT_IMAGE_INSPECTION_V1,
  type AgentImageInspectionV1,
} from '@/lib/automation/agent/agentImageInspection';
import {
  AGENT_CRITIC_CALIBRATION_V1,
  type AgentCriticCalibrationStateV1,
} from '@/lib/automation/agent/review/agentCriticCalibrationV1';
import {
  agentCriticRuntimeFromModuleV1,
  projectAgentCriticReportV1,
  type AgentCriticRuntimeV1,
} from '@/lib/automation/agent/review/agentCriticProjectionV1';

import {
  AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY,
  AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
  AGENT_CRITIC_NO_ALTERNATIVE_COPY,
  agentCriticChecksNotMeasuredCopyV1,
} from './copy';
import {
  CriticFrameVoices,
  selectAgentCriticAlternativeFrameV1,
  type AgentCriticMeasuredCandidateV1,
  type CanvasReplyMeasuredFrameV1,
  type CriticFrameTargetV1,
} from './CriticFrameVoices';

afterEach(cleanup);

const RUNTIME: AgentCriticRuntimeV1 = agentCriticRuntimeFromModuleV1(agentEditCriticModule);

const APPROVED: AgentCriticCalibrationStateV1 = Object.freeze({
  clipping: 'approved',
  nonClipping: 'approved',
  corpusVersion: 'cr8a-test-corpus-2026-09-04',
});

function histogramBins(): Record<string, number> {
  const bins: Record<string, number> = {};
  for (let bin = 0; bin < 16; bin += 1) bins[`bin${String(bin).padStart(2, '0')}`] = 625;
  return bins;
}

function inspection(overrides: {
  readonly clippingHighlights?: number;
  readonly gamutClipped?: number;
} = {}): AgentImageInspectionV1 {
  return {
    version: AGENT_IMAGE_INSPECTION_V1,
    scope: 'document',
    sampleCount: 64,
    metrics: {
      clipping: { highlights: overrides.clippingHighlights ?? 0, shadows: 0 },
      'white-balance': { redGreen: 5000, blueGreen: 5000 },
      'zone-stats': { highlightsMean: 8000, midtonesMean: 5000, shadowsMean: 2000 },
      saturation: { gamutClipped: overrides.gamutClipped ?? 0, meanChroma: 1200, p95Chroma: 4000 },
      'luminance-histogram': histogramBins(),
    },
    digest: 'a'.repeat(64),
  } as AgentImageInspectionV1;
}

const SUBJECT = {
  documentId: 'doc-1',
  documentRevision: 7,
  documentGeneration: 3,
  proposalFingerprint: 'fp-1',
  reportGeneration: 1,
} as const;

function measuredFrame(
  frameId: string,
  overrides: Partial<CanvasReplyMeasuredFrameV1> & {
    readonly clippingHighlights?: number;
    readonly gamutClipped?: number;
  } = {},
): CanvasReplyMeasuredFrameV1 {
  const { clippingHighlights, gamutClipped, ...rest } = overrides;
  return {
    ...SUBJECT,
    frameId,
    choice: { kind: 'shipped-scale', id: `${frameId}-scale`, scalePercent: 100 },
    beforeInspection: inspection(),
    afterInspection: inspection({ clippingHighlights, gamutClipped }),
    checkpointDiff: null,
    ...rest,
  };
}

function projectionFor(frame: CanvasReplyMeasuredFrameV1) {
  return projectAgentCriticReportV1({
    calibration: APPROVED,
    report: RUNTIME.evaluate(frame.beforeInspection, frame.afterInspection, frame.checkpointDiff),
    runtime: RUNTIME.adapter,
  });
}

function candidate(
  frame: CanvasReplyMeasuredFrameV1,
  index: number,
): AgentCriticMeasuredCandidateV1 {
  return { frame, index, projection: projectionFor(frame) };
}

function target(id: string, overrides: Partial<CriticFrameTargetV1> = {}): CriticFrameTargetV1 {
  return { id, label: `frame ${id}`, onCommit: vi.fn(), ...overrides };
}

describe('CR8 §3.2 — selecting the one alternative a reading may point at', () => {
  const displayed = measuredFrame('a', { clippingHighlights: 900 });
  const displayedProjection = projectionFor(displayed);

  function select(candidates: readonly AgentCriticMeasuredCandidateV1[]) {
    return selectAgentCriticAlternativeFrameV1({
      candidates,
      code: 'highlight-clipping-introduced',
      displayed,
      displayedIndex: 0,
      displayedProjection,
    });
  }

  it('chooses a registered frame that carries less of the implicated reading', () => {
    const better = measuredFrame('b', { clippingHighlights: 150 });
    expect(select([candidate(displayed, 0), candidate(better, 1)])?.frameId).toBe('b');
  });

  it('refuses a frame that measures the same or worse', () => {
    const same = measuredFrame('b', { clippingHighlights: 900 });
    const worse = measuredFrame('c', { clippingHighlights: 4_000 });
    expect(select([candidate(displayed, 0), candidate(same, 1), candidate(worse, 2)])).toBeNull();
  });

  it('refuses a frame that trades the reading for new clipping elsewhere', () => {
    // It clears highlight clipping and introduces shadow clipping. A suggestion
    // that moved the problem would be the most persuasive wrong offer here.
    const traded: CanvasReplyMeasuredFrameV1 = {
      ...measuredFrame('b'),
      afterInspection: {
        ...inspection(),
        metrics: {
          ...inspection().metrics,
          clipping: { highlights: 0, shadows: 900 },
        },
      } as AgentImageInspectionV1,
    };
    expect(select([candidate(displayed, 0), candidate(traded, 1)])).toBeNull();
  });

  it('refuses a frame about a different document, revision, or proposal', () => {
    const otherRevision = measuredFrame('b', { clippingHighlights: 0, documentRevision: 8 });
    const otherProposal = measuredFrame('c', { clippingHighlights: 0, proposalFingerprint: 'fp-2' });
    expect(select([candidate(otherRevision, 1), candidate(otherProposal, 2)])).toBeNull();
  });

  it('refuses a value the person never authored', () => {
    // Only a shipped scale or a shipped preset may be auditioned: a handle
    // release belongs to the hand that made it, and a history state is a
    // committed past, not an offer.
    const handle = measuredFrame('b', {
      clippingHighlights: 0,
      choice: { kind: 'human-handle', fingerprint: 'release-1' },
    });
    const history = measuredFrame('c', {
      clippingHighlights: 0,
      choice: { kind: 'run-history', historyCommandId: 'cmd-1' },
    });
    expect(select([candidate(handle, 1), candidate(history, 2)])).toBeNull();
  });

  it('offers nothing at all when the displayed frame is a history state', () => {
    const history = measuredFrame('a', {
      clippingHighlights: 900,
      choice: { kind: 'run-history', historyCommandId: 'cmd-1' },
    });
    const better = measuredFrame('b', { clippingHighlights: 0 });
    expect(selectAgentCriticAlternativeFrameV1({
      candidates: [candidate(history, 0), candidate(better, 1)],
      code: 'highlight-clipping-introduced',
      displayed: history,
      displayedIndex: 0,
      displayedProjection: projectionFor(history),
    })).toBeNull();
  });

  it('takes the nearest frame in the registering lane’s own order, then the stable id', () => {
    const near = measuredFrame('m', { clippingHighlights: 0 });
    const far = measuredFrame('b', { clippingHighlights: 0 });
    expect(select([candidate(far, 9), candidate(near, 1)])?.frameId).toBe('m');

    const tieLow = measuredFrame('b', { clippingHighlights: 0 });
    const tieHigh = measuredFrame('z', { clippingHighlights: 0 });
    expect(selectAgentCriticAlternativeFrameV1({
      candidates: [candidate(tieHigh, 1), candidate(tieLow, 1)],
      code: 'highlight-clipping-introduced',
      displayed,
      displayedIndex: 0,
      displayedProjection,
    })?.frameId).toBe('b');
  });
});

describe('CR8 §3.2 — the frame voices surface', () => {
  const displayed = measuredFrame('a', { clippingHighlights: 900 });
  const better = measuredFrame('b', { clippingHighlights: 150 });

  function renderVoices(overrides: {
    readonly calibration?: AgentCriticCalibrationStateV1;
    readonly frames?: readonly CriticFrameTargetV1[];
    readonly measurements?: readonly CanvasReplyMeasuredFrameV1[];
    readonly displayedFrameId?: string;
    readonly loadCriticRuntime?: () => Promise<AgentCriticRuntimeV1>;
  } = {}) {
    const frames = overrides.frames ?? [target('a'), target('b')];
    render(
      <CriticFrameVoices
        calibration={overrides.calibration ?? APPROVED}
        descriptionId="critic-description"
        displayedFrameId={overrides.displayedFrameId ?? 'a'}
        frames={frames}
        loadCriticRuntime={overrides.loadCriticRuntime ?? (() => Promise.resolve(RUNTIME))}
        measurements={overrides.measurements ?? [displayed, better]}
      />,
    );
    return frames;
  }

  it('speaks the reading for the displayed frame in its own named region', async () => {
    renderVoices();
    const region = await screen.findByRole('region', {
      name: AGENT_CRITIC_FRAME_SUGGESTIONS_REGION_COPY,
    });
    expect(region.getAttribute('data-critic-frame-id')).toBe('a');
    const clause = agentEditCriticModule.describeAgentEditCriticFindingV1({
      code: 'highlight-clipping-introduced', magnitudeBp: 900, severity: 'caution',
    });
    expect(region.textContent).toContain(clause);
    expect(region.textContent).toContain('Printer');
    expect(region.textContent).toContain('Protect.');
    // The evaluator's own standing scope sentence, verbatim.
    expect(region.textContent)
      .toContain(agentEditCriticModule.AGENT_EDIT_CRITIC_SCOPE_LINE_V1);
  });

  it('renders nothing at all for a frame the owning lane never measured', () => {
    renderVoices({ displayedFrameId: 'b', measurements: [] });
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('mounts no control and says nothing while the evaluator is still loading', () => {
    renderVoices({ loadCriticRuntime: () => new Promise<AgentCriticRuntimeV1>(() => {}) });
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says not measured, and offers nothing, when the evaluator chunk is unavailable', async () => {
    renderVoices({ loadCriticRuntime: () => Promise.reject(new Error('offline')) });
    expect(await screen.findByText(AGENT_CRITIC_CHECKS_UNAVAILABLE_COPY)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('states unmeasured critics rather than reporting them clean', async () => {
    const unmeasured = measuredFrame('a', { beforeInspection: null, afterInspection: null });
    renderVoices({ frames: [target('a')], measurements: [unmeasured] });
    // All eight fail closed: five inspection-sourced plus the two perceptual
    // codes with no ΔE receipt, and tone banding with no histogram.
    expect(await screen.findByText(agentCriticChecksNotMeasuredCopyV1(8))).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps non-clipping voices silent at the shipped calibration constant', async () => {
    const gamut = measuredFrame('a', { gamutClipped: 900 });
    renderVoices({
      calibration: AGENT_CRITIC_CALIBRATION_V1,
      frames: [target('a')],
      measurements: [gamut],
    });
    await waitFor(() => {
      expect(document.querySelector('[data-critic-frame-voices]')).toBeTruthy();
    });
    expect(document.querySelector('[data-critic-code="chroma-gamut-clipped"]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders readable copy, not a disabled control, when no frame is better', async () => {
    renderVoices({ frames: [target('a')], measurements: [displayed] });
    expect(await screen.findByText(AGENT_CRITIC_NO_ALTERNATIVE_COPY)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('CR8 §2.1 constraint 12 — a press may not resolve its own audition', () => {
  const displayed = measuredFrame('a', { clippingHighlights: 900 });
  const better = measuredFrame('b', { clippingHighlights: 150 });

  function renderWithSpies() {
    const onAudition = vi.fn();
    const onCommit = vi.fn();
    const frames = [target('a'), { id: 'b', label: 'frame 2 of 2', onAudition, onCommit }];
    render(
      <CriticFrameVoices
        calibration={APPROVED}
        descriptionId="critic-description"
        displayedFrameId="a"
        frames={frames}
        loadCriticRuntime={() => Promise.resolve(RUNTIME)}
        measurements={[displayed, better]}
      />,
    );
    return { onAudition, onCommit };
  }

  it('commits on the click that follows a hover, and auditions exactly once', async () => {
    const { onAudition, onCommit } = renderWithSpies();
    const button = await screen.findByRole('button');
    fireEvent.pointerEnter(button);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('needs a second tap when the first tap is what created the audition', async () => {
    const { onAudition, onCommit } = renderWithSpies();
    const button = await screen.findByRole('button');
    // A touch delivers no pointerenter, so this press IS the audition.
    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.pointerDown(button);
    fireEvent.click(button);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('commits from the keyboard, because focus is the audition', async () => {
    const { onAudition, onCommit } = renderWithSpies();
    const button = await screen.findByRole('button');
    fireEvent.focus(button);
    fireEvent.click(button);
    expect(onAudition).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('consumes the selection, so a repeated activation cannot commit twice', async () => {
    const { onCommit } = renderWithSpies();
    const button = await screen.findByRole('button');
    fireEvent.pointerEnter(button);
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it('says the commit in the control’s own accessible name', async () => {
    renderWithSpies();
    const button = await screen.findByRole('button');
    expect(button.getAttribute('aria-label')?.startsWith('Approve frame 2 of 2:')).toBe(true);
    expect(button.getAttribute('aria-label')).toContain('Highlight clipping increased');
  });
});
