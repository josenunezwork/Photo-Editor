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
}: {
  readonly choice: AgentRunSourceChoiceV1;
  readonly companionReady: boolean;
  /** Locked while a run is live: a source never changes mid-run. */
  readonly disabled: boolean;
  readonly effective: AgentRunSourceV1;
  readonly onChoose: (next: AgentRunSourceV1) => void;
}) {
  const options: readonly {
    readonly value: AgentRunSourceV1;
    readonly label: string;
    readonly detail: string;
  }[] = [
    {
      value: "local-planner",
      label: "Local planner (no provider, offline)",
      detail:
        "Deterministic and on-device: no network request, no credential. Same budgets, consent, and review as Gemini.",
    },
    {
      value: "gemini",
      label: "Gemini (companion)",
      detail: companionReady
        ? "Uses the local Gemini companion for proposals."
        : "Needs the local Gemini companion, which is not connected.",
    },
  ];
  return (
    <fieldset
      className="mt-2 rounded border border-border bg-panel p-2"
      data-testid="agent-run-source-selector"
      disabled={disabled}
    >
      <legend className="px-1 text-[11px] font-medium text-primary">
        Run source
      </legend>
      {choice === "auto" ? (
        <p className="mb-1 text-[10px] leading-4 text-muted">
          Chosen automatically: the local planner is used while the Gemini
          companion is unavailable.
        </p>
      ) : null}
      {options.map((option) => (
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
  );
}
