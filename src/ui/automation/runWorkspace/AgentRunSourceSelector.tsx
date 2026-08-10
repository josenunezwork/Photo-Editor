import type {
  AgentRunSourceChoiceV1,
  AgentRunSourceV1,
} from "@/lib/automation/agent/agentLocalPlanner";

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
    <details
      className="mt-2 overflow-hidden rounded border border-border bg-panel"
      data-testid="agent-run-source-disclosure"
    >
      {/*
        Collapsed by default so the primary action stays on the first screen at
        narrow widths (the drawer is 390 CSS px). The summary keeps the
        effective source glanceable without costing the fold; opening it is one
        click or Enter.
      */}
      <summary
        aria-label="Run source"
        className="focus-ring flex min-h-11 cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-[11px] text-secondary hover:bg-hover"
      >
        <span className="min-w-0">
          <span className="block font-medium text-primary">Run source</span>
          <span
            className="block truncate text-[10px] text-muted"
            data-testid="agent-run-source-summary"
          >
            {effectiveLabel}
          </span>
        </span>
      </summary>
    <fieldset
      className="border-t border-border p-2"
      data-testid="agent-run-source-selector"
      disabled={disabled}
    >
      <legend className="sr-only">Run source</legend>
      {showCompanion && choice === "auto" ? (
        <p className="mb-1 text-[10px] leading-4 text-muted">
          Chosen automatically: the local planner is used while the Gemini
          companion is unavailable.
        </p>
      ) : null}
      {visibleOptions.map((option) => (
        <label
          className="flex min-h-11 items-start gap-2 rounded p-1 text-[11px] leading-4 text-primary hover:bg-hover has-[:disabled]:hover:bg-transparent"
          key={option.value}
        >
          <input
            checked={effective === option.value}
            className="focus-ring mt-0.5 shrink-0"
            data-testid={`agent-run-source-${option.value}`}
            name="agent-run-source"
            onChange={() => onChoose(option.value)}
            type="radio"
            value={option.value}
          />
          <span>
            <span className="font-medium">{option.label}</span>
            <br />
            <span className="text-muted">{option.detail}</span>
          </span>
        </label>
      ))}
    </fieldset>
    </details>
  );
}
