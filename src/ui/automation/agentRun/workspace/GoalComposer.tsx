import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '@/ui/primitives/Dialog';
import { LOCAL_REQUEST_COMPOSER_COPY } from './localRequestComposerCopy';
import { useLocalRequestComposer, type CaptureLocalRequestComposerOwner } from './useLocalRequestComposer';

import {
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  Hand,
  ShieldAlert,
} from 'lucide-react';

import {
  AGENT_CAPABILITY_STARTERS_V1,
  selectAgentCapabilityStarterV1,
  type AgentCapabilityStarterV1,
} from '@/lib/automation/agent/capability/agentCapabilityStarters';
import { KEYLESS_LOCAL_PLANNER_STARTERS_V1 } from './keylessLocalPlannerPresentation';
import {
  AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP,
  inspectAgentGoalPreflightV1,
  type AgentGoalPreflightV1,
} from '@/lib/automation/agent/agentGoalPreflight';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import {
  agentRegionBriefSlotPhraseV1,
  inspectAgentRegionBriefBindingV1,
} from '@/lib/automation/agent/selection/agentRegionBriefBinding';
import type { AgentRunHistoryStore } from '@/lib/automation/agent/run/agentRunHistoryStore';
import type { AgentRunContinuationSeedV1 } from '@/lib/automation/agent/run/agentRunContinuation';
import type { AgentSegmentUnservedClauseV1 } from '@/lib/automation/agent/run/agentSegmentTrain';
import { formatRecentRelativeTime } from '@/lib/library/recentAssetView';
import {
  savedSelectionSummary,
  type SavedSelection,
} from '@/model/SavedSelection';
import { useEditorStore } from '@/state/editorStore';
import {
  TONE_HEADINGS,
  TONE_ROW_CLASSES,
  terminalStatusTone,
} from '@/ui/automation/agentRun/run/runHistoryTone';
import { AgentRegionBriefPicker } from './AgentRegionBriefPicker';
import {
  RunContinuationSummary,
  RunContinuationUnservedClauses,
} from '@/ui/automation/agentRun/run/RunContinuationCard';
import { IntakeDisclosure } from './intakeDisclosure';
import { CIRCLE_IT_NOUN_HEADING_COPY } from './circleItNounCopy';
import { useCircleItNounCandidate } from './useCircleItNounCandidate';
import { useAgentWorkspacePeek } from './AgentWorkspacePeekContext';
import {
  AGENT_CONTINUATION_FRESH_CONSENT_COPY,
  AGENT_CREATIVE_RECIPE_DRAFT_BOUNDARY_COPY,
  AGENT_GOAL_CHOICE_APPEND_BOUNDARY_COPY,
  AGENT_GOAL_CHOICES_DISABLED_COPY,
  AGENT_GOAL_LOCAL_STORAGE_COPY,
  AGENT_MANUAL_GESTURE_REQUIRED_COPY,
  AGENT_MANUAL_REGION_CHOICE_COPY,
  AGENT_ON_DEVICE_PREVIEW_UNAVAILABLE_COPY,
  AGENT_RING_ASSIST_PEEK_DISMISS_COPY,
  AGENT_RING_ASSIST_PEEK_SUMMARY_COPY,
} from './copy';
import {
  AGENT_INTAKE_DEFAULT_PACE_V1,
  type AgentIntakePaceV1,
} from '@/ui/automation/agentRun/autopilot/agentIntakeProofRule';
import {
  AGENT_INTAKE_PACE_CHOICES_V1,
  AGENT_INTAKE_PACE_LEGEND_COPY,
} from './agentIntakePresentationCopy';

/**
 * The Agent Run goal input, plus the local help that keeps a person from
 * spending consent, a turn, and a provider request on something this surface
 * cannot do.
 *
 * Everything here is advisory chrome around the same `<textarea>` the
 * workspace has always owned:
 *
 * - the **preflight badge** renders `agentGoalPreflight.ts`'s frozen verdict.
 *   It cannot block a run, alter consent, or change what is sent; a
 *   `likely-supported` verdict is worded as a guess, never a promise;
 * - **starter chips** insert the catalog's own fixed draft text through
 *   `selectAgentCapabilityStarterV1`, which grants nothing and executes
 *   nothing;
 * - **clarifier chips** (the brief interview, AX10) render beside the two
 *   `too-vague` reasons that can use one and only ever APPEND a fixed,
 *   fully visible clause to the operator's text through `onChange`. The
 *   operator's bytes stay in order; a chip that would cross the goal cap is
 *   disabled rather than append-and-clip; nothing is sent, spent, stored,
 *   or consented to;
 * - **recent goals** are read from the existing local-only IndexedDB run
 *   history (`agentRunHistoryStore.ts`), where the user's goal text is already
 *   retained. Nothing new is stored here and no second delete path is added —
 *   deleting stays in Run History, and the note beside the list says so;
 * - the **region-brief binding readout** (AX14) renders inside the preflight
 *   card whenever the settled goal names a saved-selection slot, and re-reads
 *   the editor store so the stored name beside each ordinal is always the
 *   current one — a delete that renumbers changes the name under the person's
 *   eyes while the goal text stays put. Its verdict comes from the real run
 *   policy (`inspectAgentRegionBriefBindingV1`), never a pattern match, and
 *   it states goal *shape* only — it cannot promise a run outcome, and it
 *   cannot know whether an occupied slot holds the entry the person meant;
 * - the **character counter** warns at the existing goal cap. It never
 *   rewrites or truncates what the user typed.
 *
 * The component owns no run state. Submitting, disabling, and consent
 * teardown all remain the workspace's, reached through props.
 */

/** The read surface the recent-goal list needs; tests inject a fake. */
export type GoalComposerHistoryStore = Pick<AgentRunHistoryStore, 'list'>;

