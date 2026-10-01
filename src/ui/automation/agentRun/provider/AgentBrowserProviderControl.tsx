import { useId, useState } from 'react';

import type { AgentBrowserProviderSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { projectAgentRunSpendDisclosureV1 } from '@/lib/automation/agent/run/agentRunSpendDisclosure';
import {
  MAX_PROVIDER_KEY_CHARS,
  MIN_PROVIDER_KEY_CHARS,
} from '@/lib/library/providerKeyStore';

import {
  AGENT_BROWSER_PROVIDER_KEY_AUTHORITY_COPY,
  agentBrowserProviderArmSentenceV1,
  agentBrowserProviderSpendSentenceV1,
  agentRunProviderRecipientLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { IntakeDisclosure } from '@/ui/automation/agentRun/workspace/intakeDisclosure';
import {
  PROVIDER_KEY_CONTROL_COPY,
  providerKeyRowCopy,
  providerKeySummaryCopy,
  type ProviderKeyListingStatus,
} from './providerKeyControlCopy';

/**
 * ADR 0046 — the operator's own provider keys, and the per-run gesture that
 * authorizes spending one.
 *
 * Two deliberately separate controls, because they are two different decisions:
 *
 * - **Storing a key** makes a source appear in the picker. It authorizes
 *   nothing on its own, and the copy below says so rather than leaving the
 *   operator to infer it.
 * - **Arming the run** is the consent. It is per-run, it states the ceiling it
 *   buys, and it is withdrawn whenever the source, the document, or the run
 *   changes — so it can never quietly describe a request the operator did not
 *   picture.
 *
 * This surface is presentation only. It never receives a stored key and never
 * renders one back: the field is write-only, and "stored" is the only fact it
 * is told. A key that could be read out of the DOM would be a key the page's
 * own review surface leaks.
 */
const PROVIDER_LABELS: Readonly<Record<AgentBrowserProviderSourceV1, string>> =
  Object.freeze({
    'gemini-browser': 'Google Gemini',
    'openai-browser': 'OpenAI',
  });

export function AgentBrowserProviderControl({
  armed,
  disabled,
  effectiveSource,
  maxTurns,
  onArmedChange,
  onForgetKey,
  onSaveKey,
  storedSources,
  listingStatus = 'listed',
}: {
  readonly armed: boolean;
  /** Locked while a run is live: neither key nor arming changes mid-run. */
  readonly disabled: boolean;
  /** The source this run would actually use, or null when it is not a BYO-key one. */
  readonly effectiveSource: AgentBrowserProviderSourceV1 | null;
  /** The outbound-turn ceiling this run's arming gesture would buy. */
  readonly maxTurns: number;
  readonly onArmedChange: (next: boolean) => void;
  readonly onForgetKey: (source: AgentBrowserProviderSourceV1) => void;
  readonly onSaveKey: (
    source: AgentBrowserProviderSourceV1,
    value: string,
  ) => void;
  readonly storedSources: readonly AgentBrowserProviderSourceV1[];
  /** Presentation only; callers with a fallible listing must distinguish unknown from absent. */
  readonly listingStatus?: ProviderKeyListingStatus;
}) {
  const requirementsId = useId();
  const [drafts, setDrafts] = useState<
    Partial<Record<AgentBrowserProviderSourceV1, string>>
  >({});
  const sources = Object.keys(PROVIDER_LABELS) as AgentBrowserProviderSourceV1[];
  const summary = providerKeySummaryCopy(storedSources.length, listingStatus);
  return (
    <IntakeDisclosure
      className="mt-2"
      summaryLabel={`${PROVIDER_KEY_CONTROL_COPY.title} — ${summary}`}
      supporting={
        <span data-testid="agent-browser-provider-summary">
          {summary}
        </span>
      }
      testId="agent-browser-provider-disclosure"
      title={PROVIDER_KEY_CONTROL_COPY.title}
    >
      <div className="grid gap-2">
        <p className="text-[11px] leading-4 text-muted">
          {AGENT_BROWSER_PROVIDER_KEY_AUTHORITY_COPY}
        </p>
        <p className="text-[11px] leading-4 text-secondary" id={requirementsId}>
          {PROVIDER_KEY_CONTROL_COPY.requirements}
        </p>
        {sources.map((source) => {
          const stored = storedSources.includes(source);
          return (
            <div
              className="rounded border border-border bg-input p-2"
              key={source}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-primary">
                  {PROVIDER_LABELS[source]}
                </span>
                <span
                  className="text-[11px] text-secondary"
                  data-testid={`agent-browser-provider-state-${source}`}
                >
                  {providerKeyRowCopy(stored, listingStatus)}
                </span>
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  aria-describedby={requirementsId}
                  aria-label={PROVIDER_KEY_CONTROL_COPY.keyLabel(PROVIDER_LABELS[source])}
                  autoComplete="off"
                  className="focus-ring min-h-11 min-w-0 flex-1 rounded border border-border bg-panel px-2 text-[12px] text-primary"
                  data-testid={`agent-browser-provider-key-${source}`}
                  disabled={disabled}
                  maxLength={MAX_PROVIDER_KEY_CHARS}
                  onChange={(event) => {
                    setDrafts((previous) => ({
                      ...previous,
                      [source]: event.target.value,
                    }));
                  }}
                  placeholder={stored ? PROVIDER_KEY_CONTROL_COPY.replaceKey : PROVIDER_KEY_CONTROL_COPY.pasteKey}
                  // A password field, not a text field: this value is a
                  // credential, and it must not be shoulder-readable or land in
                  // a screenshot attached to a bug report.
                  type="password"
                  value={drafts[source] ?? ''}
                />
                <button
                  aria-describedby={requirementsId}
                  aria-label={PROVIDER_KEY_CONTROL_COPY.saveLabel(PROVIDER_LABELS[source])}
                  className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                  data-testid={`agent-browser-provider-save-${source}`}
                  disabled={
                    disabled ||
                    (drafts[source] ?? '').trim().length < MIN_PROVIDER_KEY_CHARS
                  }
                  onClick={() => {
                    onSaveKey(source, (drafts[source] ?? '').trim());
                    setDrafts((previous) => ({ ...previous, [source]: '' }));
                  }}
                  type="button"
                >
                  {PROVIDER_KEY_CONTROL_COPY.save}
                </button>
                {stored ? (
                  <button
                    aria-label={PROVIDER_KEY_CONTROL_COPY.forgetLabel(PROVIDER_LABELS[source])}
                    className="focus-ring min-h-11 rounded border border-border bg-panel px-2 text-[12px] text-primary hover:bg-hover disabled:opacity-45"
                    data-testid={`agent-browser-provider-forget-${source}`}
                    disabled={disabled}
                    onClick={() => onForgetKey(source)}
                    type="button"
                  >
                    {PROVIDER_KEY_CONTROL_COPY.forget}
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
        {effectiveSource === null ? null : (
          <>
            <label
              className="flex min-h-11 cursor-pointer items-start gap-2 rounded border border-border bg-input p-2 text-[12px] leading-4 text-primary has-[:checked]:border-accent-muted has-[:checked]:bg-active"
              data-testid="agent-browser-provider-arm"
            >
              <input
                checked={armed}
                className="focus-ring mt-1 shrink-0"
                data-testid="agent-browser-provider-arm-input"
                disabled={disabled}
                onChange={(event) => onArmedChange(event.target.checked)}
                type="checkbox"
              />
              <span className="min-w-0">
                {agentBrowserProviderArmSentenceV1(
                  PROVIDER_LABELS[effectiveSource],
                  maxTurns,
                )}
              </span>
            </label>
            {/*
             * AX8 — what the arming gesture buys, in the unit the operator is
             * metered in. A turn is this harness's unit; a settled request is
             * the provider's. The ceiling and the recipient both derive from
             * the modules that own them (the recipient via the shared ADR 0046
             * label, never the file-local picker map), so neither can drift
             * wrong here silently. Counts only — the app cannot see what the
             * provider charges, and this sentence says so instead of guessing.
             */}
            {(() => {
              const spend = projectAgentRunSpendDisclosureV1({ maxTurns });
              const recipient = agentRunProviderRecipientLabelV1(effectiveSource);
              return (
                <p
                  className="rounded border border-border bg-input p-2 text-[11px] leading-4 text-secondary"
                  data-testid="agent-browser-provider-spend"
                >
                  {agentBrowserProviderSpendSentenceV1({
                    ...spend,
                    recipientLabel: recipient,
                  })}
                </p>
              );
            })()}
          </>
        )}
      </div>
    </IntakeDisclosure>
  );
}
