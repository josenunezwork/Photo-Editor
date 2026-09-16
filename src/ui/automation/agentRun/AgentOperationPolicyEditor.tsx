import { useEffect, useMemo, useRef, useState } from 'react';

import { AGENT_CAPABILITY_CATALOG_V1 } from '@/lib/automation/agent/capability/agentCapabilityCatalog';
import {
  AGENT_OPERATION_CLASS_IDS_V1,
  type AgentOperationClassV1,
} from '@/lib/automation/agent/operation/agentOperationAllowlist';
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
} from '@/lib/automation/agent/operation/agentOperationPolicy';
import type { AgentOperationPolicyWriteResultV1 } from '@/lib/automation/agent/operation/agentOperationPolicyStore';
import { AGENT_STEP_TOOL_CLASS_V1 } from '@/lib/automation/agent/capability/agentStepExplanation';
import { countNoun } from '@/lib/shell/copyFormat';
import { Dialog, ToggleGroup } from '@/ui/primitives';

import { INTENT_LABELS, INTENT_ORDER } from './AgentCapabilityBrowser';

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
  { label: 'Allow', value: 'allow' },
  { label: 'Ask', value: 'ask' },
  { label: 'Block', value: 'block' },
]);

export const AGENT_OPERATION_POLICY_STATE_HINTS_V1: Readonly<
  Record<AgentOperationPolicyStateV1, string>
> = Object.freeze({
  allow: 'No policy opinion — this class is reviewed exactly as it would be with no policy',
  ask: 'Always review this class before it runs, even when a session grant would defer it',
  block: 'Refuse this class before a review card is ever created',
});

export const AGENT_OPERATION_POLICY_REFUSAL_COPY_V1: Readonly<
  Record<AgentOperationPolicyRefusalCodeV1, string>
> = Object.freeze({
  'policy-malformed': 'The stored policy could not be read.',
  'policy-version-unsupported': 'The stored policy uses an unsupported version.',
  'policy-unknown-class': 'The stored policy names an operation this build does not have.',
  'policy-unknown-state': 'The stored policy uses a setting this build does not have.',
  'policy-document-too-large': 'The stored policy is larger than this build accepts.',
  'policy-document-checksum-mismatch': 'The stored policy failed its integrity check.',
  'policy-storage-unavailable': 'This browser is not letting GIMPshop Web store a policy.',
});

const WRITE_FAILURE_COPY_V1: Readonly<
  Record<'policy-storage-unavailable' | 'policy-storage-write-failed', string>
> = Object.freeze({
  'policy-storage-unavailable':
    'This browser is not letting GIMPshop Web store a policy, so this change applies to the current session only.',
  'policy-storage-write-failed':
    'The policy could not be saved, so this change applies to the current session only.',
});

/**
 * The same two failures reported while the stored document is unreadable. A
 * write that did not land repaired nothing, so the degraded forced-review state
 * stands and this change does not even apply to the current session; saying
 * "this session only" there would claim an effect the policy does not have.
 */
const DEGRADED_WRITE_FAILURE_COPY_V1: Readonly<
  Record<'policy-storage-unavailable' | 'policy-storage-write-failed', string>
> = Object.freeze({
  'policy-storage-unavailable':
    'This browser is not letting GIMPshop Web store a policy, so the stored policy is still unreadable and every operation is still reviewed before it runs.',
  'policy-storage-write-failed':
    'The policy could not be saved, so the stored policy is still unreadable and every operation is still reviewed before it runs.',
});

/**
 * The classes an agent tool can actually produce, read from the exhaustive
 * tool→class map the run loop itself indexes. The catalog vocabulary is 21
 * classes; the tool surface reaches fewer, and a row that says Block on a class
 * nothing can propose must not read as an enforcement that is doing work.
 */
const AGENT_PROPOSABLE_CLASSES_V1: ReadonlySet<AgentOperationClassV1> = new Set(
  Object.values(AGENT_STEP_TOOL_CLASS_V1).filter(
    (value): value is AgentOperationClassV1 => value !== null,
  ),
);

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

/** The id the policy textarea points its description / error message at. */
export const POLICY_TRANSFER_NOTICE_ID = 'agent-operation-policy-transfer-notice';

/**
 * The one line beneath the policy box, tagged with what it is.
 *
 * `refused` means the pasted text would not parse and nothing changed — an
 * error belonging to the field. `result` is an ordinary outcome ("your policy
 * is in the box below"). They render identically and are announced very
 * differently, which is the whole point of distinguishing them.
 */
type PolicyTransferNotice =
  | { readonly kind: 'refused' | 'result'; readonly text: string }
  | null;

