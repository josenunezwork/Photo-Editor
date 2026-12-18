import { describe, expect, it } from 'vitest';
import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import {
  GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT,
  formatGeneralImageClock,
  generalImageKeepTooltip,
  generalImageKeptRowText,
  generalImageResultLine,
  generalImageResultLineFromView,
  generalImageResultLineInputFromView,
  generalImageResultPresentation,
  generalImageResultPresentationFromView,
  generalImageSessionThreadNote,
  type GeneralImageResultLineInput,
} from './generalImageResultLine';
import { GENERAL_IMAGE_RESULT_LINE_COPY } from './generalImageResultLineCopy';

const RETIRED_WORDS = [
  'Partial Draft',
  'Supported Changes',
  'Still to Address',
  'The engine is not satisfied',
] as const;

function expectNoRetiredWords(value: unknown): void {
  const strings: string[] = [];
  const collect = (node: unknown): void => {
    if (typeof node === 'string') {
      strings.push(node);
    } else if (Array.isArray(node)) {
      for (const item of node) collect(item);
    } else if (node && typeof node === 'object') {
      for (const entry of Object.values(node)) collect(entry);
    }
  };
  collect(value);
  for (const text of strings) {
    for (const retired of RETIRED_WORDS) {
      expect(text.toLowerCase(), `found retired phrase "${retired}" in "${text}"`).not.toContain(retired.toLowerCase());
    }
  }
}

function makeCandidate(overrides: Partial<GeneralImageCandidate> = {}): GeneralImageCandidate {
  return {
    id: 'cand-1',
    pixels: { width: 100, height: 100, rgbaBase64: 'AAAA' },
    summary: 'White background and shadow added.',
    measurement: {
      changedPixels: 500,
      totalPixels: 10_000,
      meanAbsoluteDelta: 12,
      maxOutsideMaskDelta: 0,
      opaquePixels: 10_000,
    },
    hardChecks: 'passed',
    review: 'accepted',
    reviewSummary: 'Accepted.',
    reviewRevision: 0,
    requirementIds: ['r1', 'r2'],
    metRequirementIds: ['r1', 'r2'],
    ...overrides,
  };
}

function makeView(overrides: Partial<GeneralImageTaskView> = {}): GeneralImageTaskView {
  return {
    taskId: 'task-1',
    assignmentId: 'assign-1',
    step: 1,
    requirements: [
      { id: 'r1', text: 'white background', status: 'met', step: null, basis: 'model' },
      { id: 'r2', text: 'shadow', status: 'met', step: null, basis: 'model' },
    ],
    steps: [],
    source: null,
    canContinue: false,
    canProceed: false,
    transitionPending: false,
    phase: 'ready',
    pace: 'until-accepted',
    holdRequested: false,
    holdPoint: null,
    pendingDirection: null,
    activeRequest: null,
    startedAt: 1_000,
    deadlineAt: null,
    tasks: [],
    notice: null,
    activeRequirementIds: [],
    intentRevision: 0,
    goal: 'white background and shadow',
    journal: [],
    observations: [],
    candidates: [],
    selectedCandidateId: 'cand-1',
    incumbentCandidateId: 'cand-1',
    attempts: [],
    noProgressStreak: 0,
    question: null,
    summary: '',
    unmet: [],
    experiments: 1,
    inspections: 0,
    modelCalls: 1,
    imageCostMicros: 0,
    modelCostMicros: 0,
    modelAllowanceMicros: 0,
    modelReceipts: [],
    error: null,
    ...overrides,
  };
}