export interface GoalComposerProps {
  readonly value: string;
  /** The workspace's own goal handler, including its consent teardown. */
  readonly onChange: (next: string) => void;
  /**
   * The workspace's *current* primary pipeline action, invoked only when
   * `canSubmit`. IMP35 (ux lens #2): before a preview exists this is Prepare
   * Exact Preview — local, free, and consentless — and once a preview or a
   * pending review is current it is the same Ask/Review action as before, so
   * the chat-trained Cmd/Ctrl+Enter always means "do the next thing".
   */
  readonly onSubmit: () => void;
  readonly canSubmit: boolean;
  /** Mirrors the textarea's existing read-only (locked-run) state. */
  readonly readOnly: boolean;
  /** Preserved verbatim from the workspace's existing textarea. */
  readonly describedById?: string;
  readonly textareaRef?: Ref<HTMLTextAreaElement>;
  /** Quiet period before the preflight badge re-reads the goal. */
  readonly preflightDebounceMs?: number;
  /** A code-only, terminal-run handoff; it never carries authority or consent. */
  readonly continuationSeed?: AgentRunContinuationSeedV1 | null;
  /**
   * AX19 — the previous segment's unserved-clause remainder, display-only.
   * Operator-derived text (ADR 0024/0027); it never rides a request.
   */
  readonly continuationUnservedClauses?: readonly AgentSegmentUnservedClauseV1[] | null;
  /** Dismissing continuation context leaves the current editable goal intact. */
  readonly onDismissContinuationSeed?: () => void;
  /**
   * Which planner the goal will actually be handed to. The preflight ranks a
   * goal against that source's vocabulary, and the two differ sharply: the
   * on-device planner's lexicon is far smaller than the provider catalog.
   * Omitting it makes `inspectAgentGoalPreflightV1` fall back to `'gemini'`,
   * which in the keyless build tells people a goal is supported when the
   * planner that will run it may not support it.
   */
  readonly runSource?: AgentRunSourceV1;
  /**
   * Opens the existing capability browser (the workspace's own
   * `setCapabilityBrowserOpen(true)` handler, the same one the header rail's
   * Explore control uses). Offered as a secondary action beside the
   * `outside-agent-run` and `needs-human-step` verdicts, so the refusal is a
   * redirect to the shipped can/can't surface rather than a wall. When the
   * workspace does not supply it, nothing renders — an absent prop is a
   * correct, shippable state, not a stub.
   */
  readonly onShowCapabilities?: () => void;
  /*
    ── OAS M4 (ADR 0088, root's decision 8) — the pace, beside the prompt ──

    Pace is an INTAKE control, not a trust mode. It is session-only: it is
    never written to the durable trust memory (ADR 0065 makes that memory
    tighten-only) and it is never a fourth `AgentTrustModeV1`. Choosing
    "Review each edit" declares rung B at the mint — the existing trust dial's
    mode then governs the review timing verbatim — and choosing it changes
    nothing else about this composer.

    Both props are optional and default to absent: a host that supplies no
    `onPaceChange` renders no pace control at all, which is what every seat
    that is not the one Agent Run intake does.
  */
  readonly pace?: AgentIntakePaceV1;
  readonly onPaceChange?: (next: AgentIntakePaceV1) => void;
  /**
   * OAS M6 — the pace is inert while an Instant restore point is being
   * written: the person has committed to that window and the admission has to
   * settle before the tempo can change again. Presentation only; the host
   * decides it.
   */
  readonly paceLocked?: boolean;
  /**
   * OAS M6 (decision 18) — while an Instant window is live the pace IS the
   * exit (ADR 0070 decision 6: the exit stays reachable for as long as the
   * window does), so the lock the live run puts on this composer must not
   * reach it. With this set, "Don't stop" and "Review each edit" stay live
   * and only "Review the plan, then run" is inert: arming ADR 0013 mid-run is
   * the one change a live run may not take.
   */
  readonly paceExitOnly?: boolean;
  /**
   * OAS M6 (root's review, finding 2) — the two intake affordances, Mark a
   * region and Steps, rendered between the prompt and the pace. They are the
   * host's (only the one Agent Run intake has them); the composer owns where
   * they sit, which is beside the prompt they refine, never at the bottom.
   */
  readonly affordances?: ReactNode;
}

interface GhostStoryboardMountProps {
  readonly canContinue: boolean;
  readonly goal: string;
  readonly onContinue: () => void;
  readonly readOnly: boolean;
}

/**
 * Ids the goal textarea points `aria-describedby` at. Exported so a test names
 * the same string the markup does — a describedby that resolves to nothing is
 * silent, and silence is exactly what this fix is removing.
 */
export const GOAL_COUNTER_ID = 'agent-run-goal-counter';
export const GOAL_CAP_NOTICE_ID = 'agent-run-goal-cap-notice';
export const GOAL_VERDICT_ID = 'agent-run-goal-verdict';
export const GOAL_HELP_DISCLOSURE_ID = 'agent-run-goal-help-disclosure';

/** Recent goals shown; enough to recognize one, few enough to scan. */
const MAX_RECENT_GOALS = 4;
const DEFAULT_PREFLIGHT_DEBOUNCE_MS = 250;

/**
 * Badge tone per verdict. Closed over the admissibility union.
 *
 * Colour is never the only carrier. Every verdict pairs its tone with
 * `preflight.label` (already rendered) and the icon below, so the same state is
 * legible without distinguishing accent from danger. Non-neutral verdicts also
 * take a left border, which survives a colour-blind or forced-colours render.
 *
 * State colour is spent on borders, icons, and fills — never on the sentence
 * a person has to read. `accent` and `danger` clear the 3:1 a border or an
 * icon is judged at, but not the 4.5:1 body text is (on `panel` / `raised` /
 * `hover` they measure 4.09/3.67/3.35 and 4.00/3.59/3.28), so every verdict
 * here keeps its prose on a text token. The two attention rows take the
 * theme-aware `--warn` family rather than a literal palette class, whose one
 * fixed value across both themes measures 1.03:1 on the light panel (see the
 * table in `src/theme/tokens.css`).
 */
const VERDICT_CLASSES: Readonly<
  Record<AgentGoalPreflightV1['admissibility'], string>
> = Object.freeze({
  'likely-supported': 'border-border bg-panel text-secondary',
  'needs-human-step':
    'border-warn-border border-l-4 border-l-warn bg-warn-surface text-primary',
  'outside-agent-run':
    'border-warn-border border-l-4 border-l-warn bg-warn-surface text-primary',
  'too-vague': 'border-border bg-panel text-muted',
  // `danger` carries the refusal through the left border and the icon only.
  // The sentence stays on `text-secondary`: `danger` on `panel` is 4.00:1 —
  // clears the 3:1 non-text floor, misses the 4.5:1 body-text one.
  'unsafe-shape':
    'border-border border-l-4 border-l-danger bg-panel text-secondary',
});

/**
 * One icon per verdict, so the state reads without colour — and, for the
 * refusal, the only place `danger` is spent, because an icon is judged at 3:1.
 */
const VERDICT_ICONS: Readonly<
  Record<AgentGoalPreflightV1['admissibility'], typeof CheckCircle2>
> = Object.freeze({
  'likely-supported': CheckCircle2,
  'needs-human-step': Hand,
  'outside-agent-run': CircleAlert,
  'too-vague': CircleHelp,
  'unsafe-shape': ShieldAlert,
});

const VERDICT_ICON_CLASSES: Readonly<
  Record<AgentGoalPreflightV1['admissibility'], string>
> = Object.freeze({
  'likely-supported': '',
  'needs-human-step': '',
  'outside-agent-run': '',
  'too-vague': '',
  'unsafe-shape': 'text-danger',
});


/** Availability wording for a matched capability row. */
const AVAILABILITY_LABELS: Readonly<
  Record<AgentGoalPreflightV1['matches'][number]['availability'], string>
> = Object.freeze({
  'agent-run': 'Agent Run',
  'reviewed-local': 'Local review',
  'manual-only': 'Manual',
});

/** Starters whose fixed draft text can fill the composer in one click. */
const DRAFT_STARTERS: readonly AgentCapabilityStarterV1[] = Object.freeze(
  AGENT_CAPABILITY_STARTERS_V1.filter((starter) => Boolean(starter.goal)),
);