export function AgentOperationPolicyEditor({
  onChange,
  onOpenChange,
  onReset,
  open,
  resolution,
}: AgentOperationPolicyEditorProps) {
  const stored = resolution.status === 'ready' ? resolution.policy : null;
  const [draft, setDraft] = useState<AgentOperationPolicyV1>(
    () => stored ?? createDefaultAgentOperationPolicyV1(),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [transferText, setTransferText] = useState('');
  const [transferNotice, setTransferNotice] = useState<PolicyTransferNotice>(null);
  // Derived, never a second piece of state: a boolean tracked alongside the
  // text would drift the first time a branch set one and not the other, and
  // the drifted state is "the box says refused, the field says valid".
  const transferInvalid = transferNotice?.kind === 'refused';
  const [pendingImport, setPendingImport] = useState<AgentOperationPolicyV1 | null>(null);
  /** The exact policy object this dialog last handed to the host. */
  const selfAppliedRef = useRef<AgentOperationPolicyV1 | null>(null);

  // A degraded read has no policy object, so the editor opens on catalog
  // defaults; the operator's next explicit save is what replaces the
  // unreadable value on disk. Reading never rewrites it.
  //
  // The host republishes a new policy identity on every edit this dialog makes,
  // so the resync must skip the resolutions it caused itself — otherwise it
  // wipes its own "the import landed" line on the same commit that renders it.
  useEffect(() => {
    if (stored !== null && stored === selfAppliedRef.current) return;
    selfAppliedRef.current = null;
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
    selfAppliedRef.current = next;
    setDraft(next);
    const result = onChange(next);
    if (result.ok) {
      setNotice(null);
      return;
    }
    // The write did not land, so the host kept whatever resolution it had. If
    // that resolution is degraded, nothing about this gesture took effect.
    setNotice(
      (resolution.status === 'unreadable'
        ? DEGRADED_WRITE_FAILURE_COPY_V1
        : WRITE_FAILURE_COPY_V1)[result.code],
    );
  };

  const setClass = (operationClass: AgentOperationClassV1, value: string) => {
    const edited = setAgentOperationPolicyClassV1(draft, operationClass, value);
    if (!edited.ok) {
      setNotice('That setting was not recognized, so nothing changed.');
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
    setNotice(
      result.ok
        ? null
        : (resolution.status === 'unreadable'
            ? DEGRADED_WRITE_FAILURE_COPY_V1
            : WRITE_FAILURE_COPY_V1)[result.code],
    );
  };

  const exportPolicy = () => {
    const text = serializeAgentOperationPolicyDocumentV1(draft);
    setTransferText(text);
    setTransferNotice({
      kind: 'result',
      text: 'Your policy is in the box below. Copy it to move it to another browser.',
    });
    // Best effort only: a browser without clipboard access still gets the
    // text in the box below, which is the actual export path.
    const clipboard: Clipboard | undefined = navigator.clipboard;
    if (typeof clipboard?.writeText === 'function') {
      void clipboard.writeText(text).catch(() => undefined);
    }
  };

  const stageImport = () => {
    const parsed = parseAgentOperationPolicyDocumentTextV1(transferText);
    if (!parsed.ok) {
      setPendingImport(null);
      setTransferNotice({
        kind: 'refused',
        text:
          AGENT_OPERATION_POLICY_REFUSAL_COPY_V1[parsed.code] + ' Nothing was changed.',
      });
      return;
    }
    setTransferNotice(null);
    setPendingImport(parsed.policy);
  };

  const confirmImport = () => {
    if (!pendingImport) return;
    const next = pendingImport;
    setPendingImport(null);
    setTransferNotice({
      kind: 'result',
      text: 'The policy from the box below is now active.',
    });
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
        {resolution.status === 'unreadable' ? (
          <p
            className="rounded border border-warn-border bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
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
            className="rounded border border-warn-border bg-warn-surface px-2 py-2 text-[12px] leading-4 text-primary"
            role="alert"
          >
            {notice}
          </p>
        ) : null}
        <p className="text-[12px] leading-4 text-secondary">
          Your policy tightens {summary.tightenedCount} of {summary.totalCount} classes ·{' '}
          {summary.askCount} always ask · {summary.blockCount} blocked.
        </p>
        <p className="text-[11px] leading-4 text-muted">
          Every class is listed. Some are marked “No agent tool proposes this class” — an agent
          cannot reach those at all today, so a setting on one is a standing preference rather than
          something this run will act on.
        </p>
        <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
          {CLASSES_BY_INTENT.map((group) =>
            group.ids.length === 0 ? null : (
              <section
                aria-labelledby={`agent-operation-policy-group-${group.intent}`}
                key={group.intent}
              >
                <h3
                  className="mb-2 text-[13px] font-medium text-primary"
                  id={`agent-operation-policy-group-${group.intent}`}
                >
                  {INTENT_LABELS[group.intent]}
                </h3>
                <div className="space-y-1">
                  {group.ids.map((id) => (
                    <div
                      className="flex min-h-11 items-center justify-between gap-2 rounded border border-border bg-input px-2 py-2"
                      data-agent-operation-policy-class={id}
                      key={id}
                    >
                      <span className="min-w-0 text-[12px] leading-4 text-primary">
                        {CLASS_TITLES[id] ?? id}
                        {AGENT_PROPOSABLE_CLASSES_V1.has(id) ? null : (
                          <span
                            className="block text-[11px] leading-4 text-muted"
                            data-agent-operation-policy-unproposable={id}
                          >
                            No agent tool proposes this class
                          </span>
                        )}
                      </span>
                      <ToggleGroup
                        coarse="floor"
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
            className="text-[13px] font-medium text-primary"
            id="agent-operation-policy-transfer"
          >
            Move This Policy
          </h3>
          <p className="mt-1 text-[11px] leading-4 text-muted">
            {/* Derived, not written: the literal said 21 while the catalog held 22, so a
                statement about what leaves the device understated it by one. */}
            The exported text is {countNoun(AGENT_OPERATION_CLASS_IDS_V1.length, 'setting')} and a
            checksum. It carries no goal text, no file names, and no run data, and it never
            leaves this device on its own.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
              onClick={exportPolicy}
              type="button"
            >
              Copy Policy
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
              onClick={stageImport}
              type="button"
            >
              Review Pasted Policy
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
              onClick={resetToDefaults}
              type="button"
            >
              Reset to Catalog Defaults
            </button>
          </div>
          {/*
            The refusal for a policy that will not parse used to render *beside*
            this box with nothing pointing at it: visible, and silent to anyone
            who reaches the field by keyboard. It is the field's error now —
            `aria-errormessage` when the paste was refused, plain
            `aria-describedby` when the same element is carrying an ordinary
            result ("your policy is in the box below"). Unlike the goal
            composer's advisory preflight, this one genuinely rejects the
            value, so `aria-invalid` is the truth here.
          */}
          <label className="mt-2 block text-[11px] leading-4 text-muted">
            Policy text
            <textarea
              aria-describedby={
                transferNotice !== null && !transferInvalid
                  ? POLICY_TRANSFER_NOTICE_ID
                  : undefined
              }
              aria-errormessage={
                transferInvalid ? POLICY_TRANSFER_NOTICE_ID : undefined
              }
              aria-invalid={transferInvalid || undefined}
              className="focus-ring mt-1 h-20 w-full rounded border border-border bg-input p-2 text-[12px] text-primary"
              onChange={(event) => setTransferText(event.target.value)}
              placeholder="Paste an exported policy here"
              spellCheck={false}
              value={transferText}
            />
          </label>
          {transferNotice ? (
            <p
              aria-live="polite"
              className="mt-1 text-[11px] leading-4 text-secondary"
              id={POLICY_TRANSFER_NOTICE_ID}
            >
              {transferNotice.text}
            </p>
          ) : null}
          {pendingImport ? (
            <div
              aria-labelledby="agent-operation-policy-import-confirm"
              className="mt-2 rounded border border-warn-border bg-warn-surface p-2"
              data-testid="agent-operation-policy-import-confirm"
              role="group"
            >
              <p
                className="text-[13px] font-medium leading-4 text-primary"
                id="agent-operation-policy-import-confirm"
              >
                Replace Your Policy?
              </p>
              <p className="mt-1 text-[12px] leading-4 text-primary">
                {loosenings.length === 0
                  ? 'This policy asks for the same review or more on every class.'
                  : `This policy asks for less review on ${loosenings.length} class${loosenings.length === 1 ? '' : 'es'}:`}
              </p>
              {loosenings.length > 0 ? (
                <ul className="mt-1 list-disc pl-4 text-[12px] leading-4 text-primary">
                  {loosenings.map((id) => (
                    <li data-agent-operation-policy-loosened={id} key={id}>
                      {CLASS_TITLES[id] ?? id}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-2 flex gap-2">
                <button
                  className="focus-ring min-h-11 rounded border border-accent bg-accent-muted px-3 text-[12px] text-primary hover:bg-hover"
                  onClick={confirmImport}
                  type="button"
                >
                  Replace Policy
                </button>
                <button
                  className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] text-primary hover:bg-hover"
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
