// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as evaluator from '@/lib/automation/agent/agentEditCritic';
import type { AgentCriticCalibrationStateV1 } from '@/lib/automation/agent/review/agentCriticCalibrationV1';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import { createBlankDocument, type Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import type { HistoryThumbnailCaptureTarget } from '@/state/editorStore';
import type { Command } from '@/state/history';

import { EDITOR_GUARD_COPY_V1, editorGuardStatusLineV1 } from './EditorGuardLine.copy';
import { EDITOR_GUARD_SUPPRESSION_STORAGE_KEY } from './editorGuardSuppressionStore';
import {
  selectEditorGuardLineCodeV1,
  useEditorGuardController,
  type EditorGuardEvaluatorModuleV1,
  type EditorGuardObservationV1,
  type EditorGuardPortsV1,
} from './useEditorGuardController';

const APPROVED: AgentCriticCalibrationStateV1 = Object.freeze({
  clipping: 'approved',
  corpusVersion: 'test-corpus-2026-09-04',
  nonClipping: 'approved',
});

const HISTOGRAM: HistogramData = {
  bins: 3,
  blue: new Uint32Array([1, 1, 2]),
  green: new Uint32Array([1, 2, 1]),
  luminance: new Uint32Array([1, 2, 1]),
  max: 2,
  red: new Uint32Array([2, 1, 1]),
  sampleCount: 4,
};

/**
 * The evaluator module, imported statically HERE only. A test may name it; the
 * production controller reaches it exclusively through its literal
 * `import('@/lib/automation/agent/agentEditCritic')`, which the isolation scan
 * in `agentEditCritic.test.ts` holds.
 */
const MODULE = evaluator as unknown as EditorGuardEvaluatorModuleV1;

function inspection(clipping: { highlights: number; shadows: number }, whiteBalance = { blueGreen: 0, redGreen: 0 }): AgentImageInspectionV1 {
  return Object.freeze({
    digest: `${clipping.highlights}-${clipping.shadows}-${whiteBalance.redGreen}-${whiteBalance.blueGreen}`,
    metrics: Object.freeze({
      clipping: Object.freeze({ ...clipping }),
      'white-balance': Object.freeze({ ...whiteBalance }),
    }),
    sampleCount: 1024,
    scope: 'document' as const,
    version: 'agent-image-inspection-v1' as const,
  });
}

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => map.delete(key),
    setItem: (key: string, value: string) => { map.set(key, value); },
  } as Storage;
}

function command(label: string): Command {
  return { do: () => undefined, label, undo: () => undefined } as unknown as Command;
}

interface Harness {
  readonly document: Document;
  readonly observation: EditorGuardObservationV1;
  readonly ports: EditorGuardPortsV1;
  readonly announce: ReturnType<typeof vi.fn>;
  readonly showStagedDocument: ReturnType<typeof vi.fn>;
  readonly inspectCommitted: ReturnType<typeof vi.fn>;
  readonly inspectStaged: ReturnType<typeof vi.fn>;
}

function harness(options: {
  readonly committed: readonly AgentImageInspectionV1[];
  readonly stagedInspection?: AgentImageInspectionV1 | null;
  readonly target?: HistoryThumbnailCaptureTarget | null;
  readonly calibration?: AgentCriticCalibrationStateV1;
  readonly offersEnabled?: boolean;
  readonly pointerActive?: boolean;
  readonly storage?: Storage | null;
  readonly loadEvaluator?: () => Promise<EditorGuardEvaluatorModuleV1>;
}): Harness {
  const document = createBlankDocument(32, 32, 'Guard fixture');
  const queue = [...options.committed];
  const inspectCommitted = vi.fn(async () => queue.shift() ?? options.committed[options.committed.length - 1] ?? null);
  const inspectStaged = vi.fn(async () => options.stagedInspection ?? null);
  const showStagedDocument = vi.fn(() => true);
  const announce = vi.fn();
  return {
    announce,
    document,
    inspectCommitted,
    inspectStaged,
    observation: {
      activeLayerId: document.activeLayerId,
      document,
      documentSessionId: 'doc#1',
      eligible: true,
      liveCommands: options.target ? [options.target.command] : [],
      pointerActive: options.pointerActive ?? false,
      target: options.target ?? null,
    },
    ports: {
      announce,
      captureHistogram: () => HISTOGRAM,
      inspectCommitted,
      inspectStaged,
      loadEvaluator: options.loadEvaluator ?? (() => Promise.resolve(MODULE)),
      now: () => 1_800_000_000_000,
      showStagedDocument,
      storage: options.storage === undefined ? memoryStorage() : options.storage,
      ...(options.calibration ? { calibration: options.calibration } : {}),
      ...(options.offersEnabled === undefined ? {} : { offersEnabled: options.offersEnabled }),
    },
    showStagedDocument,
  };
}