/**
 * What a non-`agent-run` boundary on the deciding capability row *means*, as
 * a human next move, keyed on the row's authority. Local fixed copy only —
 * deliberately NOT imported from `AgentCapabilityBrowser.tsx`, whose
 * per-capability reasons live behind a deferred Radix dialog; a static import
 * from here would drag that dialog into the always-mounted intake chunk.
 * `agent-with-review` is not a boundary, so it says nothing.
 */
const DECIDING_AUTHORITY_MEANING: Readonly<
  Record<AgentGoalPreflightV1['matches'][number]['authority'], string | null>
> = Object.freeze({
  'agent-with-review': null,
  'checked-local':
    'This runs locally under an exact check before you review it.',
  'human-gesture-required': AGENT_MANUAL_GESTURE_REQUIRED_COPY,
  'human-target-and-review': AGENT_MANUAL_REGION_CHOICE_COPY,
});

/** One clarifier question: a prompt and the exact clauses a tap can append. */
export interface GoalClarifierQuestionV1 {
  readonly question: string;
  /**
   * Each clause is simultaneously the chip's visible label and the exact
   * bytes appended to the goal — no summary labels, no expansion, no model.
   * A clause must never contain a bare negative token (`no`, `not`, `or`,
   * `if`, `without`, `except`, `unless`, `avoid`, `never`): those are the
   * words `goalHasDisallowedNegativeConstruction` (agentExecutionPolicy.ts)
   * refuses outright, so appending one would silently poison the goal for
   * every downstream tool grammar. The test scans the whole vocabulary.
   */
  readonly clauses: readonly string[];
}

/**
 * The brief interview: append-only clarifiers for the two `too-vague`
 * reasons that can actually use one. `goal-too-long` and
 * `unsupported-goal-text` are deliberately absent — offering to lengthen an
 * over-long goal is absurd, and appending to text the protocol guard
 * rejected is worse. The preflight has no slot concept
 * (`agentGoalPreflight.ts` carries no subject/target/amount decomposition),
 * so the interview keys on `reason`, the only structured handle the verdict
 * exposes. Everything is local and pre-consent: chips read the goal string
 * and this frozen copy, and clicking one runs the workspace's `onChange` and
 * nothing else — no submit, no provider request, no consent, no storage.
 *
 * The `local-planner-ambiguous` clause list restates the operations the
 * verdict's own guidance enumerates (`agentGoalPreflight.ts`, the
 * `local-planner-ambiguous` entry). That prose is not exported, so the list
 * is hard-coded here and can drift with nothing going red; the lane report
 * records that gap.
 */
export const GOAL_CLARIFIER_QUESTIONS_V1: Readonly<
  Partial<
    Record<AgentGoalPreflightV1['reason'], readonly GoalClarifierQuestionV1[]>
  >
> = Object.freeze({
  'no-capability-match': Object.freeze([
    Object.freeze({
      question: 'What should it apply to?',
      clauses: Object.freeze([
        'Apply this to the whole image.',
        'Apply this to the active layer.',
        'Apply this to the current selection.',
      ]),
    }),
    Object.freeze({
      question: 'Which direction?',
      clauses: Object.freeze([
        'Make it brighter.',
        'Make it darker.',
        'Make it warmer.',
        'Make it cooler.',
      ]),
    }),
    Object.freeze({
      question: 'How reversible?',
      clauses: Object.freeze(['Keep the edit non-destructive.']),
    }),
  ]),
  'local-planner-ambiguous': Object.freeze([
    Object.freeze({
      question: 'Which operation?',
      clauses: Object.freeze([
        'Adjust the exposure.',
        'Adjust the contrast.',
        'Adjust the vibrance.',
        'Adjust the color temperature.',
        'Adjust the sharpness.',
        'Adjust the layer opacity.',
        'Hide the active layer.',
        'Show the active layer.',
        'Set the layer blend mode.',
      ]),
    }),
  ]),
});

/**
 * The one whitespace liberty the append takes: trailing whitespace on the
 * operator's text collapses into the single joining space. Every other byte
 * stays, in order — never reordered, re-cased, de-duplicated, or truncated.
 */
function appendClause(goal: string, clause: string): string {
  return `${goal.trimEnd()} ${clause}`.trimStart();
}

/**
 * Words that carry no signal for the already-present check. Local and tiny
 * on purpose; this is a chip filter, not a language model.
 */
const CLAUSE_FUNCTION_WORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'it',
  'the',
  'this',
  'to',
]);

/**
 * True when every content word of the clause already appears as a whole word
 * in the goal — the second tap that would stack `Make it warmer. Make it
 * warmer.` The check runs against the *live* value rather than the settled
 * goal, so a double-click inside the debounce window is still caught.
 */
function clauseAlreadyInGoal(goal: string, clause: string): boolean {
  const goalWords = new Set(
    goal.toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) ?? [],
  );
  const clauseWords = (
    clause.toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((word) => !CLAUSE_FUNCTION_WORDS.has(word));
  return (
    clauseWords.length > 0 && clauseWords.every((word) => goalWords.has(word))
  );
}

interface RecentGoal {
  readonly id: string;
  readonly goalText: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
}

/** Stable empty for the saved-selection selector; a fresh array per render loops it. */
const EMPTY_SAVED_SELECTIONS: readonly SavedSelection[] = Object.freeze([]);

/**
 * OAS M4 (ADR 0088, decision 8) / OAS M6 (decision 18) — the ONE pace, with
 * three positions, in the order they are offered: fewest stops first.
 *
 * The default is first and is the one a fresh intake starts on: one prompt,
 * one press, no stops. The middle position is ADR 0013's Plan Mode verbatim —
 * the plan card is approved once, then its listed reversible edits run under
 * the reviewed run's authority — as a position of the pace rather than the
 * checkbox it used to be. The last is the whole of rung B. Both reviewed
 * positions declare `each-mutation` at the mint and nothing else, and the
 * words say what the existing reviewed run already does rather than
 * promising a new contract. Nothing else on the intake asks about tempo.
 */
export {
  AGENT_INTAKE_PACE_CHOICES_V1,
  AGENT_INTAKE_PACE_LEGEND_COPY,
} from './agentIntakePresentationCopy';

