import { useEffect, useMemo, useRef, useState, type Ref } from "react";

import {
  AGENT_CAPABILITY_STARTERS_V1,
  selectAgentCapabilityStarterV1,
  type AgentCapabilityStarterV1,
} from "@/lib/automation/agent/agentCapabilityStarters";
import { KEYLESS_LOCAL_PLANNER_STARTERS_V1 } from "./keylessLocalPlannerPresentation";
import {
  AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP,
  inspectAgentGoalPreflightV1,
  type AgentGoalPreflightV1,
} from "@/lib/automation/agent/agentGoalPreflight";
import type { AgentRunHistoryStore } from "@/lib/automation/agent/agentRunHistoryStore";
import type { AgentRunContinuationSeedV1 } from "@/lib/automation/agent/agentRunContinuation";
import { formatRecentRelativeTime } from "@/lib/library/recentAssetView";
import {
  TONE_HEADINGS,
  TONE_ROW_CLASSES,
  terminalStatusTone,
} from "../AgentRunHistoryPanel";
import { RunContinuationSummary } from "./RunContinuationCard";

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
 * - **recent goals** are read from the existing local-only IndexedDB run
 *   history (`agentRunHistoryStore.ts`), where the user's goal text is already
 *   retained. Nothing new is stored here and no second delete path is added —
 *   deleting stays in Run History, and the note beside the list says so;
 * - the **character counter** warns at the existing goal cap. It never
 *   rewrites or truncates what the user typed.
 *
 * The component owns no run state. Submitting, disabling, and consent
 * teardown all remain the workspace's, reached through props.
 */

/** The read surface the recent-goal list needs; tests inject a fake. */
export type GoalComposerHistoryStore = Pick<AgentRunHistoryStore, "list">;

export interface GoalComposerProps {
  readonly value: string;
  /** The workspace's own goal handler, including its consent teardown. */
  readonly onChange: (next: string) => void;
  /** The workspace's primary action, invoked only when `canSubmit`. */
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
  /** Dismissing continuation context leaves the current editable goal intact. */
  readonly onDismissContinuationSeed?: () => void;
}

/** Recent goals shown; enough to recognize one, few enough to scan. */
const MAX_RECENT_GOALS = 4;
const DEFAULT_PREFLIGHT_DEBOUNCE_MS = 250;
/** Goal prefix length in the recent list, matching the history panel. */
const MAX_RECENT_GOAL_CHARS = 80;

/** Badge tone per verdict. Closed over the admissibility union. */
const VERDICT_CLASSES: Readonly<
  Record<AgentGoalPreflightV1["admissibility"], string>
> = Object.freeze({
  "likely-supported": "border-border bg-panel text-secondary",
  "needs-human-step": "border-yellow-400/30 bg-yellow-400/10 text-yellow-100",
  "outside-agent-run": "border-yellow-400/30 bg-yellow-400/10 text-yellow-100",
  "too-vague": "border-border bg-panel text-muted",
  "unsafe-shape": "border-danger/60 bg-danger/10 text-primary",
});

/** Availability wording for a matched capability row. */
const AVAILABILITY_LABELS: Readonly<
  Record<AgentGoalPreflightV1["matches"][number]["availability"], string>
> = Object.freeze({
  "agent-run": "Agent Run",
  "reviewed-local": "Local review",
  "manual-only": "Manual",
});

/** Starters whose fixed draft text can fill the composer in one click. */
const DRAFT_STARTERS: readonly AgentCapabilityStarterV1[] = Object.freeze(
  AGENT_CAPABILITY_STARTERS_V1.filter((starter) => Boolean(starter.goal)),
);

interface RecentGoal {
  readonly id: string;
  readonly goalText: string;
  readonly prefix: string;
  readonly endedAt: number;
  readonly terminalStatus: string;
}