function targetFor(document: Document, cmd: Command, generation: number, entryIndex = 0): HistoryThumbnailCaptureTarget {
  return Object.freeze({
    command: cmd,
    document,
    entryIndex,
    generation,
    key: `${document.id}:${entryIndex}`,
    revision: document.revision,
  });
}

describe('selectEditorGuardLineCodeV1', () => {
  const findings = (codes: readonly evaluator.AgentEditCriticCodeV1[]) => Object.freeze({
    findings: Object.freeze(codes.map((code) => ({ code, magnitudeBp: 500, severity: 'caution' as const }))),
    unverifiable: Object.freeze([]),
    version: 'agent-edit-critic-v1' as const,
  });

  it('puts clipping before every other code', () => {
    expect(selectEditorGuardLineCodeV1({
      calibration: APPROVED,
      isSuppressed: () => false,
      report: findings(['zone-contrast-collapsed', 'shadow-clipping-introduced']),
    })).toBe('shadow-clipping-introduced');
  });

  it('withholds a non-clipping line while that half of the bench is bench-only', () => {
    expect(selectEditorGuardLineCodeV1({
      calibration: { clipping: 'approved', corpusVersion: null, nonClipping: 'bench-only' },
      isSuppressed: () => false,
      report: findings(['white-balance-drifted']),
    })).toBeNull();
    expect(selectEditorGuardLineCodeV1({
      calibration: APPROVED,
      isSuppressed: () => false,
      report: findings(['white-balance-drifted']),
    })).toBe('white-balance-drifted');
  });

  it('never speaks for a code that is not one of the four line codes', () => {
    expect(selectEditorGuardLineCodeV1({
      calibration: APPROVED,
      isSuppressed: () => false,
      report: findings(['perceptual-change-large', 'chroma-gamut-clipped', 'tone-banding-suspected']),
    })).toBeNull();
  });

  it('a suppressed code produces no line, and the next eligible code does not inherit its turn', () => {
    expect(selectEditorGuardLineCodeV1({
      calibration: APPROVED,
      isSuppressed: (code) => code === 'highlight-clipping-introduced',
      report: findings(['highlight-clipping-introduced']),
    })).toBeNull();
  });
});