export function GoalComposer({
  canSubmit,
  describedById,
  onChange,
  continuationSeed = null,
  continuationUnservedClauses = null,
  onDismissContinuationSeed,
  affordances = null,
  onPaceChange,
  onSubmit,
  pace = AGENT_INTAKE_DEFAULT_PACE_V1,
  paceExitOnly = false,
  paceLocked = false,
  preflightDebounceMs = DEFAULT_PREFLIGHT_DEBOUNCE_MS,
  readOnly,
  runSource,
  onShowCapabilities,
  textareaRef,
  value,
}: GoalComposerProps) {
  const composing = useRef(false);
  // The badge trails the goal by one quiet period. Debouncing is what makes a
  // polite live region honest here: it speaks once typing settles, not once
  // per keystroke.
  const [settledGoal, setSettledGoal] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setSettledGoal(value),
      Math.max(0, preflightDebounceMs),
    );
    return () => window.clearTimeout(timer);
  }, [preflightDebounceMs, value]);

  const preflight = useMemo(
    // Rank against the planner that will actually run this goal. Omitting
    // `runSource` silently falls back to the provider catalog.
    () => inspectAgentGoalPreflightV1(settledGoal, runSource ? { runSource } : {}),
    [runSource, settledGoal],
  );
  const hasDocument = useEditorStore((state) => state.document !== null);
  const localPlannerPositiveMatch =
    runSource === 'local-planner' &&
    (preflight.reason === 'local-planner-plan-match' ||
      preflight.reason === 'local-planner-match');
  const ghostEligible =
    hasDocument &&
    runSource === 'local-planner' &&
    value === settledGoal &&
    (localPlannerPositiveMatch ||
      preflight.reason === 'local-planner-negated-plan');
  const [GhostStoryboard, setGhostStoryboard] =
    useState<ComponentType<GhostStoryboardMountProps> | null>(null);
  const [ghostLoadUnavailable, setGhostLoadUnavailable] = useState(false);

  useEffect(() => {
    if (!ghostEligible) {
      setGhostStoryboard(null);
      setGhostLoadUnavailable(false);
      return undefined;
    }
    let current = true;
    setGhostLoadUnavailable(false);
    void import('@/ui/automation/agentRun/ghost/AgentGhostStoryboard')
      .then((loaded) => {
        if (current)
          setGhostStoryboard(() => loaded.AgentGhostStoryboard);
      })
      .catch(() => {
        if (current) {
          setGhostStoryboard(null);
          setGhostLoadUnavailable(true);
        }
      });
    return () => {
      current = false;
    };
  }, [ghostEligible, settledGoal]);
  // AX14: what the settled goal says about saved-selection slots, asked of
  // the real run policy — never a pattern match. Sharing the preflight's
  // settled goal keeps the readout on the same quiet period as the verdict
  // card it renders inside.
  const regionBinding = useMemo(
    () => inspectAgentRegionBriefBindingV1(settledGoal),
    [settledGoal],
  );
  // A live subscription on purpose: the name beside each ordinal must
  // re-derive when a delete renumbers the stored list, while the goal text
  // stays put — that is the whole answer to the positional-slot hazard.
  const savedSelections = useEditorStore(
    (state) =>
      state.savedSelections[state.document?.id ?? ''] ?? EMPTY_SAVED_SELECTIONS,
  );
  /* ── CR7 Cut 3: the settled-noun local region readout ────────────────────
   *
   * A boolean, not the Selection: subscribing to the object would re-render the
   * composer on every marching-ants frame, and the only thing the preflight
   * asks is whether the person already has a region of their own.
   */
  const hasLiveSelection = useEditorStore(
    (state) => state.document?.selection?.bounds != null,
  );
  const circleItNoun = useCircleItNounCandidate({
    hasLiveSelection,
    runSource,
    settled: value === settledGoal,
    settledGoal,
  });
  /* ── end CR7 Cut 3 ─────────────────────────────────────────────────────── */

  /* ── CR6c: the armed ring's phone seat (north-star § 11.39) ──────────────
   *
   * cr7c measured this and could not fix it inside its ownership: at 375 px the
   * workspace sheet covers the canvas outright — `canvas.hover()` times out
   * naming this very textarea as the intercepting element — and dismissing the
   * sheet unmounts this composer, whose cleanup aborts the request and
   * therefore disarms the ring. § 4 assumed CR1's peek would carry it, but peek
   * is entered when a RUN reaches a review, and a settled noun starts no run.
   *
   * The fix is a fourth peek owner kind, and it is entered by a LABELLED PRESS
   * rather than by the offer appearing. That is not caution for its own sake:
   * peek takes this whole column out of the tab order, so a seat that opened
   * itself the moment a goal settled would take the goal field away from
   * someone in the middle of typing into it. Nothing here accepts a region —
   * `Use Selected Region`, on the canvas's own candidate review, stays the
   * ring's single acceptance (cr7 § 3.4, ADR 0073).
   */
  const { effectiveSheetMode, peekHost, registerPeek, sheetPresentation } = useAgentWorkspacePeek();
  const [ringSeatRequested, setRingSeatRequested] = useState(false);
  const ringSeatActive = ringSeatRequested && circleItNoun.awaitingRing;
  // The offer ending — a new keystroke, a published selection, a source switch,
  // a withdrawal — ends the request for the seat with it, so a later offer
  // never inherits a press nobody made for it.
  useEffect(() => {
    if (!circleItNoun.awaitingRing) setRingSeatRequested(false);
  }, [circleItNoun.awaitingRing]);
  useEffect(() => {
    if (!ringSeatActive) return;
    return registerPeek({
      kind: 'ring-assist',
      ownerToken: 'agent-ring-assist:' + settledGoal,
      active: true,
    });
  }, [registerPeek, ringSeatActive, settledGoal]);
  const dismissRingSeat = circleItNoun.dismiss;
  /* ── end CR6c ──────────────────────────────────────────────────────────── */
  const showPreflight =
    settledGoal.trim().length > 0 &&
    (hasDocument || !localPlannerPositiveMatch);
  const atCap = value.length >= AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP;
  const VerdictIcon = VERDICT_ICONS[preflight.admissibility];
  // The deciding row is the boundary the person will actually hit; only a
  // non-`agent-run` one gets its meaning spelled out under the pill list.
  const decidingMatch = preflight.decidingCapabilityId
    ? (preflight.matches.find(
        (match) => match.capabilityId === preflight.decidingCapabilityId,
      ) ?? null)
    : null;
  const boundaryMeaning =
    decidingMatch && decidingMatch.availability !== 'agent-run'
      ? DECIDING_AUTHORITY_MEANING[decidingMatch.authority]
      : null;
  // The brief interview renders only for a settled, editable goal whose
  // verdict is `too-vague` for a reason that has clarifiers — exactly
  // `no-capability-match` and `local-planner-ambiguous`, the only keys of
  // the frozen vocabulary. Blank goals render nothing, which is what keeps
  // the 390 × 720 first-screen canary (goal and primary action together)
  // untouched by construction.
  const clarifierQuestions =
    showPreflight && !readOnly && preflight.admissibility === 'too-vague'
      ? GOAL_CLARIFIER_QUESTIONS_V1[preflight.reason]
      : undefined;
  const clarifierClauses =
    clarifierQuestions?.flatMap((group) => group.clauses) ?? [];
  const someClauseCrossesCap = clarifierClauses.some(
    (clause) =>
      appendClause(value, clause).length > AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP,
  );
  const someClauseAlreadyPresent = clarifierClauses.some((clause) =>
    clauseAlreadyInGoal(value, clause),
  );
  const showCapabilitiesRedirect =
    onShowCapabilities !== undefined &&
    showPreflight &&
    (preflight.admissibility === 'outside-agent-run' ||
      preflight.admissibility === 'needs-human-step');
  // Everything this component renders *about* the field is now announced as
  // the field's description. All three sat beside it and none was associated
  // with it, so to a screen-reader user the highest-traffic input on the
  // surface had a name and nothing else — the cap notice, the preflight
  // verdict, and the counter were reachable only by leaving the control.
  //
  // Order is reading order: the hard limit first, then the advisory verdict,
  // then whatever context the workspace supplied, then the count.
  //
  // Deliberately no `aria-invalid`. The preflight is advisory — it cannot
  // block a run, and `unsafe-shape` is a warning about what the run will
  // likely refuse, not a rejected value. Marking the field invalid would give
  // an advisory check authority it does not have. `AgentOperationPolicyEditor`
  // is the opposite case and does set it, because its messages gate a save.
  const describedBy =
    [
      atCap ? GOAL_CAP_NOTICE_ID : null,
      showPreflight ? GOAL_VERDICT_ID : null,
      describedById ?? null,
      value.length > 0 ? GOAL_COUNTER_ID : null,
    ]
      .filter((id): id is string => id !== null)
      .join(' ') || undefined;

  return (
    <div className="grid gap-2" data-testid="agent-run-goal-composer">
      {continuationSeed ? (
        <section
          className="rounded border border-border bg-panel-raised p-2"
          data-testid="agent-run-continuation-seed"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-primary">
                Continuing from your last run
              </p>
              <p className="mt-1 text-[12px] leading-4 text-secondary">
                {AGENT_CONTINUATION_FRESH_CONSENT_COPY}
              </p>
            </div>
            <button
              aria-label="Dismiss continuation details"
              className="focus-ring min-h-11 shrink-0 rounded border border-border px-2 text-[12px] text-secondary hover:bg-hover"
              onClick={onDismissContinuationSeed}
              type="button"
            >
              Dismiss
            </button>
          </div>
          <RunContinuationSummary seed={continuationSeed} />
          {continuationUnservedClauses ? (
            <RunContinuationUnservedClauses
              clauses={continuationUnservedClauses}
            />
          ) : null}
        </section>
      ) : null}
      {/*
        A visible label names the field. The placeholder disappears the moment
        a person starts typing, so it cannot be the only name of the most
        consequential input in the app; the label string is the one every
        locator and focus handoff already resolves, so it must not drift.
      */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <label
            className="text-[13px] font-medium text-primary"
            htmlFor="agent-run-goal"
          >
            Agent Run goal
          </label>
          {/*
            Metadata, not an alarm: an empty field showing "0/2000" is noise, so
            the count appears once there is something to count. The format and
            the cap are unchanged.
          */}
          {value.length > 0 ? (
            <span
              className="numeric text-[11px] leading-4 text-muted"
              data-testid="agent-run-goal-counter"
              id={GOAL_COUNTER_ID}
            >
              {value.length}/{AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
            </span>
          ) : null}
        </div>
        <textarea
          aria-describedby={describedBy}
          aria-readonly={readOnly}
          className="mt-2 h-20 w-full scroll-mt-8 resize-y rounded border border-control bg-input p-2 text-[12px] leading-4 text-primary outline-none focus-ring placeholder:text-muted read-only:cursor-text read-only:opacity-75"
          id="agent-run-goal"
          maxLength={AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
          onChange={(event) => onChange(event.currentTarget.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229)
              return;
            if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey))
              return;
            // Performs the workspace's *current* primary action (IMP35, ux
            // lens #2): Prepare Exact Preview before a preview exists, then
            // Ask/Review once those are current. When the primary action is
            // genuinely disabled — no document, renderer down — the chord is
            // dead and the workspace's stated disabled reason is the answer.
            event.preventDefault();
            if (canSubmit) onSubmit();
          }}
          placeholder="Describe the outcome you want"
          readOnly={readOnly}
          ref={textareaRef}
          value={value}
        />
      </div>
      {affordances}
      {/*
        One row, deliberately. The landed first-screen guarantee keeps the goal
        and the current next action together at 390x720
        (`agent-run.browser.spec.ts`), and a two-line-per-choice block spends
        that budget on words a `title` already carries. The choice a person
        makes is two words either way.
      */}
      {onPaceChange ? (
        <fieldset
          aria-describedby={['agent-run-pace-description', readOnly && !paceExitOnly ? describedById : null].filter(Boolean).join(' ')}
          className="grid gap-2"
          data-testid="agent-run-intake-pace"
        >
          <legend className="text-[12px] font-medium text-primary">
            {AGENT_INTAKE_PACE_LEGEND_COPY}
          </legend>
          <div className="grid grid-cols-3 gap-1" data-agent-run-pace-segments="true">
            {AGENT_INTAKE_PACE_CHOICES_V1.map((choice) => (
              <label
                className="relative flex min-h-12 min-w-0 cursor-pointer items-center justify-center rounded border border-border bg-input px-1.5 py-1.5 text-center text-[12px] leading-4 text-secondary hover:bg-hover has-[:checked]:border-action-border has-[:checked]:bg-accent-surface has-[:checked]:text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50"
                key={choice.pace}
              >
                <input
                  aria-label={choice.label}
                  checked={pace === choice.pace}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                  data-agent-run-pace={choice.pace}
                  disabled={
                    paceLocked ||
                    (paceExitOnly ? choice.pace === 'plan' : readOnly)
                  }
                  name="agent-run-intake-pace"
                  onChange={() => onPaceChange(choice.pace)}
                  type="radio"
                  value={choice.pace}
                />
                <span aria-hidden="true">{choice.visibleLabel}</span>
              </label>
            ))}
          </div>
          {/*
            The chosen pace's own sentence, visible and in one line. It was
            briefly a `title`, and `ui:census` was right to refuse that: a
            control whose meaning lives only in a tooltip has no meaning on a
            phone, and `titleOnly` is exactly the counter that says so.
          */}
          <p className="text-[11px] leading-4 text-muted" id="agent-run-pace-description">
            {AGENT_INTAKE_PACE_CHOICES_V1.find((choice) => choice.pace === pace)
              ?.description ?? ''}
          </p>
        </fieldset>
      ) : null}
      {atCap ? (
        <p
          className="rounded border border-warn-border border-l-4 border-l-warn bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
          id={GOAL_CAP_NOTICE_ID}
          role="status"
        >
          This goal has reached the {AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
          -character limit. Nothing you typed was changed; shorten the goal to
          add more.
        </p>
      ) : null}
      {/*
        Polite, and only after the debounce settles, so it announces a verdict
        rather than narrating every keystroke. It never moves focus.
      */}
      <div aria-live="polite" data-testid="agent-run-goal-preflight">
        {showPreflight ? (
          <div
            className={
              'flex gap-2 rounded border px-2 py-2 text-[12px] leading-4 ' +
              VERDICT_CLASSES[preflight.admissibility]
            }
            data-preflight-verdict={preflight.admissibility}
            id={GOAL_VERDICT_ID}
          >
            <VerdictIcon
              aria-hidden="true"
              className={
                'mt-1 h-4 w-4 shrink-0 ' +
                VERDICT_ICON_CLASSES[preflight.admissibility]
              }
            />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-primary">
                {preflight.label}
              </p>
              <p className="mt-1">{preflight.guidance}</p>
              {preflight.matches.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1">
                  {preflight.matches.map((match) => (
                    <li
                      className={
                        'rounded border border-border px-2 py-1 text-[11px] leading-4 ' +
                        (match.capabilityId === preflight.decidingCapabilityId
                          ? 'text-primary'
                          : 'text-muted')
                      }
                      key={match.capabilityId}
                    >
                      {match.label} · {AVAILABILITY_LABELS[match.availability]}
                    </li>
                  ))}
                </ul>
              ) : null}
              {boundaryMeaning ? (
                <p
                  className="mt-2 text-[11px] leading-4 text-muted"
                  data-testid="agent-run-goal-boundary-meaning"
                >
                  {boundaryMeaning}
                </p>
              ) : null}
              {preflight.truncatedForAnalysis ? (
                <p className="mt-2 text-[11px] leading-4 text-muted">
                  Only the first {AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP} characters
                  were checked. Your goal text is unchanged.
                </p>
              ) : null}
              {preflight.suggestedStarters.length > 0 ? (
                <p className="mt-2 text-[11px] leading-4 text-muted">
                  Try one of the starters below.
                </p>
              ) : null}
              {/*
                AX14 — the binding readout. One line per named slot, and only
                when the settled goal names one, so every other goal pays zero
                height. Each sentence is a statement about the goal's shape
                and the store's current contents — never a promise about the
                run's outcome, and never a claim about which entry the person
                *meant*: an occupied-but-wrong slot is uncatchable by design,
                which is why the current stored name is spelled out.
              */}
              {regionBinding.state !== 'none' ? (
                <ul
                  className="mt-2 grid gap-1"
                  data-testid="agent-run-region-brief-binding"
                >
                  {regionBinding.slots.map((slot) => {
                    const entry = savedSelections[slot - 1] ?? null;
                    return (
                      <li
                        className="text-[11px] leading-4 [overflow-wrap:anywhere]"
                        data-binding-slot={slot}
                        data-binding-state={
                          regionBinding.state === 'bound' && entry === null
                            ? 'bound-empty'
                            : regionBinding.state
                        }
                        key={slot}
                      >
                        {regionBinding.state === 'bound'
                          ? entry
                            ? `Slot ${slot.toString()} is “${entry.name}” — ${savedSelectionSummary(entry)}. The goal names it in a form the run policy accepts.`
                            : `Slot ${slot.toString()} is empty in this document. The run will refuse this load.`
                          : `This goal names slot ${slot.toString()}, but the run policy will not accept the goal as written. “${agentRegionBriefSlotPhraseV1(slot) ?? ''}” on its own is accepted.`}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      {GhostStoryboard && ghostEligible ? (
        <GhostStoryboard
          canContinue={canSubmit}
          goal={settledGoal}
          onContinue={onSubmit}
          readOnly={readOnly}
        />
      ) : null}
      {ghostEligible && ghostLoadUnavailable ? (
        <p className="text-[12px] text-secondary" role="status">
          {AGENT_ON_DEVICE_PREVIEW_UNAVAILABLE_COPY}
        </p>
      ) : null}
      {/*
        CR7 Cut 3 — what the settled noun can honestly offer. It is a readout,
        not a control: nothing here selects, accepts, or mutates, and the
        acceptance lives on the canvas behind its own labelled press. It is a
        sibling of the polite region above for the same reason the blocks below
        are, and it carries no live region of its own — CR7 adds none (§ 5).
      */}
      {circleItNoun.sentence ? (
        <div className="grid gap-1 rounded border border-border bg-panel p-2" data-testid="agent-run-circle-it-noun">
          <p className="text-[12px] font-medium text-primary">{CIRCLE_IT_NOUN_HEADING_COPY}</p>
          {circleItNoun.candidateLabel ? (
            <p className="text-[12px] text-primary">{circleItNoun.candidateLabel}</p>
          ) : null}
          <p className="text-[12px] text-secondary">{circleItNoun.sentence}</p>
          {circleItNoun.experimentalNote ? (
            <p className="text-[12px] text-secondary">{circleItNoun.experimentalNote}</p>
          ) : null}
          {/*
            CR6c — the way in, and only where there is something to get into.
            On the desktop column the photograph is already beside this readout
            and the ring is already armed, so the readout stays exactly the
            readout CR7 shipped; the control exists only in the narrow sheet
            presentation, which is the one place the canvas is covered.
          */}
          {sheetPresentation && circleItNoun.awaitingRing && !ringSeatActive ? (
            <button
              className="focus-ring mt-1 min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
              data-agent-ring-assist-action="open"
              onClick={() => setRingSeatRequested(true)}
              type="button"
            >
              {AGENT_RING_ASSIST_PEEK_SUMMARY_COPY}
            </button>
          ) : null}
        </div>
      ) : null}
      {/*
        CR6c — the ring seat's strip. It renders into the Shell's peek host,
        a SIBLING of this column, because peek marks this column `inert`; a
        control rendered inline here would be reachable by nobody. It says
        which region is being asked for and carries one control, which
        withdraws the offer and hands the review sheet back.
      */}
      {ringSeatActive && effectiveSheetMode === 'peek' && peekHost
        ? createPortal(
          <div
            className="flex flex-col gap-2 rounded border border-border bg-panel p-3"
            data-agent-ring-assist-strip="true"
          >
            <p className="text-[12px] font-medium text-primary">{AGENT_RING_ASSIST_PEEK_SUMMARY_COPY}</p>
            <p className="text-[12px] text-secondary">{circleItNoun.sentence}</p>
            <button
              className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover"
              data-agent-ring-assist-action="dismiss"
              onClick={dismissRingSeat}
              type="button"
            >
              {AGENT_RING_ASSIST_PEEK_DISMISS_COPY}
            </button>
          </div>,
          peekHost,
        )
        : null}
      {/*
        Everything below is a SIBLING of the polite live region above, never a
        child: buttons inside `aria-live` are re-announced on every debounce
        settle and can move focus out from under a screen-reader user
        mid-interaction. Neither block joins `aria-describedby` — the ordered
        chain above the textarea stays byte-identical.
      */}
      {showCapabilitiesRedirect ? (
        <button
          className="focus-ring min-h-11 w-full rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover"
          data-testid="agent-run-goal-show-capabilities"
          onClick={onShowCapabilities}
          type="button"
        >
          Show What It Can Do
        </button>
      ) : null}
      {clarifierQuestions ? (
        <div
          className="grid gap-2 rounded border border-border bg-panel p-2"
          data-testid="agent-run-goal-clarifiers"
        >
          <div>
            <p className="text-[13px] font-medium text-primary">
              Add a detail?
            </p>
            <p className="mt-1 text-[11px] leading-4 text-secondary">
              {AGENT_GOAL_CHOICE_APPEND_BOUNDARY_COPY}
            </p>
          </div>
          {clarifierQuestions.map((group) => (
            <div key={group.question}>
              <p className="text-[12px] leading-4 text-secondary">
                {group.question}
              </p>
              <ul className="mt-1 flex flex-wrap gap-1">
                {group.clauses.map((clause) => {
                  const crossesCap =
                    appendClause(value, clause).length >
                    AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP;
                  const alreadyPresent = clauseAlreadyInGoal(value, clause);
                  return (
                    <li key={clause}>
                      <button
                        className="focus-ring min-h-11 rounded border border-border bg-input px-2 py-2 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                        data-clause-already-present={alreadyPresent}
                        data-clause-crosses-cap={crossesCap}
                        disabled={crossesCap || alreadyPresent}
                        onClick={() => onChange(appendClause(value, clause))}
                        type="button"
                      >
                        {clause}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          {someClauseCrossesCap ? (
            <p className="text-[11px] leading-4 text-muted">
              Disabled choices would cross the{' '}
              {AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}-character limit; shorten the
              goal to add them.
            </p>
          ) : null}
          {someClauseAlreadyPresent ? (
            <p className="text-[11px] leading-4 text-muted">
              {AGENT_GOAL_CHOICES_DISABLED_COPY}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The composer's drafting helpers — starter chips and locally stored recent
 * goals — as a collapsed disclosure the workspace renders **after** the
 * primary action.
 *
 * Placement is a product rule, not a style preference: the goal input and the
 * current next action have to reach the first screen together (the browser
 * canary asserts it at 390 × 720, the narrow drawer). Anything between them
 * pushes "Prepare Exact Preview" below the fold, so these lists sit after the
 * action and stay one click — or Enter — away.
 *
 * Nothing here grants anything: both lists only ever write draft text back
 * through `onChange`.
 *
 * AX14: when the caller also supplies the live goal `value`, a second,
 * collapsed disclosure — the region-brief picker — renders immediately after
 * this one, below the primary action by the same product rule. The picker
 * appends rather than replaces, so it cannot work without the current text;
 * an absent `value` renders no picker at all, which is a correct, shippable
 * state rather than a stub (the same contract as `onShowCapabilities`).
 */
export function GoalComposerHelpers({
  captureLocalRequestOwner,
  localRequestGoal = '',
  localRequestSource = '',
  historyStore,
  now = Date.now,
  onChange,
  onDraftSelected,
  onOpenChange,
  open,
  readOnly,
  showKeylessStarters = false,
  summaryRef,
  value,
}: {
  readonly captureLocalRequestOwner?: CaptureLocalRequestComposerOwner;
  readonly localRequestGoal?: string;
  readonly localRequestSource?: string;
  /** Omitted in tests that do not exercise the recent-goal list. */
  readonly historyStore?: GoalComposerHistoryStore;
  /** Injectable clock for relative "when" labels. */
  readonly now?: () => number;
  readonly onChange: (next: string) => void;
  /** Presentation-only handoff after a fixed draft is inserted. */
  readonly onDraftSelected?: () => void;
  /** Controlled-disclosure change handler; see `open`. */
  readonly onOpenChange?: (next: boolean) => void;
  /**
   * Controlled open state for the disclosure. The workspace supplies it so a
   * refusal's "Show What It Can Do" redirect can expand the same disclosure a
   * person can toggle by hand. When omitted,
   * this helper owns the open state and applies the same refresh behavior.
   */
  readonly open?: boolean;
  readonly readOnly: boolean;
  readonly showKeylessStarters?: boolean;
  /** Registers the disclosure summary, e.g. as a focus-handoff target. */
  readonly summaryRef?: Ref<HTMLElement>;
  /**
   * The current goal text. Supplying it mounts the region-brief picker,
   * whose rows append a saved-selection slot's canonical sentence to this
   * value; omitting it renders the helpers exactly as before AX14.
   */
  readonly value?: string;
}) {
  const [recentGoals, setRecentGoals] = useState<readonly RecentGoal[]>([]);
  const [internalOpen, setInternalOpen] = useState(false);
  const effectiveOpen = open ?? internalOpen;
  const previousOpenRef = useRef(effectiveOpen);
  const historyStoreRef = useRef(historyStore);
  historyStoreRef.current = historyStore;
  const historyReadGenerationRef = useRef(0);

  const readRecentGoals = useCallback(() => {
    const request = ++historyReadGenerationRef.current;
    if (!historyStore) {
      setRecentGoals(Object.freeze([]));
      return;
    }
    void historyStore
      .list()
      .then((result) => {
        if (
          historyReadGenerationRef.current !== request ||
          historyStoreRef.current !== historyStore
        ) return;
        // History being unavailable is never an error here: the helpers just
        // show no recent goals (and claim nothing about a first run).
        if (result.status !== 'listed') {
          setRecentGoals(Object.freeze([]));
          return;
        }
        const seen = new Set<string>();
        const recent: RecentGoal[] = [];
        for (const entry of result.entries) {
          const trimmed = entry.goalText.trim();
          if (trimmed.length === 0 || seen.has(trimmed)) continue;
          seen.add(trimmed);
          recent.push({
            endedAt: entry.endedAt,
            goalText: entry.goalText,
            id: entry.id,
            terminalStatus: entry.terminalStatus,
          });
          if (recent.length === MAX_RECENT_GOALS) break;
        }
        setRecentGoals(Object.freeze(recent));
      })
      .catch(() => {
        if (
          historyReadGenerationRef.current === request &&
          historyStoreRef.current === historyStore
        ) setRecentGoals(Object.freeze([]));
      });
  }, [historyStore]);

  useEffect(() => {
    readRecentGoals();
    return () => {
      historyReadGenerationRef.current += 1;
    };
  }, [readRecentGoals]);

  useEffect(() => {
    const wasOpen = previousOpenRef.current;
    previousOpenRef.current = effectiveOpen;
    if (effectiveOpen === wasOpen) return;
    if (effectiveOpen) {
      readRecentGoals();
    } else {
      historyReadGenerationRef.current += 1;
    }
  }, [effectiveOpen, readRecentGoals]);

  const handleOpenChange = (next: boolean) => {
    if (next === effectiveOpen) return;
    historyReadGenerationRef.current += 1;
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const keylessPlanStarters = KEYLESS_LOCAL_PLANNER_STARTERS_V1.filter(
    (starter) => starter.kind === 'reviewed-plan',
  );
  const keylessSingleEditStarters = KEYLESS_LOCAL_PLANNER_STARTERS_V1.filter(
    (starter) => starter.kind === 'single-edit',
  );
  const starterCount = showKeylessStarters
    ? KEYLESS_LOCAL_PLANNER_STARTERS_V1.length
    : DRAFT_STARTERS.length;

  return (
    <>
    <IntakeDisclosure
      className="mt-2"
      id={GOAL_HELP_DISCLOSURE_ID}
      onOpenChange={handleOpenChange}
      open={effectiveOpen}
      summaryLabel="Goal starters and recent goals"
      summaryRef={summaryRef}
      supporting={
        <>
          {starterCount} starters
          {recentGoals.length > 0 ? ` · ${recentGoals.length} recent` : ''} ·
          drafting only
        </>
      }
      testId="agent-run-goal-help"
      title="Starters & Recent Goals"
    >
      <div className="grid gap-3">
        <LocalRequestComposerEntry
          captureOwner={captureLocalRequestOwner}
          goal={localRequestGoal}
          onInserted={onDraftSelected}
          readOnly={readOnly}
          source={localRequestSource}
        />
        {showKeylessStarters ? (
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Multi-Step Plans
            </p>
            <p className="mt-1 text-[11px] leading-4 text-secondary">
              {AGENT_CREATIVE_RECIPE_DRAFT_BOUNDARY_COPY}
            </p>
            <ul className="mt-2 grid gap-1">
              {keylessPlanStarters.map((starter) => (
                <li key={starter.id}>
                  <button
                    className="focus-ring block min-h-11 w-full rounded border border-accent-muted bg-accent-surface px-2 py-2 text-left text-[12px] leading-4 text-primary hover:bg-accent-surface-strong disabled:cursor-not-allowed disabled:opacity-45"
                    data-keyless-starter-kind={starter.kind}
                    disabled={readOnly}
                    onClick={() => {
                      onChange(starter.goal);
                      onDraftSelected?.();
                    }}
                    type="button"
                  >
                    <span className="block font-medium">{starter.title}</span>
                    <span className="mt-0.5 block text-[11px] text-secondary">
                      Reviewed plan · {starter.stepCount}{' '}
                      {starter.stepCount === 1 ? 'edit' : 'edits'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <details className="mt-2 rounded border border-border bg-panel px-2">
              <summary className="focus-ring min-h-11 cursor-pointer content-center text-[11px] leading-4 text-secondary hover:text-primary">
                {keylessSingleEditStarters.length} single-edit starters
              </summary>
              <ul className="grid gap-1 pb-2">
                {keylessSingleEditStarters.map((starter) => (
                  <li key={starter.id}>
                    <button
                      className="focus-ring block min-h-11 w-full rounded border border-border bg-input px-2 py-2 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                      data-keyless-starter-kind={starter.kind}
                      disabled={readOnly}
                      onClick={() => {
                        onChange(starter.goal);
                        onDraftSelected?.();
                      }}
                      type="button"
                    >
                      {starter.title}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        ) : (
          <div>
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Starters
            </p>
            {/*
              One starter per row rather than a wrapped pill soup. At the
              workspace width the pills reflowed into ragged rows that read as
              decoration; a person scanning for a starting point needs a list.
            */}
            <ul className="mt-2 grid gap-1">
              {DRAFT_STARTERS.map((starter) => (
                <li key={starter.id}>
                  <button
                    className="focus-ring block min-h-11 w-full rounded border border-border bg-input px-2 py-2 text-left text-[12px] leading-4 text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                    disabled={readOnly}
                    onClick={() => {
                      // Drafting only: the selection carries
                      // `authorityGranted` and `executionRequested` as literal
                      // false.
                      const selection = selectAgentCapabilityStarterV1(
                        starter.id,
                      );
                      if (selection?.composerDraft) {
                        onChange(selection.composerDraft);
                        onDraftSelected?.();
                      }
                    }}
                    type="button"
                  >
                    {starter.title}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {recentGoals.length > 0 ? (
          <div className="min-w-0">
            <p className="text-[11px] uppercase tracking-wide text-muted">
              Recent Goals
            </p>
            <ul className="mt-2 grid gap-1">
              {recentGoals.map((recent) => {
                const tone = terminalStatusTone(recent.terminalStatus);
                return (
                  <li className="min-w-0" key={recent.id}>
                    <button
                      className={
                        'focus-ring block min-h-11 min-w-0 w-full rounded border px-2 py-2 text-left text-[12px] leading-4 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 ' +
                        TONE_ROW_CLASSES[tone]
                      }
                      data-run-tone={tone}
                      disabled={readOnly}
                      onClick={() => {
                        onChange(recent.goalText);
                        onDraftSelected?.();
                      }}
                      type="button"
                    >
                      <span className="block whitespace-pre-wrap [overflow-wrap:anywhere] text-primary">
                        {recent.goalText}
                      </span>
                      {/*
                        `text-secondary` for the same reason as the disclosure
                        summary: this row takes `hover:bg-hover`, where `muted`
                        measures 3.91:1 against the 4.5:1 body text needs.
                      */}
                      <span className="mt-1 block text-[11px] leading-4 text-secondary">
                        {TONE_HEADINGS[tone]} ·{' '}
                        {formatRecentRelativeTime(recent.endedAt, now())}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[11px] leading-4 text-muted">
              {AGENT_GOAL_LOCAL_STORAGE_COPY}
            </p>
          </div>
        ) : null}
      </div>
    </IntakeDisclosure>
    {/*
      AX14 — the region-brief picker, a sibling disclosure immediately after
      the starters. Rendered only when the caller supplies the live goal
      text, because its rows append to that text and must never replace it.
    */}
    {value !== undefined ? (
      <AgentRegionBriefPicker
        onChange={onChange}
        readOnly={readOnly}
        value={value}
      />
    ) : null}
    </>
  );
}

function LocalRequestComposerEntry({
  captureOwner,
  goal,
  source,
  readOnly,
  onInserted,
}: {
  readonly captureOwner?: CaptureLocalRequestComposerOwner;
  readonly goal: string;
  readonly source: string;
  readonly readOnly: boolean;
  readonly onInserted?: () => void;
}) {
  const composer = useLocalRequestComposer({ captureOwner, goal, source, readOnly, onInserted });
  const Body = composer.loaded.kind === 'ready' ? composer.loaded.Body : null;
  if (!captureOwner) return null;
  return (
    <>
      <button
        className="focus-ring min-h-11 rounded border border-border bg-input px-2 py-2 text-left text-[12px] text-primary hover:bg-hover disabled:opacity-45"
        disabled={readOnly}
        onClick={composer.open}
        type="button"
      >{LOCAL_REQUEST_COMPOSER_COPY.launch}</button>
      <p aria-atomic="true" className="text-[12px] text-secondary" role="status">
        {composer.loaded.kind === 'refused'
          ? LOCAL_REQUEST_COMPOSER_COPY[composer.loaded.reason === 'stale' ? 'staleAdmission' : 'busy']
          : null}
      </p>
      {composer.visit ? (
        <Dialog
          description={LOCAL_REQUEST_COMPOSER_COPY.description}
          onOpenChange={(open) => { if (!open) composer.close(); }}
          open
          surfaceWidthClass="w-[min(640px,calc(100vw-24px))]"
          title={LOCAL_REQUEST_COMPOSER_COPY.title}
        >
          {composer.visit.retired ? <p className="mt-2 text-[12px] text-secondary" role="status">{LOCAL_REQUEST_COMPOSER_COPY.stale}</p> : null}
          {Body ? (
            <Body originalGoal={composer.visit.goal} retired={composer.visit.retired} onUse={composer.useRequest} />
          ) : <p className="mt-2 text-[12px] text-secondary" role="status">{composer.loaded.kind === 'failed' ? LOCAL_REQUEST_COMPOSER_COPY.loadFailed : LOCAL_REQUEST_COMPOSER_COPY.loading}</p>}
          <button className="focus-ring mt-3 min-h-11 rounded border border-border px-3 py-2 text-[12px] text-primary hover:bg-hover" onClick={composer.close} type="button">{LOCAL_REQUEST_COMPOSER_COPY.cancel}</button>
        </Dialog>
      ) : null}
    </>
  );
}
