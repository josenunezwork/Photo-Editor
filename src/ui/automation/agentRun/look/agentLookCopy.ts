/**
 * CR6 — every user-facing Look string and template (`.codex/cr6-marks-on-the-photo.md` §3.12).
 *
 * Tests import these constants; they never quote the sentence. The program
 * verbs are CR1's (north-star §11 item 3): a pre-commit approval of what the
 * canvas is showing is **Approve**, the return-to-committed control is CR1's
 * fixed **Back to Review**, and cancel-and-close is **Cancel**. "Restore" and
 * "Cancel Preview" are not strings here. "Preview" survives as Look's audition
 * verb because auditioning is not one of the four action classes.
 *
 * Nothing here promises that Auto Levels *recovers* clipped detail: the
 * shipped math stretches a histogram and cannot reconstruct lost pixels.
 */
import type {
  AgentLookFindingV1,
  AgentLookFixIdV1,
  AgentLookIneligibleReasonV1,
} from '@/lib/automation/agent/agentLookFinding';

/**
 * Every import above is `import type`, and that is load-bearing rather than
 * tidy. The Look DOOR lives in the always-fetched Agent Run intake while the
 * Look FEATURE lives behind the `agent-look` first-use root; a single value
 * edge from this module into the feature graph would drag the whole root into
 * the workspace's own chunk and make it fetched on open rather than on a
 * gesture. So the basis-point ceiling is written out here and the location
 * word arrives as an argument.
 */
const BP_MAX = 10_000;

/*
  The four DOOR strings are defined in the bridge and re-exported here, so a
  reader still finds the whole vocabulary in one module. The bridge renders
  them before the root exists; see `run/agentLookEntry.ts` for why that edge
  runs in this direction and not the other.
*/
export {
  AGENT_LOOK_BUTTON_COPY,
  AGENT_LOOK_NO_DOCUMENT_COPY,
  AGENT_LOOK_TOOLTIP_COPY,
  AGENT_LOOK_UNAVAILABLE_COPY,
} from '@/ui/automation/agentRun/run/agentLookEntry';

export const AGENT_LOOK_APPROVE_COPY = 'Approve';
export const AGENT_LOOK_CANCEL_COPY = 'Cancel';
export const AGENT_LOOK_EXPLAINER_COPY =
  'Look checks this photo locally for clipping, color cast, and low contrast. Nothing changes until you approve a suggestion.';
export const AGENT_LOOK_LOADING_COPY = 'Checking this photo locally. No changes yet.';
export const AGENT_LOOK_READY_SINGULAR_COPY = 'One Look finding is ready. Focus it to preview the suggestion.';
export const AGENT_LOOK_EMPTY_COPY = 'No automatic tone or white-balance suggestion crossed the Look thresholds.';
export const AGENT_LOOK_INELIGIBLE_COPY =
  'Look can suggest a correction when one unlocked, full-canvas photo layer is active. The photo is unchanged.';
export const AGENT_LOOK_STALE_COPY = 'The document changed, so the Look findings were dismissed.';
export const AGENT_LOOK_REGION_NAME_COPY = 'Look findings';
export const AGENT_LOOK_CHECK_PASS_COPY = 'Matched Look check';
export const AGENT_LOOK_CHECK_FAIL_COPY = 'Did not match Look check';
export const AGENT_LOOK_CHECK_UNAVAILABLE_COPY = 'The edit was kept, but Look could not measure the result.';
/** Publication may have happened; nothing is retried and nothing is auto-undone. */
export const AGENT_LOOK_COMMIT_UNCERTAIN_COPY =
  'Look could not confirm whether the edit was published. Review the current document before editing again.';

export function agentLookReadyMessage(count: number): string {
  return count === 1
    ? AGENT_LOOK_READY_SINGULAR_COPY
    : `${String(count)} Look findings are ready. Focus a finding to preview its suggestion.`;
}

/** The three closed action labels, exactly as the shipped History commands read. */
export const AGENT_LOOK_ACTION_LABELS: Readonly<Record<AgentLookFixIdV1, string>> = Object.freeze({
  'editor.image.auto-levels': 'Auto Levels',
  'editor.image.auto-contrast': 'Auto Contrast',
  'editor.image.auto-white-balance': 'Auto White Balance',
});

/** A basis-point integer rendered as a percentage with one decimal place. */
export function agentLookPercentCopy(basisPoints: number): string {
  return `${(Math.max(0, Math.min(BP_MAX, basisPoints)) / 100).toFixed(1)}%`;
}

/** A gray-world ratio (basis points of 2.0) rendered as its ×1.00 reading. */
export function agentLookRatioCopy(basisPoints: number): string {
  return (Math.max(0, Math.min(BP_MAX, basisPoints)) / 5_000).toFixed(2);
}