describe('useEditorGuardController', () => {
  afterEach(() => { cleanup(); });

  it('renders nothing while the keyless eligibility fact is absent', async () => {
    const fixture = harness({ committed: [inspection({ highlights: 0, shadows: 0 })] });
    const { result } = renderHook(() => useEditorGuardController(
      { ...fixture.observation, eligible: false }, fixture.ports,
    ));

    await act(async () => { await Promise.resolve(); });
    expect(result.current.visible).toBe(false);
    expect(fixture.inspectCommitted).not.toHaveBeenCalled();
  });

  it('speaks one measured clipping line for one committed command', async () => {
    const cmd = command('Brush');
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 }), inspection({ highlights: 400, shadows: 0 })],
      target: targetFor(document, cmd, 1),
    });
    const observation = { ...fixture.observation, document, activeLayerId: document.activeLayerId };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...observation, target: null } as EditorGuardObservationV1 },
    );

    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(observation);

    await waitFor(() => expect(result.current.visible).toBe(true));
    expect(result.current.statusText).toBe(
      `Guard · ${evaluator.describeAgentEditCriticFindingV1({
        code: 'highlight-clipping-introduced', magnitudeBp: 400, severity: 'caution',
      })}`,
    );
    // The shipped constants ship offers disabled: v1 Guard is diagnosis only.
    expect(result.current.offer).toBeNull();
    expect(result.current.suppressibleCode).toBe('highlight-clipping-introduced');
  });

  it('does no readback while a pointer gesture owns the canvas', async () => {
    const cmd = command('Brush');
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 })],
      pointerActive: true,
      target: targetFor(document, cmd, 1),
    });
    const { result } = renderHook(() => useEditorGuardController(
      { ...fixture.observation, document, pointerActive: true }, fixture.ports,
    ));

    await act(async () => { await Promise.resolve(); });
    expect(fixture.inspectCommitted).not.toHaveBeenCalled();
    expect(result.current.visible).toBe(false);
  });

  it('drops a superseded target rather than queueing an old line', async () => {
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const first = command('Brush');
    const second = command('Levels');
    const fixture = harness({
      committed: [
        inspection({ highlights: 0, shadows: 0 }),
        inspection({ highlights: 400, shadows: 0 }),
        inspection({ highlights: 0, shadows: 900 }),
      ],
      target: targetFor(document, first, 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());

    // Two targets arrive back to back; only the newest may speak.
    rerender({ ...base, target: targetFor(document, first, 1) });
    rerender({ ...base, liveCommands: [first, second], target: targetFor(document, second, 2, 1) });

    await waitFor(() => expect(result.current.visible).toBe(true));
    expect(result.current.suppressibleCode).toBe('shadow-clipping-introduced');
  });

  it('a cold offline evaluator produces no line and never blocks editing', async () => {
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 })],
      loadEvaluator: () => Promise.reject(new Error('offline')),
      target: targetFor(document, command('Brush'), 1),
    });
    const { result } = renderHook(() => useEditorGuardController(
      { ...fixture.observation, document }, fixture.ports,
    ));

    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current.visible).toBe(false);
    expect(fixture.inspectCommitted).not.toHaveBeenCalled();
  });

  it('unreadable suppression storage fails toward no line and no offer', async () => {
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 }), inspection({ highlights: 400, shadows: 0 })],
      storage: null,
      target: targetFor(document, command('Brush'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    rerender(base);

    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current.visible).toBe(false);
  });

  it('a suppressed condition produces neither a line nor an offer', async () => {
    const storage = memoryStorage();
    storage.setItem(EDITOR_GUARD_SUPPRESSION_STORAGE_KEY, JSON.stringify({
      rows: [{ code: 'highlight-clipping-introduced', suppressedUntil: 1_900_000_000_000 }],
      version: 1,
    }));
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 }), inspection({ highlights: 400, shadows: 0 })],
      storage,
      target: targetFor(document, command('Brush'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(base);

    /*
     * CR8c-wire (2026-09-04): the sentence moved, the behaviour did not.
     *
     * Suppression still produces neither a line about the condition nor an
     * offer (§3.6), which is what the two assertions below hold. What changed
     * is the sentence in its place: the edit WAS measured — a highlight-
     * clipping finding is in this report and is rendered in the detail — so
     * claiming it was not measured was false. `measuredNotSpoken` is the case
     * for a report whose findings this build does not speak as a line, which
     * is exactly what a suppressed condition produces.
     */
    await waitFor(() => expect(result.current.statusText).toBe(EDITOR_GUARD_COPY_V1.measuredNotSpoken));
    expect(result.current.suppressibleCode).toBeNull();
    expect(result.current.offer).toBeNull();
    expect(fixture.announce).toHaveBeenCalledWith(EDITOR_GUARD_COPY_V1.measuredNotSpokenAnnouncement);
  });

  describe('with the calibration constant forced approved and offers forced on (test-only)', () => {
    function driftHarness(stagedInspection: AgentImageInspectionV1 | null) {
      const fixture = harness({
        calibration: APPROVED,
        committed: [
          inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_000, redGreen: 1_000 }),
          inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_600, redGreen: 1_300 }),
        ],
        offersEnabled: true,
        stagedInspection,
      });
      const document = fixture.document;
      return {
        document,
        fixture: { ...fixture, observation: { ...fixture.observation, target: targetFor(document, command('Brush'), 1) } },
      };
    }

    it('offers the shipped Auto White Balance candidate only after a staged re-inspection improves it', async () => {
      const { document, fixture } = driftHarness(
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_000, redGreen: 1_000 }),
      );
      const base = { ...fixture.observation, document };
      const { rerender, result } = renderHook(
        (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
        { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
      );
      await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
      rerender(base);

      await waitFor(() => expect(result.current.offer).not.toBeNull());
      expect(result.current.offer?.commandLabel).toBe('Auto White Balance');
      expect(result.current.offer?.staged).toBe(false);
      // The verification pass showed the candidate and then returned the
      // committed canvas; nothing stays on screen until the operator asks.
      expect(fixture.inspectStaged).toHaveBeenCalled();
      expect(fixture.showStagedDocument).toHaveBeenLastCalledWith(null);
    });

    it('refuses to offer a candidate that does not reduce the implicated measurement', async () => {
      const { document, fixture } = driftHarness(
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_600, redGreen: 1_300 }),
      );
      const base = { ...fixture.observation, document };
      const { rerender, result } = renderHook(
        (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
        { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
      );
      await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
      rerender(base);

      await waitFor(() => expect(result.current.refusalText).toBe(EDITOR_GUARD_COPY_V1.noImprovement));
      expect(result.current.offer).toBeNull();
    });

    it('refuses to offer when the staged frame cannot be inspected', async () => {
      const { document, fixture } = driftHarness(null);
      const base = { ...fixture.observation, document };
      const { rerender, result } = renderHook(
        (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
        { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
      );
      await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
      rerender(base);

      await waitFor(() => expect(result.current.refusalText).toBe(EDITOR_GUARD_COPY_V1.stale));
      expect(result.current.offer).toBeNull();
    });

    it('stages on hover/focus and returns the committed canvas on Back to Review', async () => {
      const { document, fixture } = driftHarness(
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_000, redGreen: 1_000 }),
      );
      const base = { ...fixture.observation, document };
      const { rerender, result } = renderHook(
        (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
        { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
      );
      await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
      rerender(base);
      await waitFor(() => expect(result.current.offer).not.toBeNull());

      act(() => { result.current.onStage(); });
      await waitFor(() => expect(result.current.offer?.staged).toBe(true));
      expect(fixture.announce).toHaveBeenCalledWith(expect.stringContaining('Guard preview: Auto White Balance.'));

      act(() => { result.current.onReturn(); });
      await waitFor(() => expect(result.current.offer?.staged).toBe(false));
      expect(fixture.showStagedDocument).toHaveBeenLastCalledWith(null);
    });

    it('suppressing the condition clears the line, the offer and the staged preview', async () => {
      const { document, fixture } = driftHarness(
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_000, redGreen: 1_000 }),
      );
      const base = { ...fixture.observation, document };
      const { rerender, result } = renderHook(
        (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
        { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
      );
      await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
      rerender(base);
      await waitFor(() => expect(result.current.offer).not.toBeNull());

      act(() => { result.current.onSuppress('white-balance-drifted'); });
      await waitFor(() => expect(result.current.visible).toBe(false));
      expect(fixture.announce).toHaveBeenCalledWith('White-balance drift Guard notices are hidden for seven days.');
    });
  });
});

