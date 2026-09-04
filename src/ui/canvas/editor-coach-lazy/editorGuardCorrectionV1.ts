/*
 * CR8 §3.5 — the two deterministic correction candidates, each verified before
 * it is offered.
 *
 * WHAT THIS MODULE MAY SUGGEST, AND WHY IT IS SO SHORT A LIST. The whole
 * vocabulary is the shipped auto-enhance math: `autoWhiteBalanceGains` for a
 * measured white-balance drift and `autoContrastMap` for a measured
 * zone-contrast collapse. No shipped plan preset is resolved (ADR 0034 §4
 * confines a preset-born value to the approved-plan channel), no value is
 * synthesised, and no provider or model chooses anything. The node this module
 * builds is byte-identical to the node the hand-invoked
 * Image ▸ Auto ▸ … command would build from the same histogram; a sibling test
 * asserts that rather than assuming it.
 *
 * WHY BOTH CLIPPING CODES GET NOTHING. `autoLevelsMap` and `autoContrastMap`
 * stretch endpoints, and a stretch generally *adds* clipping rather than
 * removing it. No shipped map inverts introduced clipping, so the honest answer
 * for those two codes is a diagnosis line and no control at all. A plausible
 * looking action there would be the most persuasive wrong offer in the product
 * (§12 risk 3).
 *
 * WHY THIS ROOT DOES NOT REACH cr6's `agentLookExecution.ts`. That module does
 * the same arithmetic and is pinned to `agent-look` — the Agent on-demand
 * family. Importing it here would make an editor-side Guard fetch charge the
 * Agent fence and pull an Agent-family chunk into an editor gesture, which
 * bundle-audit §5.3 (route by fetcher) forbids in both directions. The two
 * copies are three lines of parameter assignment each, both derived from the
 * one shipped `src/lib/autoEnhance.ts`, and both pinned to the store's own
 * command by test.
 *
 * PURE. No store reads, no storage, no evaluator import. The controller hands
 * in the histogram and the two reports; this module decides only whether a
 * suggestion may be shown.
 */
import { autoContrastMap, autoWhiteBalanceGains } from '@/lib/autoEnhance';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AgentEditCriticCodeV1, AgentEditCriticReportV1 } from '@/lib/automation/agent/agentEditCritic';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { HistogramData } from '@/model/Histogram';

import type {
  EditorGuardCorrectionIdV1,
  EditorGuardCorrectionV1,
  EditorGuardOfferRefusalV1,
} from './editorGuardTypes';

export type EditorGuardCandidateCodeV1 = 'white-balance-drifted' | 'zone-contrast-collapsed';

/**
 * The closed mapping. Two entries, and the `commandLabel` is the exact History
 * label the shipped store command uses — it is the single source of the visible
 * control's verb object, so no Guard file ever retypes "Auto White Balance".
 */
export const EDITOR_GUARD_CORRECTIONS_V1: Readonly<Record<
  EditorGuardCandidateCodeV1,
  EditorGuardCorrectionV1['source'] & { readonly id: EditorGuardCorrectionIdV1 }
>> = Object.freeze({
  'white-balance-drifted': Object.freeze({
    commandLabel: 'Auto White Balance' as const,
    id: 'auto-white-balance-for-drift' as const,
    kind: 'shipped-auto-enhance-map' as const,
    map: 'autoWhiteBalanceGains' as const,
  }),
  'zone-contrast-collapsed': Object.freeze({
    commandLabel: 'Auto Contrast' as const,
    id: 'auto-contrast-for-zone-collapse' as const,
    kind: 'shipped-auto-enhance-map' as const,
    map: 'autoContrastMap' as const,
  }),
});

export function editorGuardCandidateCodeV1(code: AgentEditCriticCodeV1): EditorGuardCandidateCodeV1 | null {
  return code === 'white-balance-drifted' || code === 'zone-contrast-collapsed' ? code : null;
}

/**
 * A canonical parameter string, used only to prove that the node committed is
 * the node that was staged and shown.
 *
 * Deliberately not a cryptographic digest: this is an in-process equality check
 * between two objects this module built moments apart, and a digest would add
 * an async hop and an import from the automation core into an editor root for
 * no additional property. The node's generated id is excluded — it is
 * per-staging identity, not a value the operator saw.
 */
export function fingerprintEditorGuardNodeV1(node: AdjustmentNode): string {
  const params = node.params as Record<string, unknown>;
  const canonical = Object.keys(params)
    .sort()
    .map((key) => [key, params[key]] as const);
  return JSON.stringify({ params: canonical, type: node.type });
}

/**
 * Builds the node exactly as `editorStore.ts`'s `buildAutoNode` builds it for
 * the same command, from the same histogram the shipped path would capture.
 */
export function compileEditorGuardCorrectionV1(
  code: EditorGuardCandidateCodeV1,
  histogram: HistogramData,
): EditorGuardCorrectionV1 {
  const source = EDITOR_GUARD_CORRECTIONS_V1[code];
  let node: AdjustmentNode;
  if (code === 'white-balance-drifted') {
    node = createAdjustmentNode('channel-mixer');
    const gains = autoWhiteBalanceGains(histogram);
    node.params = { ...node.params, bb: gains.bb, gg: gains.gg, rr: gains.rr };
  } else {
    node = createAdjustmentNode('levels');
    node.params = { ...node.params, levels: autoContrastMap(histogram) };
  }
  return Object.freeze({
    criticCode: code,
    id: source.id,
    node,
    nodeFingerprint: fingerprintEditorGuardNodeV1(node),
    source: Object.freeze({
      commandLabel: source.commandLabel,
      kind: source.kind,
      map: source.map,
    }),
  });
}

