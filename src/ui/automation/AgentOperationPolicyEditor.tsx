import { useEffect, useMemo, useState } from "react";

import { AGENT_CAPABILITY_CATALOG_V1 } from "@/lib/automation/agent/agentCapabilityCatalog";
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from "@/lib/automation/agent/agentOperationAllowlist";
import {
  agentOperationPolicyLooseningsV1,
  agentOperationPolicySummaryV1,
  createDefaultAgentOperationPolicyV1,
  parseAgentOperationPolicyDocumentTextV1,
  serializeAgentOperationPolicyDocumentV1,
  setAgentOperationPolicyClassV1,
  type AgentOperationPolicyRefusalCodeV1,
  type AgentOperationPolicyResolutionV1,
  type AgentOperationPolicyStateV1,
  type AgentOperationPolicyV1,
} from "@/lib/automation/agent/agentOperationPolicy";
import type { AgentOperationPolicyWriteResultV1 } from "@/lib/automation/agent/agentOperationPolicyStore";
import { Dialog, ToggleGroup } from "@/ui/primitives";

import { INTENT_LABELS, INTENT_ORDER } from "./AgentCapabilityBrowser";

/**
 * ADR 0014 tighten-only agent operation policy editor.
 *
 * A thin renderer over already-resolved props: it holds a draft policy and
 * calls back, and it never reads or writes storage itself. Every value it can
 * set moves a class toward MORE review — “Allow” is the catalog default and
 * means no policy opinion, never a grant.
 */
export interface AgentOperationPolicyEditorProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** The current load result, degraded states included. */
  readonly resolution: AgentOperationPolicyResolutionV1;
  /** Persists one explicit human edit and returns a coded write result. */
  readonly onChange: (policy: AgentOperationPolicyV1) => AgentOperationPolicyWriteResultV1;
  /** Removes the stored document entirely, so “no policy” stays literally absent. */
  readonly onReset: () => AgentOperationPolicyWriteResultV1;
}

const STATE_ITEMS = Object.freeze([
  { label: "Allow", value: "allow" },
  { label: "Ask", value: "ask" },
  { label: "Block", value: "block" },
]);

export const AGENT_OPERATION_POLICY_STATE_HINTS_V1: Readonly<
  Record<AgentOperationPolicyStateV1, string>
> = Object.freeze({
  allow: "no policy opinion — this class is reviewed exactly as it would be with no policy",
  ask: "always review this class before it runs, even when a session grant would defer it",
  block: "refuse this class before a review card is ever created",
});

export const AGENT_OPERATION_POLICY_REFUSAL_COPY_V1: Readonly<
  Record<AgentOperationPolicyRefusalCodeV1, string>
> = Object.freeze({
  "policy-malformed": "The stored policy could not be read.",
  "policy-version-unsupported": "The stored policy uses an unsupported version.",
  "policy-unknown-class": "The stored policy names an operation this build does not have.",
  "policy-unknown-state": "The stored policy uses a setting this build does not have.",
  "policy-document-too-large": "The stored policy is larger than this build accepts.",
  "policy-document-checksum-mismatch": "The stored policy failed its integrity check.",
  "policy-storage-unavailable": "This browser is not letting GIMPshop Web store a policy.",
});

const WRITE_FAILURE_COPY_V1: Readonly<
  Record<"policy-storage-unavailable" | "policy-storage-write-failed", string>
> = Object.freeze({
  "policy-storage-unavailable":
    "This browser is not letting GIMPshop Web store a policy, so this change applies to the current session only.",
  "policy-storage-write-failed":
    "The policy could not be saved, so this change applies to the current session only.",
});

const CLASS_TITLES: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(AGENT_CAPABILITY_CATALOG_V1.map((item) => [item.id, item.title])),
);

const CLASSES_BY_INTENT = Object.freeze(
  INTENT_ORDER.map((intent) =>
    Object.freeze({
      intent,
      ids: Object.freeze(
        AGENT_CAPABILITY_CATALOG_V1.filter(
          (item) => item.intent === intent && AGENT_OPERATION_CLASS_IDS_V1.includes(item.id as AgentOperationClassV1),
        ).map((item) => item.id as AgentOperationClassV1),
      ),
    }),
  ),
);