/*
 * CR8c-wire (2026-09-04) — two product fixes the browser proof forced out.
 *
 * Both were found by driving the shipped Guard in Chromium rather than by
 * reading it: the first made it unreachable in every development session, and
 * the second made it tell a person their edit had not been checked when six of
 * eight checks had just cleared it.
 */
describe('the editor Guard after CR8c-wire', () => {
  afterEach(() => { cleanup(); });

  it('re-seeds when its effects are remounted while the evaluator import is in flight', async () => {
    /*
     * The one-shot latch, held.
     *
     * `seededRef` is set BEFORE the evaluator is awaited, so a cleanup that
     * only cancels leaves a session marked seeded that never seeded: the cache
     * keeps a null baseline and every committed command is dropped. React's
     * StrictMode mount → unmount → mount is the shape that hits it on the very
     * first mount (the app mounts under `StrictMode`, `src/main.tsx:53`), and
     * in a production build the same interleaving happens whenever one of the
     * effect's dependencies moves while the import is in flight. The wrapper
     * below is the real double-invoke, not a simulation of one.
     */
    let release: (module: EditorGuardEvaluatorModuleV1) => void = () => undefined;
    const pending = new Promise<EditorGuardEvaluatorModuleV1>((resolve) => { release = resolve; });
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 }), inspection({ highlights: 400, shadows: 0 })],
      loadEvaluator: () => pending,
      target: targetFor(document, command('Brush'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1, wrapper: StrictMode },
    );

    // The import resolves only AFTER the remount, which is the whole point: the
    // first mount's attempt is already cancelled by then.
    await act(async () => { release(MODULE); await Promise.resolve(); });
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(base);

    await waitFor(() => expect(result.current.visible).toBe(true));
    expect(result.current.statusText).toBe(
      editorGuardStatusLineV1(evaluator.describeAgentEditCriticFindingV1({
        code: 'highlight-clipping-introduced', magnitudeBp: 400, severity: 'caution',
      })),
    );
  });

  it('says a clean report was measured, and keeps every reading it states distinct', async () => {
    /*
     * Nothing moved past a trigger. That is a MEASUREMENT and it used to render
     * as "This edit was not measured." — the fail-closed rule inverted, telling
     * a person nothing had been checked at the exact moment everything had.
     */
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [inspection({ highlights: 0, shadows: 0 }), inspection({ highlights: 0, shadows: 0 })],
      target: targetFor(document, command('Exposure'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(base);

    await waitFor(() => expect(result.current.statusText).toBe(EDITOR_GUARD_COPY_V1.clean));
    expect(fixture.announce).toHaveBeenCalledWith(EDITOR_GUARD_COPY_V1.cleanAnnouncement);
    expect(result.current.offer).toBeNull();
    // The two perceptual critics describe the same absent ΔE receipt, so the
    // raw list carried one sentence twice — noise, and a duplicate React key.
    expect(new Set(result.current.detail).size).toBe(result.current.detail.length);
    expect(result.current.detail.length).toBeGreaterThan(0);
  });

  it('keeps “not measured” for the report in which nothing could be measured', async () => {
    const bare = Object.freeze({
      digest: 'bare',
      metrics: Object.freeze({}),
      sampleCount: 1024,
      scope: 'document' as const,
      version: 'agent-image-inspection-v1' as const,
    }) as unknown as AgentImageInspectionV1;
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [bare, bare],
      target: targetFor(document, command('Brush'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(base);

    await waitFor(() => expect(result.current.statusText).toBe(EDITOR_GUARD_COPY_V1.missingEvidence));
    expect(fixture.announce).toHaveBeenCalledWith(EDITOR_GUARD_COPY_V1.missingEvidenceAnnouncement);
  });

  it('points at the readings when a finding exists that this build does not speak', async () => {
    /*
     * A white-balance drift under the shipped calibration: the bench measured
     * it, the detail renders it, and §3.1 rule 3 withholds it from the line.
     * "Clean" would be false and "not measured" would be false; the sentence
     * has to send the reader to the reading.
     */
    const document = createBlankDocument(32, 32, 'Guard fixture');
    const fixture = harness({
      committed: [
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 0, redGreen: 0 }),
        inspection({ highlights: 0, shadows: 0 }, { blueGreen: 1_000, redGreen: 1_000 }),
      ],
      target: targetFor(document, command('Color Temperature'), 1),
    });
    const base = { ...fixture.observation, document };
    const { rerender, result } = renderHook(
      (props: EditorGuardObservationV1) => useEditorGuardController(props, fixture.ports),
      { initialProps: { ...base, target: null } as EditorGuardObservationV1 },
    );
    await waitFor(() => expect(fixture.inspectCommitted).toHaveBeenCalled());
    rerender(base);

    await waitFor(() => expect(result.current.statusText).toBe(EDITOR_GUARD_COPY_V1.measuredNotSpoken));
    expect(fixture.announce).toHaveBeenCalledWith(EDITOR_GUARD_COPY_V1.measuredNotSpokenAnnouncement);
    expect(result.current.detail.some((line) => /white-balance/iu.test(line))).toBe(true);
  });
});