function goalPrefix(goalText: string): string {
  const trimmed = goalText.trim();
  if (trimmed.length <= MAX_RECENT_GOAL_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_RECENT_GOAL_CHARS - 1).trimEnd()}…`;
}

export function GoalComposer({
  canSubmit,
  describedById,
  onChange,
  continuationSeed = null,
  onDismissContinuationSeed,
  onSubmit,
  preflightDebounceMs = DEFAULT_PREFLIGHT_DEBOUNCE_MS,
  readOnly,
  textareaRef,
  value,
}: GoalComposerProps) {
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
    () => inspectAgentGoalPreflightV1(settledGoal),
    [settledGoal],
  );
  const showPreflight = settledGoal.trim().length > 0;
  const atCap = value.length >= AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP;

  return (
    <div data-testid="agent-run-goal-composer">
      {continuationSeed ? (
        <section className="mb-2 rounded border border-border bg-panel-raised p-2" data-testid="agent-run-continuation-seed">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-primary">Continuing from your last run</p>
              <p className="mt-0.5 text-[10px] leading-4 text-muted">This is a new run with a fresh budget. Its goal is editable, and you will review a new exact preview and consent again.</p>
            </div>
            <button aria-label="Dismiss continuation details" className="focus-ring min-h-11 shrink-0 rounded border border-border px-2 text-[11px] text-secondary hover:bg-hover" onClick={onDismissContinuationSeed} type="button">Dismiss</button>
          </div>
          <RunContinuationSummary seed={continuationSeed} />
        </section>
      ) : null}
      <label className="sr-only" htmlFor="agent-run-goal">
        Agent Run goal
      </label>
      <textarea
        aria-describedby={describedById}
        aria-label="Agent Run goal"
        aria-readonly={readOnly}
        className="mt-1 h-20 w-full resize-none rounded border border-border bg-panel p-2 text-[12px] leading-4 text-primary outline-none focus-ring placeholder:text-muted read-only:cursor-text read-only:opacity-75"
        id="agent-run-goal"
        maxLength={AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
          // Matches the workspace's primary action exactly: when that action
          // is unavailable, this shortcut is too.
          event.preventDefault();
          if (canSubmit) onSubmit();
        }}
        placeholder="Describe the outcome you want"
        readOnly={readOnly}
        ref={textareaRef}
        value={value}
      />
      <p className="numeric mt-1 text-right text-[10px] leading-4 text-muted">
        <span data-testid="agent-run-goal-counter">
          {value.length}/{AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP}
        </span>
      </p>
      {atCap ? (
        <p
          className="mt-1 rounded border border-yellow-400/30 bg-yellow-400/10 px-2 py-1 text-[11px] leading-4 text-yellow-100"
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
              "mt-1 rounded border px-2 py-1.5 text-[11px] leading-4 " +
              VERDICT_CLASSES[preflight.admissibility]
            }
            data-preflight-verdict={preflight.admissibility}
          >
            <p className="font-medium text-primary">{preflight.label}</p>
            <p className="mt-0.5">{preflight.guidance}</p>
            {preflight.matches.length > 0 ? (
              <ul className="mt-1 flex flex-wrap gap-1">
                {preflight.matches.map((match) => (
                  <li
                    className={
                      "rounded border border-border px-1.5 py-0.5 text-[10px] " +
                      (match.capabilityId === preflight.decidingCapabilityId
                        ? "text-primary"
                        : "text-muted")
                    }
                    key={match.capabilityId}
                  >
                    {match.label} · {AVAILABILITY_LABELS[match.availability]}
                  </li>
                ))}
              </ul>
            ) : null}
            {preflight.truncatedForAnalysis ? (
              <p className="mt-1 text-[10px] text-muted">
                Only the first {AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP} characters
                were checked. Your goal text is unchanged.
              </p>
            ) : null}
            {preflight.suggestedStarters.length > 0 ? (
              <p className="mt-1 text-[10px] text-muted">
                Try one of the starters below.
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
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
 */
export function GoalComposerHelpers({
  historyStore,
  now = Date.now,
  onChange,
  readOnly,
  showKeylessStarters = false,
}: {
  /** Omitted in tests that do not exercise the recent-goal list. */
  readonly historyStore?: GoalComposerHistoryStore;
  /** Injectable clock for relative "when" labels. */
  readonly now?: () => number;
  readonly onChange: (next: string) => void;
  readonly readOnly: boolean;
  readonly showKeylessStarters?: boolean;
}) {
  const [recentGoals, setRecentGoals] = useState<readonly RecentGoal[]>([]);

  useEffect(() => {
    if (!historyStore) return undefined;
    let cancelled = false;
    void historyStore
      .list()
      .then((result) => {
        // History being unavailable is never an error here: the helpers just
        // show no recent goals.
        if (cancelled || result.status !== "listed") return;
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
            prefix: goalPrefix(entry.goalText),
            terminalStatus: entry.terminalStatus,
          });
          if (recent.length === MAX_RECENT_GOALS) break;
        }
        setRecentGoals(Object.freeze(recent));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [historyStore]);

  return (
      <details
        className="mt-2 overflow-hidden rounded border border-border bg-panel"
        data-testid="agent-run-goal-help"
      >
        <summary
          aria-label="Goal starters and recent goals"
          className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-[11px] text-secondary hover:bg-hover"
        >
          <span className="min-w-0">
            <span className="block font-medium text-primary">
              Starters &amp; Recent Goals
            </span>
            <span className="block truncate text-[10px] text-muted">
              {(showKeylessStarters ? KEYLESS_LOCAL_PLANNER_STARTERS_V1 : DRAFT_STARTERS).length} starters
              {recentGoals.length > 0
                ? ` · ${recentGoals.length} recent`
                : ""}{" "}
              · drafting only
            </span>
          </span>
        </summary>
        <div className="border-t border-border p-2">
      <div>
        <p className="text-[10px] uppercase tracking-wide text-muted">
          Starters
        </p>
        <ul className="mt-1 flex flex-wrap gap-1">
          {(showKeylessStarters ? KEYLESS_LOCAL_PLANNER_STARTERS_V1 : DRAFT_STARTERS).map((starter) => (
            <li key={starter.id}>
              <button
                className="focus-ring min-h-11 rounded border border-border px-2 text-[11px] text-primary hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45"
                disabled={readOnly}
                onClick={() => {
                  // Drafting only: the selection carries `authorityGranted`
                  // and `executionRequested` as literal false.
                  if (showKeylessStarters && typeof starter.goal === "string")
                    onChange(starter.goal);
                  else {
                    const selection = selectAgentCapabilityStarterV1(starter.id);
                    if (selection?.composerDraft) onChange(selection.composerDraft);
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
      {recentGoals.length > 0 ? (
        <div className="mt-2">
          <p className="text-[10px] uppercase tracking-wide text-muted">
            Recent Goals
          </p>
          <ul className="mt-1 grid gap-1">
            {recentGoals.map((recent) => {
              const tone = terminalStatusTone(recent.terminalStatus);
              return (
                <li key={recent.id}>
                  <button
                    className={
                      "focus-ring block w-full min-h-11 rounded border px-2 py-1 text-left text-[11px] leading-4 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-45 " +
                      TONE_ROW_CLASSES[tone]
                    }
                    data-run-tone={tone}
                    disabled={readOnly}
                    onClick={() => onChange(recent.goalText)}
                    type="button"
                  >
                    <span className="block truncate text-primary">
                      {recent.prefix}
                    </span>
                    <span className="block text-[10px] text-muted">
                      {TONE_HEADINGS[tone]} ·{" "}
                      {formatRecentRelativeTime(recent.endedAt, now())}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="mt-1 text-[10px] leading-4 text-muted">
            Goals are stored on this device only. Delete them in Run History at
            the bottom of this panel.
          </p>
        </div>
      ) : null}
        </div>
      </details>
  );
}
