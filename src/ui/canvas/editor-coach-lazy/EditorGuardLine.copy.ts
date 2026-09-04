/*
 * CR8 §3.5 / §5.2 / §5.3 — every user-visible Guard string, in one file.
 *
 * TWO RULES HOLD THIS TABLE TOGETHER.
 *
 * (1) The MEASURED CLAUSE IS NEVER WRITTEN HERE. Every sentence that carries a
 * number is rendered by `describeAgentEditCriticFindingV1` /
 * `describeAgentEditCriticUnverifiableV1` on the dynamically imported
 * evaluator, and arrives as a parameter. A percentage formatted in this file
 * would be a second source of truth for a number the bench owns.
 *
 * (2) The VERB OBJECT IS NEVER RETYPED. `Approve Auto White Balance` is built
 * from the shipped command's own History label, so the control can never name a
 * command in a case or wording the editor does not use.
 *
 * VOCABULARY. The program verbs are cr1's: pre-commit approval of what the
 * canvas is showing is **Approve**, return-to-committed is **Back to Review**.
 * "Keep" is a post-commit verdict and never appears on a Guard control;
 * "Restore" and "Cancel Preview" are not strings in this program. Nothing here
 * may say safe, pass, all clear, better, worse, good, bad, or quality, and
 * nothing describes the photograph or the person — these are measurements of
 * how pixels moved, and the disclosure line says exactly that.
 */
import type { EditorGuardLineCodeV1 } from './editorGuardTypes';
import { EDITOR_GUARD_SCOPE_LINE_V1 } from './editorGuardTypes';

/** The one prefix that marks a sentence as the editor coach speaking. */
export const EDITOR_GUARD_STATUS_PREFIX = 'Guard · ';

/**
 * The condition each line is about, in two cases: lower for the button label,
 * sentence for the announcement. It names the CONDITION, never a persona —
 * a person turning a notice off is turning off a measurement, not a character.
 */
export const EDITOR_GUARD_CONDITION_COPY_V1: Readonly<Record<
  EditorGuardLineCodeV1,
  Readonly<{ label: string; sentence: string }>
>> = Object.freeze({
  'highlight-clipping-introduced': Object.freeze({
    label: 'highlight clipping',
    sentence: 'Highlight clipping',
  }),
  'shadow-clipping-introduced': Object.freeze({
    label: 'shadow clipping',
    sentence: 'Shadow clipping',
  }),
  'white-balance-drifted': Object.freeze({
    label: 'white-balance drift',
    sentence: 'White-balance drift',
  }),
  'zone-contrast-collapsed': Object.freeze({
    label: 'zone contrast',
    sentence: 'Zone contrast',
  }),
});

export const EDITOR_GUARD_COPY_V1 = Object.freeze({
  /** Rendered under the line whenever any Guard output is visible. */
  authorityDisclosure: `${EDITOR_GUARD_SCOPE_LINE_V1} A preview does not commit an edit.`,
  /** cr1's fixed return-to-committed verb. */
  backToReview: 'Back to Review',
  /** The single control that clears every suppression row. */
  clearSuppressions: 'Show All Guard Notices',
  clearSuppressionsAnnouncement: 'Guard notices are available again.',
  /*
   * CR8c-wire (2026-09-04) — the three sentences a command with no speakable
   * line may get, kept apart because they are three different facts.
   *
   * `clean` is the common one and it was missing: every critic that could run
   * reported no movement past its trigger, which is a MEASUREMENT. Rendering
   * `missingEvidence` there told a person their edit had not been checked when
   * in fact six of eight checks had just cleared it — the one failure mode
   * §1.2's fail-closed rule exists to prevent, inverted.
   *
   * `measuredNotSpoken` covers a report that DOES carry findings none of which
   * this build speaks as a line — a code outside the four line codes, or a
   * non-clipping code while its calibration is unapproved (§3.1 rule 3). The
   * readings are rendered under the status either way, so the sentence points
   * at them rather than claiming a clean result.
   *
   * `missingEvidence` keeps its original meaning and nothing else: no critic
   * could be evaluated at all.
   */
  clean: `${EDITOR_GUARD_STATUS_PREFIX}Measured. No check reported a movement.`,
  cleanAnnouncement: 'Guard: measured. No check reported a movement.',
  measuredNotSpoken: `${EDITOR_GUARD_STATUS_PREFIX}Measured. The readings are below.`,
  measuredNotSpokenAnnouncement: 'Guard: measured. The readings are below.',
  /** No critic could be evaluated for this command. */
  missingEvidence: `${EDITOR_GUARD_STATUS_PREFIX}This edit was not measured.`,
  missingEvidenceAnnouncement: 'Guard: this edit was not measured.',
  /** A candidate existed, was staged, and did not earn the offer. */
  noImprovement:
    'Available suggestions did not reduce this measurement without introducing new clipping.',
  /** Identity or evidence moved under a staged candidate. */
  stale: 'A correction preview is unavailable because the document or measurement changed.',
} as const);

/** `Guard · Highlight clipping increased 2.4%.` — the clause is the bench's. */
export function editorGuardStatusLineV1(measuredClause: string): string {
  return `${EDITOR_GUARD_STATUS_PREFIX}${measuredClause}`;
}

/**
 * The one actionable control's accessible name. It states the COMMIT, never the
 * audition: AX33 §3.5 requires the press that resolves a decision to carry the
 * action in its name, so there is no control labelled "Preview".
 */
export function editorGuardApproveLabelV1(commandLabel: string): string {
  return `Approve ${commandLabel}`;
}

/** Shown while the candidate is staged on the canvas and nothing is committed. */
export function editorGuardStagedLineV1(commandLabel: string): string {
  return `Guard preview · ${commandLabel}. Approve applies one adjustment; Back to Review returns the committed canvas.`;
}

/** `Hide highlight clipping notices for 7 days` — a labelled button, never a swipe. */
export function editorGuardSuppressLabelV1(code: EditorGuardLineCodeV1): string {
  return `Hide ${EDITOR_GUARD_CONDITION_COPY_V1[code].label} notices for 7 days`;
}

export function editorGuardSuppressAnnouncementV1(code: EditorGuardLineCodeV1): string {
  return `${EDITOR_GUARD_CONDITION_COPY_V1[code].sentence} Guard notices are hidden for seven days.`;
}

/**
 * The staged-preview announcement.
 *
 * It carries the shipped command label and the bench's own measured clause for
 * the implicated finding. It deliberately does NOT narrate a before-and-after
 * pair: that sentence would be Guard copy about two numbers, and only one of
 * them — the committed finding — is a measurement the evaluator published.
 */
export function editorGuardStagedAnnouncementV1(commandLabel: string, measuredClause: string): string {
  return `Guard preview: ${commandLabel}. ${measuredClause} Approve applies one adjustment; Escape returns to the committed canvas.`;
}