/**
 * The measured sentence for one finding. Every number in it came from the
 * repository's own inspection math, and every verb after it is "Preview" —
 * the audition, never the commit.
 */
export function agentLookFindingMessage(
  finding: AgentLookFindingV1,
  cast: Readonly<{ redGreenBp: number; blueGreenBp: number }>,
  location: string,
): string {
  switch (finding.code) {
    case 'highlight-clipping-present':
      return `Highlights are clipped ${agentLookPercentCopy(finding.observedBp)} in the ${location}. Preview Auto Levels for the whole active photo layer.`;
    case 'shadow-clipping-present':
      return `Shadows are clipped ${agentLookPercentCopy(finding.observedBp)} in the ${location}. Preview Auto Levels for the whole active photo layer.`;
    case 'gray-world-cast-estimate':
      return `Gray-world color cast is estimated here: red/green ${agentLookRatioCopy(cast.redGreenBp)}, blue/green ${agentLookRatioCopy(cast.blueGreenBp)}. Preview Auto White Balance for the whole active photo layer.`;
    case 'low-local-contrast':
      return `Local tone spread measures ${agentLookPercentCopy(finding.observedBp)} in the ${location}. Preview Auto Contrast for the whole active photo layer.`;
  }
}

/** The audition sentence. Its two verbs are the program's, not this lane's. */
export function agentLookAuditionMessage(actionId: AgentLookFixIdV1): string {
  return `Previewing ${AGENT_LOOK_ACTION_LABELS[actionId]} on the whole active photo layer. No document or History change. Press Enter or Space to ${AGENT_LOOK_APPROVE_COPY}, or Escape for Back to Review.`;
}

/** Post-commit. The edit has already landed, so this reports rather than asks. */
export function agentLookKeptMessage(actionId: AgentLookFixIdV1): string {
  return `${AGENT_LOOK_ACTION_LABELS[actionId]} kept as one undoable step.`;
}

/**
 * A pin's accessible name (§5.2): ordinal, the measured sentence, the
 * whole-layer scope the sentence already carries, and the current verb.
 */
export function agentLookPinLabel(
  finding: AgentLookFindingV1,
  total: number,
  sentence: string,
): string {
  return `Look finding ${String(finding.ordinal)} of ${String(total)}. ${sentence} Press Enter or Space to ${AGENT_LOOK_APPROVE_COPY}.`;
}

export function agentLookIneligibleMessage(_reason: AgentLookIneligibleReasonV1): string {
  // One honest sentence for every excluded shape: v1 refuses to imply that
  // some other arrangement of the same document would have worked.
  return AGENT_LOOK_INELIGIBLE_COPY;
}

/* ── Cut B: post-edit change marks ────────────────────────────────────────── */

export const AGENT_LOOK_HOTSPOT_REGION_NAME_COPY = 'Change hotspots';

/**
 * The delta clause for one hotspot. It always uses the largest honestly
 * measured movement and never calls a changed area a defect.
 */
export function agentLookHotspotDeltaCopy(hotspot: Readonly<{
  luminanceDeltaBp: number;
  redGreenDeltaBp: number | null;
  blueGreenDeltaBp: number | null;
  coverageBp: number;
}>): string {
  const signed = (label: string, value: number): string =>
    `${label} ${value >= 0 ? '+' : '−'}${agentLookPercentCopy(Math.abs(value))}`;
  const candidates: readonly (readonly [string, number])[] = [
    ['Luminance', hotspot.luminanceDeltaBp],
    ...(hotspot.redGreenDeltaBp === null ? [] : [['Red/green', hotspot.redGreenDeltaBp] as const]),
    ...(hotspot.blueGreenDeltaBp === null ? [] : [['Blue/green', hotspot.blueGreenDeltaBp] as const]),
  ];
  let best: readonly [string, number] | null = null;
  for (const candidate of candidates) {
    if (!best || Math.abs(candidate[1]) > Math.abs(best[1])) best = candidate;
  }
  if (!best || best[1] === 0) return `Changed pixels ${agentLookPercentCopy(hotspot.coverageBp)}`;
  return signed(best[0], best[1]);
}

export function agentLookHotspotPinLabel(rank: number, count: number, delta: string): string {
  return `Change hotspot ${String(rank)} of ${String(count)}. ${delta}. Activate to inspect what contributed.`;
}

export function agentLookProvenanceMarkerLabel(stepOrdinal: number, generation: number): string {
  return `Agent step ${String(stepOrdinal)} · checkpoint ${String(generation)}`;
}
