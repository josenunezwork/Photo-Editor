import { beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_EDIT_CRITIC_CODES_V1,
  type AgentEditCriticCodeV1,
  type AgentEditCriticFindingV1,
  type AgentEditCriticReportV1,
} from '@/lib/automation/agent/agentEditCritic';
import { GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP } from '@/lib/automation/agent/review/agentCriticCalibrationV1';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { HistogramData } from '@/model/Histogram';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';

import {
  EDITOR_GUARD_CORRECTIONS_V1,
  compileEditorGuardCorrectionV1,
  editorGuardCandidateCodeV1,
  editorGuardWhiteBalanceDirectionIsRealV1,
  evaluateEditorGuardCandidateV1,
  fingerprintEditorGuardNodeV1,
} from './editorGuardCorrectionV1';

const HISTOGRAM: HistogramData = {
  bins: 3,
  blue: new Uint32Array([1, 1, 2]),
  green: new Uint32Array([1, 2, 1]),
  luminance: new Uint32Array([1, 2, 1]),
  max: 2,
  red: new Uint32Array([2, 1, 1]),
  sampleCount: 4,
};

function resourceBridgeMock(): LayerResourceBridge {
  const noop = () => {};
  return new Proxy({} as LayerResourceBridge, {
    get: (_target, property) => {
      if (property === 'captureHistogram' || property === 'captureSelectionHistogram') return () => HISTOGRAM;
      if (property === 'getPerfStats' || property === 'runBenchmark' || property === 'captureCompositeSample') {
        return () => null;
      }
      return noop;
    },
  });
}

function report(
  findings: readonly AgentEditCriticFindingV1[],
  unverifiable: readonly AgentEditCriticCodeV1[] = [],
): AgentEditCriticReportV1 {
  return Object.freeze({
    findings: Object.freeze([...findings]),
    unverifiable: Object.freeze([...unverifiable]),
    version: 'agent-edit-critic-v1' as const,
  });
}

function finding(code: AgentEditCriticCodeV1, magnitudeBp: number): AgentEditCriticFindingV1 {
  return Object.freeze({ code, magnitudeBp, severity: 'caution' as const });
}

function inspectionWithWhiteBalance(redGreen: number, blueGreen: number): AgentImageInspectionV1 {
  return Object.freeze({
    digest: `wb-${redGreen}-${blueGreen}`,
    metrics: Object.freeze({ 'white-balance': Object.freeze({ blueGreen, redGreen }) }),
    sampleCount: 1024,
    scope: 'document' as const,
    version: 'agent-image-inspection-v1' as const,
  });
}

