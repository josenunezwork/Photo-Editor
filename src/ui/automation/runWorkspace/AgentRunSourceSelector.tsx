import type {
  AgentRunSourceChoiceV1,
  AgentRunSourceV1,
} from "@/lib/automation/agent/agentLocalPlanner";

import { IntakeDisclosure } from "./intakeDisclosure";

/**
 * IMP15 lane E — the Agent Run turn-source selector: the deterministic local
 * planner (no provider, offline) or the Gemini companion. This is a thin
 * renderer: defaulting lives in `resolveAgentRunSourceV1`, and the workspace
 * invalidates preview/consent whenever the effective source changes. Choosing
 * a source grants nothing — both sources feed the identical review pipeline.
 */
export function AgentRunSourceSelector({
  choice,
  companionReady,
  disabled,
  effective,
  onChoose,
  showCompanion,
}: {
  readonly choice: AgentRunSourceChoiceV1;
  readonly companionReady: boolean;
  /** Locked while a run is live: a source never changes mid-run. */
  readonly disabled: boolean;
  readonly effective: AgentRunSourceV1;
  readonly onChoose: (next: AgentRunSourceV1) => void;
  readonly showCompanion: boolean;
}) {
  const options: readonly {
    readonly value: AgentRunSourceV1;
    readonly label: string;
    readonly detail: string;
  }[] = [
    {
      value: "local-planner",
      label: "Local planner",
      detail:
        "Deterministic and on-device: no network request, no account. Same review and Undo as every edit.",
    },
    {
      value: "gemini",
      label: "Gemini (companion)",
      detail: companionReady
        ? "Uses the local Gemini companion for proposals."
        : "Needs the local Gemini companion, which is not connected.",
    },
  ];
  const visibleOptions = showCompanion ? options : options.slice(0, 1);
  const effectiveLabel =
    options.find((option) => option.value === effective)?.label ?? "";
  return (
    /*
      Collapsed by default so the primary action stays on the first screen at
      narrow widths (the drawer is 390 CSS px). The summary keeps the effective
      source glanceable without costing the fold; opening it is one click or
      Enter — and, since IMP30, the chevron says so.
    */
    <IntakeDisclosure
      className="mt-2"
      summaryLabel="Run source"
      supporting={
        <span data-testid="agent-run-source-summary">{effectiveLabel}</span>
      }
      testId="agent-run-source-disclosure"
      title="Run source"
    >
      <fieldset
        className="grid gap-2"
        data-testid="agent-run-source-selector"
        disabled={disabled}
      >
        <legend className="sr-only">Run source</legend>
        {showCompanion && choice === "auto" ? (
          <p className="text-[11px] leading-4 text-muted">
            Chosen automatically: the local planner is used while the Gemini
            companion is unavailable.
          </p>
        ) : null}
        {visibleOptions.map((option) => (
          /*
            A selectable card, not a bare radio with a `<br>`: the chosen source
            is legible from the row's own fill, and the detail sentence wraps
            under the label instead of hanging off a line break.
          */
          <label
            className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-accent-muted has-[:checked]:bg-active has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55 has-[:disabled]:hover:bg-input motion-reduce:transition-none"
            key={option.value}
          >
            <input
              checked={effective === option.value}
              className="focus-ring mt-1 shrink-0"
              data-testid={`agent-run-source-${option.value}`}
              name="agent-run-source"
              onChange={() => onChoose(option.value)}
              type="radio"
              value={option.value}
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium">
                {option.label}
              </span>
              <span className="mt-1 block text-[12px] leading-4 text-secondary">
                {option.detail}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
    </IntakeDisclosure>
  );
}
