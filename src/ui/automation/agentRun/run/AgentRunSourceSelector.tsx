import type {
  AgentBrowserProviderSourceV1,
  AgentRunSourceChoiceV1,
  AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';

import { IntakeDisclosure } from '@/ui/automation/agentRun/workspace/intakeDisclosure';

/**
 * ADR 0046 copy for the two BYO-key browser sources. Deliberately the most
 * explicit sentence in this file: this is the only source that leaves the
 * device with no service of ours in between, and the only one that spends the
 * operator's own money. It names the destination company, says the key is the
 * operator's own, and repeats that review is unchanged — an option this
 * consequential should not read like the shortened keyless copy.
 */
const BROWSER_PROVIDER_OPTION_COPY_V1: Readonly<
  Record<AgentBrowserProviderSourceV1, Readonly<{ label: string; detail: string }>>
> = Object.freeze({
  'openai-browser': Object.freeze({
    label: 'OpenAI (your API key)',
    detail:
      'Sends your goal text and bounded observations directly to OpenAI, billed to the API key stored on this device. Every edit still needs your review here.',
  }),
  'gemini-browser': Object.freeze({
    label: 'Gemini (your API key)',
    detail:
      'Sends your goal text and bounded observations directly to Google, billed to the API key stored on this device. Every edit still needs your review here.',
  }),
});

/**
 * IMP15 lane E — the Agent Run turn-source selector: the deterministic local
 * planner (no provider, offline) or the Gemini provider path. This is a thin
 * renderer: defaulting lives in `resolveAgentRunSourceV1`, and the workspace
 * invalidates preview/consent whenever the effective source changes. Choosing
 * a source grants nothing — both sources feed the identical review pipeline.
 *
 * ADR 0029 follow-up: the provider option speaks for whichever transport
 * answers it — the dev loopback companion, or the hosted service. The hosted
 * variant's copy is deliberately provider-grade and honest about what crosses
 * (goal text and bounded observations, through the hosted service), never the
 * shortened keyless copy: choosing it is the operator's first sight of the
 * fact that this source leaves the device.
 */
export function AgentRunSourceSelector({
  browserProviderSources = [],
  choice,
  companionReady,
  describedById,
  disabled,
  effective,
  onChoose,
  providerVariant = 'companion',
  showCompanion,
}: {
  /**
   * ADR 0046 sources to offer, already filtered by the caller to those that are
   * both compiled into this artifact and backed by a key the operator stored.
   * Empty in every non-agentic build, which is why this renderer needs no build
   * flag of its own — an option the operator cannot use is never shown.
   */
  readonly browserProviderSources?: readonly AgentBrowserProviderSourceV1[];
  readonly choice: AgentRunSourceChoiceV1;
  readonly companionReady: boolean;
  /** Locked while a run is live: a source never changes mid-run. */
  /**
   * The element holding the standing reason this fieldset is disabled.
   *
   * `goalLocked` disables three controls; the goal field and Plan Mode already point at
   * the sentence that says why, and this was the third with no reason. Passed from the
   * caller rather than hard-coded here, because the id constant lives there.
   */
  readonly describedById?: string;
  readonly disabled: boolean;
  readonly effective: AgentRunSourceV1;
  readonly onChoose: (next: AgentRunSourceV1) => void;
  /** Which transport the provider option speaks for (ADR 0029). */
  readonly providerVariant?: 'companion' | 'hosted';
  readonly showCompanion: boolean;
}) {
  const options: readonly {
    readonly value: AgentRunSourceV1;
    readonly label: string;
    readonly detail: string;
  }[] = [
    {
      value: 'local-planner',
      label: 'Local planner',
      detail:
        'Deterministic and on-device: no network request, no account. Same review and Undo as every edit.',
    },
    providerVariant === 'hosted'
      ? {
          value: 'gemini',
          label: 'Gemini (hosted service)',
          detail: companionReady
            ? 'Sends your goal text and bounded observations to Google Gemini through the GIMPshop hosted service. Every edit still needs your review here.'
            : 'Needs the hosted Agent Run service, which is not available right now.',
        }
      : {
          value: 'gemini',
          label: 'Gemini (companion)',
          detail: companionReady
            ? 'Uses the local Gemini companion for proposals.'
            : 'Needs the local Gemini companion, which is not connected.',
        },
  ];
  const browserOptions = browserProviderSources.map((value) => ({
    value,
    ...BROWSER_PROVIDER_OPTION_COPY_V1[value],
  }));
  // The companion/hosted option is gated on its transport being reachable; the
  // BYO-key options are gated on the caller's list, so they survive `slice`.
  const visibleOptions = [
    ...(showCompanion ? options : options.slice(0, 1)),
    ...browserOptions,
  ];
  const effectiveLabel =
    visibleOptions.find((option) => option.value === effective)?.label ?? '';
  return (
    /*
      Collapsed by default so the primary action stays on the first screen at
      narrow widths (the drawer is 390 CSS px). The summary keeps the effective
      source glanceable without costing the fold; opening it is one click or
      Enter — and, since IMP30, the chevron says so.
    */
    <IntakeDisclosure
      className="mt-2"
      summaryLabel={effectiveLabel ? `Run source — ${effectiveLabel}` : 'Run source'}
      supporting={
        <span data-testid="agent-run-source-summary">{effectiveLabel}</span>
      }
      testId="agent-run-source-disclosure"
      title="Run source"
    >
      <fieldset
        aria-describedby={disabled ? describedById : undefined}
        className="grid gap-2"
        data-testid="agent-run-source-selector"
        disabled={disabled}
      >
        <legend className="sr-only">Run source</legend>
        {showCompanion && choice === 'auto' ? (
          <p className="text-[11px] leading-4 text-muted">
            {providerVariant === 'hosted'
              ? 'Chosen automatically: the local planner is used while the hosted Gemini service is unavailable.'
              : 'Chosen automatically: the local planner is used while the Gemini companion is unavailable.'}
          </p>
        ) : null}
        {visibleOptions.map((option) => (
          /*
            A selectable card, not a bare radio with a `<br>`: the chosen source
            is legible from the row's own fill, and the detail sentence wraps
            under the label instead of hanging off a line break.

            THE FILL IS THE OPERATOR'S CHOICE, NOT THE EFFECTIVE SOURCE. Until
            CR8c-wire this row read `checked={effective === option.value}`, and
            an effective source is a resolution, not an answer: with `'auto'`
            and no provider transport — the free/offline static artifact, and
            equally a companion build whose probe has not answered —
            `resolveAgentRunSourceV1` returns the local planner, so the local
            planner card rendered CHECKED before anyone had chosen anything.
            A press on an already-checked radio changes no checkedness, so it
            fires no change event, `onChoose` never ran, and `runSourceChoice`
            could never leave `'auto'`. On the static artifact, where the local
            planner is the only card, that made the explicit keyless choice
            CR8 §2.1 constraint 1 requires literally unreachable (the Guard
            never mounted); everywhere else it made the picker claim a
            selection the operator had not made.

            `'auto'` therefore checks nothing. This selector has no `auto`
            radio to check — its visible form is the "Chosen automatically…"
            sentence above, on the seats that can fall back — so the honest
            rendering of "nothing has been chosen" is an empty group, with the
            summary above still naming the source that is in fact in use. Every
            explicit choice renders exactly as it did before: `resolveAgentRun-
            SourceV1` returns a non-`'auto'` choice unchanged, so wherever the
            operator has chosen, `choice` and `effective` already agreed.
          */
          <label
            className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-accent-muted has-[:checked]:bg-active has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-55 has-[:disabled]:hover:bg-input motion-reduce:transition-none"
            key={option.value}
          >
            <input
              checked={choice === option.value}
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