function whiteBalanceAxisBp(inspection: AgentImageInspectionV1 | null, axis: 'redGreen' | 'blueGreen'): number | null {
  if (!inspection) return null;
  const metrics = inspection.metrics as Record<string, unknown> | undefined;
  const group = metrics && Object.prototype.hasOwnProperty.call(metrics, 'white-balance')
    ? (metrics['white-balance'] as Record<string, unknown> | undefined)
    : undefined;
  const value = group && Object.prototype.hasOwnProperty.call(group, axis) ? group[axis] : undefined;
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000
    ? value
    : null;
}

/**
 * Whether the measured drift is a real two-axis chromatic cast with a dominant
 * direction — the only shape the grey-world neutraliser is an answer to.
 *
 * The evaluator's own `white-balance-drifted` report keeps only the MAXIMUM
 * axis movement and discards the sign and the axis, so the report alone cannot
 * tell a genuine cast from a single-axis artefact. The before/after inspection
 * pair still carries both axes, so this predicate reads them directly and
 * refuses three shapes the spec names:
 *
 *   • sub-floor — either axis below the evaluator's own drift trigger is not a
 *     drift the bench would call a finding, so a candidate would be claiming a
 *     direction nothing measured;
 *   • orthogonal / tint-only — one axis moved and the other did not, which is a
 *     movement along a single ratio rather than a cast with a direction;
 *   • tied — both axes moved by exactly the same amount, so there is no
 *     dominant direction to neutralise.
 *
 * This is the conservative reading on purpose: refusing a correctable cast
 * costs a suggestion, offering an uncorrectable one costs trust.
 */
export function editorGuardWhiteBalanceDirectionIsRealV1(
  before: AgentImageInspectionV1 | null,
  after: AgentImageInspectionV1 | null,
  directionalFloorBp: number,
): boolean {
  const beforeRed = whiteBalanceAxisBp(before, 'redGreen');
  const beforeBlue = whiteBalanceAxisBp(before, 'blueGreen');
  const afterRed = whiteBalanceAxisBp(after, 'redGreen');
  const afterBlue = whiteBalanceAxisBp(after, 'blueGreen');
  if (beforeRed === null || beforeBlue === null || afterRed === null || afterBlue === null) return false;
  const redMovement = Math.abs(afterRed - beforeRed);
  const blueMovement = Math.abs(afterBlue - beforeBlue);
  if (redMovement < directionalFloorBp || blueMovement < directionalFloorBp) return false;
  return redMovement !== blueMovement;
}

function magnitudeFor(report: AgentEditCriticReportV1, code: AgentEditCriticCodeV1): number | null {
  const finding = report.findings.find((entry) => entry.code === code);
  return finding ? finding.magnitudeBp : null;
}

function clippingCodes(report: AgentEditCriticReportV1): ReadonlySet<AgentEditCriticCodeV1> {
  return new Set(report.findings
    .map((finding) => finding.code)
    .filter((code) => code === 'highlight-clipping-introduced' || code === 'shadow-clipping-introduced'));
}

export type EditorGuardCandidateVerdictV1 =
  | Readonly<{ ok: true; improvementBp: number }>
  | Readonly<{ ok: false; refusal: EditorGuardOfferRefusalV1 }>;

/**
 * The gate between "a candidate exists" and "a candidate may be offered".
 *
 * Both reports come from the same dynamically imported evaluator over the same
 * predecessor: `committedReport` is predecessor → committed, `stagedReport` is
 * predecessor → the staged preview. The offer survives only if the implicated
 * measurement strictly fell by at least the improvement floor AND the staged
 * state introduced no clipping finding the committed state did not already
 * have. A candidate that merely moves a number, or that trades zone spread for
 * new clipping, is refused — the mapping never claims these maps are inverses.
 */
export function evaluateEditorGuardCandidateV1(input: {
  readonly criticCode: EditorGuardCandidateCodeV1;
  readonly committedReport: AgentEditCriticReportV1;
  readonly stagedReport: AgentEditCriticReportV1;
  readonly improvementFloorBp: number;
}): EditorGuardCandidateVerdictV1 {
  const committedMagnitude = magnitudeFor(input.committedReport, input.criticCode);
  if (committedMagnitude === null) {
    return Object.freeze({ ok: false as const, refusal: 'stale' as const });
  }
  const before = clippingCodes(input.committedReport);
  for (const code of clippingCodes(input.stagedReport)) {
    if (!before.has(code)) return Object.freeze({ ok: false as const, refusal: 'introduces-clipping' as const });
  }
  // An absent finding on the staged report means the condition cleared, which
  // is the largest possible improvement rather than a missing measurement:
  // both reports were produced from the same evidence pair in the same pass,
  // so the code cannot be "unverifiable here but measured there".
  if (input.stagedReport.unverifiable.includes(input.criticCode)) {
    return Object.freeze({ ok: false as const, refusal: 'stale' as const });
  }
  const stagedMagnitude = magnitudeFor(input.stagedReport, input.criticCode) ?? 0;
  const improvementBp = committedMagnitude - stagedMagnitude;
  if (improvementBp < input.improvementFloorBp) {
    return Object.freeze({ ok: false as const, refusal: 'no-improvement' as const });
  }
  return Object.freeze({ improvementBp, ok: true as const });
}
