/*
 * CR8 Cut B (§3.4–§3.6) — the shared vocabulary of the editor-side Guard.
 *
 * WHAT THE GUARD IS. After a hand edit is committed to History — outside any
 * run — the Guard compares the exact pixels before that command with the exact
 * pixels after it and says, in one measured sentence, what moved. It is the
 * only surface in the product that speaks about an edit nobody asked an agent
 * to make, and it is advisory in the strongest sense the repo has: it holds no
 * grant, resolves no consent, and cannot keep, revert, repair, retry or reorder
 * anything (ADR 0074).
 *
 * WHY THIS ROOT EXISTS AT ALL. Everything under `editor-coach-lazy/` is fetched
 * from a committed editor edit, never at boot and never at install: the root is
 * on `PRECACHE_ON_DEMAND_PATH_SEGMENTS` and charged to the non-Agent on-demand
 * fence, because the person who pays for it is an editor user, not someone who
 * opened Agent Run (bundle-audit §5.3 routes by fetcher). The one edge out of
 * this root is a literal dynamic import of the critic evaluator in
 * `agent-learn-lazy`; there is no static value import between the two.
 *
 * TYPES ONLY. This module has no runtime value beyond frozen literal tuples, so
 * that every consumer can name a shape without pulling a dependency in behind
 * it.
 */
import type { AgentEditCriticCodeV1, AgentEditCriticReportV1 } from '@/lib/automation/agent/agentEditCritic';
import type { AgentCheckpointDiffResultV1 } from '@/lib/automation/agent/agentObservationContractV2';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Command } from '@/state/history';

/**
 * The four codes that may occupy the one Guard line, in the fixed order §3.4
 * gives them: clipping first because a clipped pixel is a physical event, then
 * the two codes that can carry a candidate. Every other code stays in expanded
 * measurement detail.
 */
export const EDITOR_GUARD_LINE_CODES_V1 = Object.freeze([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
  'white-balance-drifted',
  'zone-contrast-collapsed',
] as const);

export type EditorGuardLineCodeV1 = typeof EDITOR_GUARD_LINE_CODES_V1[number];

export function isEditorGuardLineCodeV1(code: AgentEditCriticCodeV1): code is EditorGuardLineCodeV1 {
  return (EDITOR_GUARD_LINE_CODES_V1 as readonly string[]).includes(code);
}

/**
 * The Guard's own scope sentence.
 *
 * `AGENT_EDIT_CRITIC_SCOPE_LINE_V1` says the checks measure "whether the pixels
 * moved as the run claimed". No run claimed a hand edit, so reusing it verbatim
 * here would be a false sentence (§1.2). The measurement-only voice and the
 * taste-free lexicon are unchanged; only the clause naming the claim moves.
 */
export const EDITOR_GUARD_SCOPE_LINE_V1 =
  'These checks measure how pixels moved between committed states. They do not measure the photograph.';

/**
 * One committed hand edit's evidence, keyed in the cache by the exact `Command`
 * object (§1.6). `entryIndexAtCapture` is presentation metadata and is
 * deliberately never a key: a divergent push after an undo reuses an index for
 * a different edit.
 */
export interface EditorGuardEntryV1 {
  readonly command: Command;
  readonly documentSessionId: string;
  readonly entryIndexAtCapture: number;
  readonly documentRevision: number;
  readonly predecessorInspection: AgentImageInspectionV1;
  readonly afterInspection: AgentImageInspectionV1;
  readonly checkpointDiff: AgentCheckpointDiffResultV1 | null;
  readonly report: AgentEditCriticReportV1;
  readonly generation: number;
}

/** The two deterministic candidates §3.5 admits. There is no third id. */
export type EditorGuardCorrectionIdV1 =
  | 'auto-white-balance-for-drift'
  | 'auto-contrast-for-zone-collapse';

/**
 * A staged correction compiled from the shipped auto-enhance math.
 *
 * `commandLabel` is the label of the shipped editor command this node is
 * byte-identical to, and it is the ONLY source of the control's visible verb
 * object: no Guard file retypes "Auto White Balance".
 */
export interface EditorGuardCorrectionV1 {
  readonly id: EditorGuardCorrectionIdV1;
  readonly criticCode: 'white-balance-drifted' | 'zone-contrast-collapsed';
  readonly source: Readonly<{
    kind: 'shipped-auto-enhance-map';
    map: 'autoWhiteBalanceGains' | 'autoContrastMap';
    commandLabel: 'Auto White Balance' | 'Auto Contrast';
  }>;
  readonly node: AdjustmentNode;
  readonly nodeFingerprint: string;
}

/**
 * Why a Guard line has no actionable control. Every one of these renders the
 * diagnosis and nothing else — the product never dresses a plausible action in
 * measurement language (§3.5, risk 3).
 */
export type EditorGuardOfferRefusalV1 =
  /** §3.11 rollout step 3: offers ship disabled until a dated corpus approves them. */
  | 'offers-disabled'
  /** Both clipping codes and every non-line code: no shipped map inverts them. */
  | 'code-has-no-candidate'
  /** The store's own precondition: no layer, a group layer, or an empty histogram. */
  | 'histogram-unavailable'
  /** A tied, orthogonal, or sub-floor chromatic vector (§3.5). */
  | 'direction-ambiguous'
  /** Staged and re-inspected: the implicated measurement did not improve enough. */
  | 'no-improvement'
  /** Staging introduced highlight or shadow clipping that was not there before. */
  | 'introduces-clipping'
  /** Document, layer, revision, command or fingerprint moved under the offer. */
  | 'stale';
