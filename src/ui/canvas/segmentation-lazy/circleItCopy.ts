/*
 * CR7 Cut 2 — Circle It's ring-assist copy.
 *
 * Every user-facing sentence the ring assist can show lives here and is
 * interpolated at its render site (AGENTS.md § Copy conventions). Tests import
 * these constants; they never quote the sentence.
 *
 * The shipped Select Subject dialog's own strings are deliberately NOT reused,
 * renamed, or deleted (cr7 § 1.8): this surface replaces the generic
 * activity/candidate/action concepts with ring-shaped ones, and the dialog keeps
 * every word it ships with.
 */

/** The labelled Lasso option that arms the ring. Title Case: it names a mode. */
export const CIRCLE_IT_RING_OPTION_LABEL = 'Circle Region';
/** Sentence case, no terminal period — it is a tooltip. */
export const CIRCLE_IT_RING_OPTION_TOOLTIP = 'Draw a ring around the area to match it locally';

/**
 * Busy state. "Instant" is never said about the model — cr7 § 3.5 reserves it
 * for the raw-ring outline the pointer path draws, and § 1.11 records that no
 * latency baseline existed when this copy was written.
 */
export const CIRCLE_IT_MATCHING_STATUS = 'Matching the ring locally…';
/** The explicit model action; nothing starts inference without it (§ 3.7). */
export const CIRCLE_IT_FIND_MATCH_LABEL = 'Find Local Match';
/** The keyboard equivalent of the ring, for an existing selection (§ 5). */
export const CIRCLE_IT_MATCH_SELECTION_LABEL = 'Match Current Selection Locally';
/** The sole publish action. A labelled press, never a gesture (§ 3.4). */
export const CIRCLE_IT_ACCEPT_LABEL = 'Use Selected Region';
export const CIRCLE_IT_DRAW_AGAIN_LABEL = 'Draw Again';
export const CIRCLE_IT_CANCEL_LABEL = 'Cancel';

/** The radio group's accessible name. */
export const CIRCLE_IT_CANDIDATE_GROUP_LABEL = 'Local region candidates';

export const CIRCLE_IT_SUBJECT_LABEL = 'Subject';
export const CIRCLE_IT_BACKGROUND_LABEL = 'Background';
/** Honest: the model has skin bits, not a face class (§ 1.7, § 9). */
export const CIRCLE_IT_SKIN_LABEL = 'Skin Estimate';
/** Honest: a top-edge heuristic, not a model class (§ 1.7). */
export const CIRCLE_IT_SKY_LABEL = 'Sky Estimate (Experimental)';
/** Always available and needs no model result (§ 3.4). */
export const CIRCLE_IT_RING_LABEL = 'Keep Ring Selection';

export const CIRCLE_IT_NO_MATCH_MESSAGE =
  'No clear local match was found. Keep the ring selection or draw again.';
export const CIRCLE_IT_COLD_FAILURE_MESSAGE =
  'The local match is not ready. You can keep the ring selection now or try again.';
export const CIRCLE_IT_STALE_MESSAGE = 'The document changed. Draw or review a fresh region.';
export const CIRCLE_IT_SKY_EXPLANATION =
  'Sky is an experimental local top-edge estimate, not a model class. Inspect its boundary carefully.';

/** Announced once per transition, into CR1's one shared polite announcer (§ 5). */
export function circleItCandidateReadyAnnouncement(candidateLabel: string, coverage: string): string {
  return `${candidateLabel} candidate ready. It covers ${coverage} of the ring.`;
}

/** Overlap is shown as a whole percentage; basis points in, percent out. */
export function circleItCoverageText(ringCoverageBps: number): string {
  return `${Math.round(ringCoverageBps / 100)}%`;
}

/** The candidate row's visible secondary text. */
export function circleItOverlapSummary(ringCoverageBps: number): string {
  return `${circleItCoverageText(ringCoverageBps)} of the ring`;
}