describe('generalImageResultLine', () => {
  it('caps check lines at one', () => {
    expect(GENERAL_IMAGE_WHAT_TO_CHECK_LIMIT).toBe(1);
  });

  it('returns null when all requirements are met and nothing needs checking', () => {
    const input: GeneralImageResultLineInput = {
      requirements: [
        { id: 'r1', text: 'white background', status: 'met' },
        { id: 'r2', text: 'shadow', status: 'kept' },
      ],
    };
    expect(generalImageResultLine(input)).toBeNull();
    expect(generalImageResultPresentation(input)).toEqual({
      line: null,
      keepTooltip: null,
      threadNote: null,
      keptRowText: null,
    });
  });

  it('formats two met and one open part as Done / Not done with one Try chip and Kept tally', () => {
    const line = generalImageResultLine({
      requirements: [
        { id: 'r1', text: 'white background', status: 'met' },
        { id: 'r2', text: 'shadow', status: 'met' },
        { id: 'r3', text: 'remove the sticker', status: 'open' },
      ],
    });

    expect(line).not.toBeNull();
    expect(line?.kind).toBe('partial');
    expect(line?.text).toBe('Done: white background, shadow. Not done: remove the sticker.');
    expect(line?.chips).toEqual([
      {
        id: 'r3',
        kind: 'try',
        label: 'Try: remove the sticker',
        words: 'remove the sticker',
      },
    ]);
    expect(line?.keptRowText).toBe('Kept · 2 of 3');
    expect(generalImageKeptRowText(2, 3)).toBe('Kept · 2 of 3');
    expect(generalImageKeptRowText(3, 3)).toBeNull();
    expectNoRetiredWords(line);
  });

  it('handles zero met parts and multiple open parts with one Try chip per open part', () => {
    const line = generalImageResultLine({
      requirements: [
        { id: 'r1', text: 'remove the sticker.', status: 'open' },
        { id: 'r2', text: 'straighten the box.', status: 'open' },
      ],
    });
    expect(line?.kind).toBe('partial');
    expect(line?.text).toBe('Not done: remove the sticker, straighten the box.');
    expect(line?.chips.map(chip => chip.label)).toEqual([
      'Try: remove the sticker',
      'Try: straighten the box',
    ]);
    expect(line?.chips.map(chip => chip.words)).toEqual([
      'remove the sticker.',
      'straighten the box.',
    ]);
  });

  it('formats a single doubt with its fix as the first chip', () => {
    const line = generalImageResultLine({
      doubts: [
        {
          id: 'd1',
          note: 'Check the left edge of the box.',
          fixLabel: 'Touch up rim edges here',
        },
      ],
    });

    expect(line).not.toBeNull();
    expect(line?.kind).toBe('doubt');
    expect(line?.text).toBe('Check the left edge of the box.');
    expect(line?.chips).toEqual([
      {
        id: 'd1',
        kind: 'fix',
        label: 'Fix: the left edge of the box',
        words: 'the left edge of the box',
        fixLabel: 'Touch up rim edges here',
        doubtCount: 1,
        doubtIndex: 0,
      },
    ]);
  });

  it('collapses two doubts into one line ending "and 1 more" with one fix chip', () => {
    const line = generalImageResultLine({
      doubts: [
        { id: 'd1', note: 'Check the left edge of the box.' },
        { id: 'd2', note: 'Faint shadow near the right edge.' },
      ],
    });

    expect(line).not.toBeNull();
    expect(line?.kind).toBe('doubt');
    expect(line?.text).not.toContain('\n');
    expect(line?.text).toBe('Check the left edge of the box · and 1 more');
    expect(line?.text.endsWith('and 1 more')).toBe(true);
    expect(line?.chips).toHaveLength(1);
    expect(line?.chips[0]?.kind).toBe('fix');
    expect(line?.chips[0]?.doubtCount).toBe(2);
  });

  it('omits the fix chip when doubts are not repairable and ignores internal jargon notes', () => {
    const line = generalImageResultLine({
      doubts: [
        { note: 'Scene model erosion delta E exceeded threshold.' },
        { note: 'Check the left edge of the box.', repairable: false },
      ],
    });
    expect(line?.kind).toBe('doubt');
    expect(line?.text).toBe('Check the left edge of the box.');
    expect(line?.chips).toEqual([]);
  });

  it('puts keep-blocked first when critic warning, advice, and keep-blocked all apply', () => {
    const line = generalImageResultLine({
      keepBlockedReason: 'Checking whether this draft can be kept…',
      criticWarning: 'The engine is not satisfied with this result: Rough edge on the left.',
      advice: 'Only the marked area changed.',
      doubts: [{ note: 'Check the left edge of the box.' }],
    });

    expect(line).not.toBeNull();
    expect(line?.kind).toBe('blocked');
    expect(line?.text).toBe('Checking whether this draft can be kept…');
    expect(line?.text).not.toContain('\n');
    expectNoRetiredWords(line);
  });

  it('formats still improving with m:ss, non-breaking spaces, and stop: true', () => {
    const line = generalImageResultLine({
      stillImproving: true,
      elapsedMs: 42_000,
      doubts: [{ note: 'Check the left edge of the box.' }],
    });

    expect(line).not.toBeNull();
    expect(line?.kind).toBe('improving');
    expect(line?.text).toBe('Still improving\u00A0·\u00A00:42');
    expect(line?.stop).toBe(true);
    expect(line?.chips).toEqual([]);
    expect(formatGeneralImageClock(72_000)).toBe('1:12');
    expect(formatGeneralImageClock(5_000)).toBe('0:05');
  });

  it('returns the draft-resolution note only as keepTooltip at zoom >= 100%, never as a line', () => {
    const at100 = generalImageResultPresentation({
      isDownscaledDraft: true,
      zoom: 1,
    });
    expect(at100.line).toBeNull();
    expect(at100.keepTooltip).toBe(GENERAL_IMAGE_RESULT_LINE_COPY.keepTooltipDraftResolution);

    const below100 = generalImageResultPresentation({
      isDownscaledDraft: true,
      zoom: 0.95,
    });
    expect(below100.line).toBeNull();
    expect(below100.keepTooltip).toBeNull();

    expect(generalImageKeepTooltip({ isDownscaledDraft: false, zoom: 2 })).toBeNull();
    expect(generalImageResultLine({ advice: GENERAL_IMAGE_RESULT_LINE_COPY.keepTooltipDraftResolution })).toBeNull();
  });

  it('returns the session thread note only for the first engine result and never for device results', () => {
    const firstEngine = generalImageResultPresentation({
      source: 'engine',
      isFirstEngineResult: true,
      durationMs: 72_000,
    });
    expect(firstEngine.line).toBeNull();
    expect(firstEngine.threadNote).toBe('Made by the image engine in 1:12.');

    expect(generalImageSessionThreadNote({
      source: 'engine',
      isFirstEngineResult: false,
      durationMs: 72_000,
    })).toBeNull();

    expect(generalImageSessionThreadNote({
      source: 'device',
      isFirstEngineResult: true,
      durationMs: 72_000,
    })).toBeNull();

    expect(generalImageSessionThreadNote({
      source: 'engine',
      isFirstEngineResult: true,
      durationMs: null,
    })).toBeNull();
  });

  it('never emits any retired words across copy or sanitized inputs', () => {
    expectNoRetiredWords(GENERAL_IMAGE_RESULT_LINE_COPY);

    const scenarios: GeneralImageResultLineInput[] = [
      { keepBlockedReason: 'Partial Draft: Keep Supported Changes is blocked.' },
      { keepBlockedReason: 'The engine is not satisfied' },
      { criticWarning: 'The engine is not satisfied with this result: Rough edge on the left.' },
      { criticWarning: 'The engine is not satisfied' },
      { advice: 'Still to Address: clean the collar.' },
      {
        requirements: [
          { text: 'Supported Changes applied', status: 'met' },
          { text: 'Still to Address: remove the sticker', status: 'open' },
        ],
      },
      {
        doubts: [
          { note: 'The engine is not satisfied with this result: Check the left edge.', fixLabel: 'Partial Draft fix' },
        ],
      },
    ];

    for (const scenario of scenarios) {
      const presentation = generalImageResultPresentation(scenario);
      expectNoRetiredWords(presentation);
      expect(presentation.line?.text.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('adapts a real GeneralImageTaskView and selected candidate cleanly', () => {
    const candidate = makeCandidate({ metRequirementIds: ['r1', 'r2'] });
    const allMetView = makeView({ candidates: [candidate] });
    expect(generalImageResultLineFromView(allMetView, candidate)).toBeNull();

    const partialView = makeView({
      phase: 'partial',
      requirements: [
        { id: 'r1', text: 'white background', status: 'met', step: null, basis: 'model' },
        { id: 'r2', text: 'shadow', status: 'open', step: null, basis: 'model' },
        { id: 'r3', text: 'remove the sticker', status: 'open', step: null, basis: 'model' },
      ],
      candidates: [candidate],
      tasks: [{
        taskId: 'task-1',
        step: 1,
        outcome: 'partial',
        startedAt: 1_000,
        endedAt: 73_000,
        modelCalls: 2,
        experiments: 1,
        inspections: 0,
        candidates: 1,
        keptStep: null,
        lateResultsIgnored: 0,
      }],
    });
    const partialPresentation = generalImageResultPresentationFromView(partialView, candidate, {
      isFirstEngineResult: true,
      isDownscaledDraft: true,
      zoom: 1.25,
    });
    expect(partialPresentation.line?.kind).toBe('partial');
    expect(partialPresentation.line?.text).toBe('Done: white background, shadow. Not done: remove the sticker.');
    expect(partialPresentation.line?.chips).toEqual([
      {
        id: 'r3',
        kind: 'try',
        label: 'Try: remove the sticker',
        words: 'remove the sticker',
      },
    ]);
    expect(partialPresentation.keptRowText).toBe('Kept · 2 of 3');
    expect(partialPresentation.keepTooltip).toBe(GENERAL_IMAGE_RESULT_LINE_COPY.keepTooltipDraftResolution);
    expect(partialPresentation.threadNote).toBe('Made by the image engine in 1:12.');

    const improvingView = makeView({ phase: 'experimenting', startedAt: 10_000 });
    const improvingLine = generalImageResultLineFromView(improvingView, candidate, { now: 52_000 });
    expect(improvingLine?.kind).toBe('improving');
    expect(improvingLine?.text).toBe('Still improving\u00A0·\u00A00:42');
    expect(improvingLine?.stop).toBe(true);

    const doubtView = makeView({
      layerProgram: {
        version: 1,
        intent: [],
        layers: [],
        pre: [],
        post: [],
      } as unknown as GeneralImageTaskView['layerProgram'],
      layerProgramVerdict: {
        state: 'look',
        doubts: [
          {
            findingId: 'f-1',
            layerId: 'l-1',
            primitive: 'seam',
            about: 'where',
            box: null,
            from: 'review',
            gating: true,
            note: 'Check the left edge of the box.',
            suggestedFix: {
              id: 'fix-1',
              layerId: 'l-1',
              label: 'Refine left edge',
              description: 'Refine left edge',
              action: 'touch-up-over',
              rung: 'r1',
              box: null,
              onDevice: true,
            },
          },
          {
            findingId: 'f-2',
            layerId: 'l-2',
            primitive: 'seam',
            about: 'what',
            box: null,
            from: 'review',
            gating: false,
            note: 'Faint seam on the right.',
          },
        ],
      },
    });
    const doubtInput = generalImageResultLineInputFromView(doubtView, candidate);
    expect(doubtInput.doubts).toHaveLength(2);
    const doubtLine = generalImageResultLine(doubtInput);
    expect(doubtLine?.kind).toBe('doubt');
    expect(doubtLine?.text).toBe('Check the left edge of the box · and 1 more');
    expect(doubtLine?.chips[0]?.label).toBe('Fix: the left edge of the box');
    expect(doubtLine?.chips[0]?.doubtCount).toBe(2);

    const pendingKeepView = makeView({ selectedKeepCheck: 'pending', candidates: [candidate] });
    expect(generalImageResultLineFromView(pendingKeepView, candidate)?.kind).toBe('blocked');
    expect(generalImageResultLineFromView(pendingKeepView, candidate)?.text).toBe(GENERAL_IMAGE_RESULT_LINE_COPY.checkingKeep);

    const gateNoteView = makeView({
      candidates: [makeCandidate({ deliveryGateNotes: ['edited area includes a person'] })],
    });
    expect(generalImageResultLineFromView(gateNoteView, gateNoteView.candidates[0]!)?.kind).toBe('advice');
    expect(generalImageResultLineFromView(gateNoteView, gateNoteView.candidates[0]!)?.text).toBe('The edited area includes a person.');

    expect(generalImageResultLineFromView(null, null)).toBeNull();
  });
});