export function AgentOperationPolicyEditor({
  onChange,
  onOpenChange,
  onReset,
  open,
  resolution,
}: AgentOperationPolicyEditorProps) {
  const stored = resolution.status === "ready" ? resolution.policy : null;
  const [draft, setDraft] = useState<AgentOperationPolicyV1>(
    () => stored ?? createDefaultAgentOperationPolicyV1(),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [transferText, setTransferText] = useState("");
  const [transferNotice, setTransferNotice] = useState<string | null>(null);
  const [pendingImport, setPendingImport] = useState<AgentOperationPolicyV1 | null>(null);

  // A degraded read has no policy object, so the editor opens on catalog
  // defaults; the operator's next explicit save is what replaces the
  // unreadable value on disk. Reading never rewrites it.
  useEffect(() => {
    setDraft(stored ?? createDefaultAgentOperationPolicyV1());
    setPendingImport(null);
    setTransferNotice(null);
  }, [stored]);

  const summary = useMemo(() => agentOperationPolicySummaryV1(draft), [draft]);
  const loosenings = useMemo(
    () => (pendingImport ? agentOperationPolicyLooseningsV1(draft, pendingImport) : []),
    [draft, pendingImport],
  );

  const apply = (next: AgentOperationPolicyV1) => {
    setDraft(next);
    const result = onChange(next);
    setNotice(result.ok ? null : WRITE_FAILURE_COPY_V1[result.code]);
  };

  const setClass = (operationClass: AgentOperationClassV1, value: string) => {
    const edited = setAgentOperationPolicyClassV1(draft, operationClass, value);
    if (!edited.ok) {
      setNotice("That setting was not recognized, so nothing changed.");
      return;
    }
    apply(edited.policy);
  };

  const resetToDefaults = () => {
    const defaults = createDefaultAgentOperationPolicyV1();
    setDraft(defaults);
    setPendingImport(null);
    setTransferNotice(null);
    const result = onReset();
    setNotice(result.ok ? null : WRITE_FAILURE_COPY_V1[result.code]);
  };

  const exportPolicy = () => {
    const text = serializeAgentOperationPolicyDocumentV1(draft);
    setTransferText(text);
    setTransferNotice(
      "Your policy is in the box below. Copy it to move it to another browser.",
    );
    // Best effort only: a browser without clipboard access still gets the
    // text in the box below, which is the actual export path.
    const clipboard: Clipboard | undefined = navigator.clipboard;
    if (typeof clipboard?.writeText === "function") {
      void clipboard.writeText(text).catch(() => undefined);
    }
  };

  const stageImport = () => {
    const parsed = parseAgentOperationPolicyDocumentTextV1(transferText);
    if (!parsed.ok) {
      setPendingImport(null);
      setTransferNotice(
        AGENT_OPERATION_POLICY_REFUSAL_COPY_V1[parsed.code] + " Nothing was changed.",
      );
      return;
    }
    setTransferNotice(null);
    setPendingImport(parsed.policy);
  };

  const confirmImport = () => {
    if (!pendingImport) return;
    const next = pendingImport;
    setPendingImport(null);
    setTransferNotice("The policy from the box below is now active.");
    apply(next);
  };

  return (
    <Dialog
      description="Choose how much review each kind of agent operation needs in this browser. Every setting here adds review; it never grants anything."
      onOpenChange={onOpenChange}
      open={open}
      surfaceWidthClass="w-[min(640px,calc(100vw-24px))]"
      title="Agent Operation Policy"
    >
      <div className="space-y-3" data-testid="agent-operation-policy-editor">
        {resolution.status === "unreadable" ? (
          <p
            className="rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1.5 text-[11px] leading-4 text-primary"
            data-testid="agent-operation-policy-degraded"
            role="alert"
          >
            {AGENT_OPERATION_POLICY_REFUSAL_COPY_V1[resolution.code]} Until it is repaired or
            reset, every operation is reviewed before it runs and nothing is blocked. The stored
            value was left untouched (code: {resolution.code}).
          </p>
        ) : null}
        {notice ? (
          <p
            className="rounded border border-yellow-400/35 bg-yellow-400/10 px-2 py-1.5 text-[11px] leading-4 text-primary"
            role="alert"
          >
            {notice}
          </p>
        ) : null}
        <p className="text-[11px] leading-4 text-secondary">
          Your policy tightens {summary.tightenedCount} of {summary.totalCount} classes ·{" "}
          {summary.askCount} always ask · {summary.blockCount} blocked.
        </p>
        <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {CLASSES_BY_INTENT.map((group) =>
            group.ids.length === 0 ? null : (
              <section
                aria-labelledby={`agent-operation-policy-group-${group.intent}`}
                key={group.intent}
              >
                <h3
                  className="mb-1 text-[11px] font-medium text-secondary"
                  id={`agent-operation-policy-group-${group.intent}`}
                >
                  {INTENT_LABELS[group.intent]}
                </h3>
                <div className="space-y-1">
                  {group.ids.map((id) => (
                    <div
                      className="flex items-center justify-between gap-2 rounded border border-border bg-input px-2 py-1"
                      data-agent-operation-policy-class={id}
                      key={id}
                    >
                      <span className="min-w-0 text-[11px] leading-4 text-primary">
                        {CLASS_TITLES[id] ?? id}
                      </span>
                      <ToggleGroup
                        items={STATE_ITEMS.map((item) => ({
                          ariaLabel: `${CLASS_TITLES[id] ?? id}: ${item.label}`,
                          label: item.label,
                          tooltip:
                            AGENT_OPERATION_POLICY_STATE_HINTS_V1[
                              item.value as AgentOperationPolicyStateV1
                            ],
                          value: item.value,
                        }))}
                        label={`Review policy for ${CLASS_TITLES[id] ?? id}`}
                        onValueChange={(value) => setClass(id, value)}
                        value={draft.classes[id]}
                      />
                    </div>
                  ))}
                </div>
              </section>
            ),
          )}
        </div>
        <section
          aria-labelledby="agent-operation-policy-transfer"
          className="rounded border border-border bg-panel p-2"
        >
          <h3
            className="text-[11px] font-medium text-primary"
            id="agent-operation-policy-transfer"
          >
            Move This Policy
          </h3>
          <p className="mt-1 text-[10px] leading-4 text-muted">
            The exported text is 21 settings and a checksum. It carries no goal text, no file
            names, and no run data, and it never leaves this device on its own.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover"
              onClick={exportPolicy}
              type="button"
            >
              Copy Policy
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover"
              onClick={stageImport}
              type="button"
            >
              Review Pasted Policy
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover"
              onClick={resetToDefaults}
              type="button"
            >
              Reset to Catalog Defaults
            </button>
          </div>
          <label className="mt-2 block text-[10px] leading-4 text-muted">
            Policy text
            <textarea
              className="focus-ring mt-1 h-20 w-full rounded border border-border bg-input p-2 text-[11px] text-primary"
              onChange={(event) => setTransferText(event.target.value)}
              placeholder="Paste an exported policy here"
              spellCheck={false}
              value={transferText}
            />
          </label>
          {transferNotice ? (
            <p aria-live="polite" className="mt-1 text-[10px] leading-4 text-secondary">
              {transferNotice}
            </p>
          ) : null}
          {pendingImport ? (
            <div
              aria-labelledby="agent-operation-policy-import-confirm"
              className="mt-2 rounded border border-yellow-400/35 bg-yellow-400/10 p-2"
              data-testid="agent-operation-policy-import-confirm"
              role="group"
            >
              <p
                className="text-[11px] font-medium leading-4 text-primary"
                id="agent-operation-policy-import-confirm"
              >
                Replace Your Policy?
              </p>
              <p className="mt-1 text-[10px] leading-4 text-primary">
                {loosenings.length === 0
                  ? "This policy asks for the same review or more on every class."
                  : `This policy asks for less review on ${loosenings.length} class${loosenings.length === 1 ? "" : "es"}:`}
              </p>
              {loosenings.length > 0 ? (
                <ul className="mt-1 list-disc pl-4 text-[10px] leading-4 text-primary">
                  {loosenings.map((id) => (
                    <li data-agent-operation-policy-loosened={id} key={id}>
                      {CLASS_TITLES[id] ?? id}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-2 flex gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-accent bg-accent-muted px-3 text-[11px] text-primary hover:bg-hover"
                  onClick={confirmImport}
                  type="button"
                >
                  Replace Policy
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[11px] text-primary hover:bg-hover"
                  onClick={() => setPendingImport(null)}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </Dialog>
  );
}