describe('editor Guard correction candidates', () => {
  it('admits exactly two critic codes and no third id', () => {
    expect(Object.keys(EDITOR_GUARD_CORRECTIONS_V1).sort()).toEqual([
      'white-balance-drifted', 'zone-contrast-collapsed',
    ]);
    const ids = Object.values(EDITOR_GUARD_CORRECTIONS_V1).map((entry) => entry.id).sort();
    expect(ids).toEqual(['auto-contrast-for-zone-collapse', 'auto-white-balance-for-drift']);
  });

  it('offers no candidate for any other code, including both clipping codes', () => {
    for (const code of AGENT_EDIT_CRITIC_CODES_V1) {
      const admitted = code === 'white-balance-drifted' || code === 'zone-contrast-collapsed';
      expect(editorGuardCandidateCodeV1(code), code).toBe(admitted ? code : null);
    }
    expect(editorGuardCandidateCodeV1('highlight-clipping-introduced')).toBeNull();
    expect(editorGuardCandidateCodeV1('shadow-clipping-introduced')).toBeNull();
  });

  it('reads the visible verb object from the shipped command label, never a retyped string', () => {
    expect(EDITOR_GUARD_CORRECTIONS_V1['white-balance-drifted'].commandLabel).toBe('Auto White Balance');
    expect(EDITOR_GUARD_CORRECTIONS_V1['zone-contrast-collapsed'].commandLabel).toBe('Auto Contrast');
  });

  describe('byte-identity with the shipped editor command', () => {
    beforeEach(() => {
      useEditorStore.setState({
        automationIsolationQuarantine: null,
        documentByteAdmissionWarning: null,
        historyMemoryWarning: null,
        resourceBridge: null,
      });
      useEditorStore.getState().setDocument(null);
    });

    it.each([
      ['white-balance-drifted' as const, 'applyAutoWhiteBalance' as const, 'Auto White Balance'],
      ['zone-contrast-collapsed' as const, 'applyAutoContrast' as const, 'Auto Contrast'],
    ])('%s stages the node %s would append', (code, action, label) => {
      useEditorStore.getState().newDocument(64, 64, 'transparent');
      useEditorStore.getState().setResourceBridge(resourceBridgeMock());

      useEditorStore.getState()[action]();

      const activeLayerId = useEditorStore.getState().document?.activeLayerId;
      const shipped = useEditorStore.getState().document?.layers
        .find((layer) => layer.id === activeLayerId)?.effects[0];
      const undoStack = useEditorStore.getState().history.undoStack;
      expect(undoStack[undoStack.length - 1]?.label).toBe(label);
      expect(shipped).toBeDefined();

      const staged = compileEditorGuardCorrectionV1(code, HISTOGRAM);
      expect(staged.source.commandLabel).toBe(label);
      expect(staged.node.type).toBe(shipped?.type);
      // Parameters, opacity and enabled must match byte for byte; only the
      // generated node id may differ (per-staging identity, never a value).
      expect(JSON.parse(JSON.stringify(staged.node.params)) as unknown)
        .toEqual(JSON.parse(JSON.stringify(shipped?.params)) as unknown);
      expect(staged.node.enabled).toBe(shipped?.enabled);
      expect(staged.node.opacity).toBe(shipped?.opacity);
      expect(fingerprintEditorGuardNodeV1(staged.node))
        .toBe(fingerprintEditorGuardNodeV1({ ...staged.node, id: 'a-different-id' }));
    });
  });

  describe('white-balance direction', () => {
    const floor = GUARD_WHITE_BALANCE_DIRECTIONAL_FLOOR_BP;

    it('admits a real two-axis cast with a dominant direction', () => {
      expect(editorGuardWhiteBalanceDirectionIsRealV1(
        inspectionWithWhiteBalance(1_000, 1_000),
        inspectionWithWhiteBalance(1_000 + floor, 1_000 - floor - 10),
        floor,
      )).toBe(true);
    });

    it('refuses a tied vector: there is no dominant direction to neutralise', () => {
      expect(editorGuardWhiteBalanceDirectionIsRealV1(
        inspectionWithWhiteBalance(1_000, 1_000),
        inspectionWithWhiteBalance(1_000 + floor, 1_000 + floor),
        floor,
      )).toBe(false);
    });

    it('refuses an orthogonal / tint-only vector', () => {
      expect(editorGuardWhiteBalanceDirectionIsRealV1(
        inspectionWithWhiteBalance(1_000, 1_000),
        inspectionWithWhiteBalance(1_000 + floor + 50, 1_000),
        floor,
      )).toBe(false);
    });

    it('pins the floor at floor - 1 / floor / floor + 1 on the weaker axis', () => {
      const at = (movement: number) => editorGuardWhiteBalanceDirectionIsRealV1(
        inspectionWithWhiteBalance(1_000, 1_000),
        inspectionWithWhiteBalance(1_000 + floor + 100, 1_000 + movement),
        floor,
      );
      expect(at(floor - 1)).toBe(false);
      expect(at(floor)).toBe(true);
      expect(at(floor + 1)).toBe(true);
    });

    it('refuses when either inspection is missing or malformed', () => {
      expect(editorGuardWhiteBalanceDirectionIsRealV1(null, inspectionWithWhiteBalance(0, 0), floor)).toBe(false);
      expect(editorGuardWhiteBalanceDirectionIsRealV1(inspectionWithWhiteBalance(0, 0), null, floor)).toBe(false);
      const malformed = Object.freeze({
        digest: 'x',
        metrics: Object.freeze({ 'white-balance': Object.freeze({ blueGreen: 'nope', redGreen: 1_000 }) }),
        sampleCount: 1,
        scope: 'document' as const,
        version: 'agent-image-inspection-v1' as const,
      }) as unknown as AgentImageInspectionV1;
      expect(editorGuardWhiteBalanceDirectionIsRealV1(malformed, inspectionWithWhiteBalance(0, 0), floor)).toBe(false);
    });
  });

  describe('the verification gate before an offer', () => {
    const committed = report([finding('white-balance-drifted', 400)]);

    it('admits a candidate that clears the implicated finding', () => {
      const verdict = evaluateEditorGuardCandidateV1({
        committedReport: committed,
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([]),
      });
      expect(verdict).toEqual({ improvementBp: 400, ok: true });
    });

    it('pins the improvement floor at floor - 1 / floor / floor + 1', () => {
      const at = (improvement: number) => evaluateEditorGuardCandidateV1({
        committedReport: committed,
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([finding('white-balance-drifted', 400 - improvement)]),
      });
      expect(at(99)).toMatchObject({ ok: false, refusal: 'no-improvement' });
      expect(at(100)).toMatchObject({ ok: true });
      expect(at(101)).toMatchObject({ ok: true });
    });

    it('refuses a candidate that merely moves the number', () => {
      expect(evaluateEditorGuardCandidateV1({
        committedReport: committed,
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([finding('white-balance-drifted', 401)]),
      })).toMatchObject({ ok: false, refusal: 'no-improvement' });
    });

    it('refuses a candidate that introduces clipping the committed state did not have', () => {
      expect(evaluateEditorGuardCandidateV1({
        committedReport: committed,
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([finding('highlight-clipping-introduced', 150)]),
      })).toMatchObject({ ok: false, refusal: 'introduces-clipping' });
    });

    it('does not treat pre-existing clipping as newly introduced', () => {
      expect(evaluateEditorGuardCandidateV1({
        committedReport: report([
          finding('highlight-clipping-introduced', 150),
          finding('zone-contrast-collapsed', 2_000),
        ]),
        criticCode: 'zone-contrast-collapsed',
        improvementFloorBp: 100,
        stagedReport: report([finding('highlight-clipping-introduced', 150)]),
      })).toMatchObject({ ok: true });
    });

    it('refuses when the implicated finding is absent from the committed report', () => {
      expect(evaluateEditorGuardCandidateV1({
        committedReport: report([]),
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([]),
      })).toMatchObject({ ok: false, refusal: 'stale' });
    });

    it('refuses when the staged pass could not measure the implicated code', () => {
      expect(evaluateEditorGuardCandidateV1({
        committedReport: committed,
        criticCode: 'white-balance-drifted',
        improvementFloorBp: 100,
        stagedReport: report([], ['white-balance-drifted']),
      })).toMatchObject({ ok: false, refusal: 'stale' });
    });
  });
});
