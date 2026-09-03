import {
  isAgentBrowserProviderSourceV1,
  type AgentBrowserProviderSourceV1,
  type AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import type { Document as EditorDocument } from '@/model/Document';

import {
  agentRunProviderRecipientLabelV1,
  agentRunProviderShortLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import type { AgentRunStage, CompanionState } from '@/ui/automation/agentRun/workspace/types';

/**
 * One render's worth of run-source facts, sampled by the workspace at the
 * call site. Ref-held run-locked facts (`runId`, the locked source and
 * transport, the live controller, the bound browser transport) arrive here as
 * plain values read from `.current` in the same render pass — this module
 * never reaches into a ref, a store, or a build flag itself.
 */
export interface AgentRunDerivedSnapshotV1 {
  readonly browserProviderArmed: boolean;
  /** `runBrowserTransportRef.current !== null` at the call site. */
  readonly browserTransportBound: boolean;
  readonly companionState: CompanionState;
  /** Whether an in-flight run controller exists (`controllerRef.current`). */
  readonly controllerLive: boolean;
  readonly currentDocument: EditorDocument | null;
  readonly effectiveRunSource: AgentRunSourceV1;
  readonly localAiCompanionEnabled: boolean;
  /** The transport kind locked with the run (`runProviderTransportKindRef`). */
  readonly lockedProviderTransportKind: 'companion' | 'hosted' | null;
  /** The source locked with the run (`runSourceRef.current`). */
  readonly lockedRunSource: AgentRunSourceV1;
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly runId: string | null;
  readonly stage: AgentRunStage;
  readonly storedBrowserProviders: readonly AgentBrowserProviderSourceV1[];
}

export interface AgentRunDerivedStateV1 {
  readonly activeCapabilityLayer: EditorDocument['layers'][number] | null;
  readonly activeProviderVariant: 'companion' | 'hosted' | null;
  readonly activeRunSource: AgentRunSourceV1;
  readonly browserProviderNeedsArming: boolean;
  readonly browserProviderSourceReady: boolean;
  readonly companionReady: boolean;
  readonly draftRunSource: AgentRunSourceV1;
  readonly goalLocked: boolean;
  readonly providerRecipientLabel: string;
  readonly providerShortLabel: string;
  readonly receiptStage: AgentRunStage | 'active';
  readonly runSourceReady: boolean;
  readonly terminalStage: boolean;
}

/**
 * The workspace's scalar run-source and stage derivations, extracted verbatim
 * from `AgentRunWorkspace.tsx` (IMP61D E4). Pure and deterministic over one
 * explicit snapshot, matching `runRollback.ts`'s shape.
 *
 * Invariant this module owns: every sentence and gate that names a provider
 * derives from the run's **active** source — the locked source while a run is
 * live, the draft source otherwise — so a consent surface can never name one
 * company while the bytes go to another (ADR 0046), and stale availability
 * can never revive consent for a historical route.
 */
export function deriveAgentRunWorkspaceStateV1(
  snapshot: AgentRunDerivedSnapshotV1,
): AgentRunDerivedStateV1 {
  const {
    browserProviderArmed,
    browserTransportBound,
    companionState,
    controllerLive,
    currentDocument,
    effectiveRunSource,
    localAiCompanionEnabled,
    lockedProviderTransportKind,
    lockedRunSource,
    providerTransportKind,
    runId,
    stage,
    storedBrowserProviders,
  } = snapshot;
  const runLive = runId !== null || controllerLive;
  const terminalStage =
    stage === 'idle' || stage === 'finished' || stage === 'stopped';
  const receiptStage = terminalStage
    ? stage
    : stage === 'paused'
      ? 'paused'
      : 'active';
  const companionReady = companionState === 'ready';
  const activeRunSource: AgentRunSourceV1 = runLive
    ? lockedRunSource
    : effectiveRunSource;
  /**
   * ADR 0046 — the company this run's bytes actually reach, for every sentence
   * that has to name one. Derived from the active source rather than written
   * inline, because with two possible recipients an inline name is a consent
   * surface that can be wrong.
   */
  const providerRecipientLabel =
    agentRunProviderRecipientLabelV1(activeRunSource);
  /** The same recipient in compact form, for buttons and status chrome. */
  const providerShortLabel = agentRunProviderShortLabelV1(activeRunSource);
  /**
   * ADR 0046 — the run is armed for this source but the operator has not yet
   * approved spending the key on it. `run()` refuses in this state, so the
   * primary action must be visibly disabled with a stated reason: an enabled
   * button whose click does nothing reads as broken, and a consent gate the
   * person cannot see is not a consent gate.
   */
  const browserProviderNeedsArming =
    isAgentBrowserProviderSourceV1(activeRunSource) &&
    runId === null &&
    !controllerLive &&
    !browserProviderArmed;
  const activeProviderVariant: 'companion' | 'hosted' | null =
    activeRunSource === 'local-planner'
      ? null
      : runLive
        ? lockedProviderTransportKind
        : providerTransportKind ??
          (localAiCompanionEnabled ? 'companion' : null);
  /**
   * ADR 0046 — a BYO-key source has no companion and no hosted gate, so it must
   * not be measured against one. Its readiness is a key stored in this artifact
   * for a fresh run, and the binding this run already locked for a live one.
   *
   * This deliberately mirrors `sourceForRunReady` inside `run()` minus the
   * arming gesture: arming authorizes *spending* the key and is checked at
   * dispatch, while preparing an exact preview sends nothing and must not be
   * gated on consent the operator has not been asked for yet.
   */
  const browserProviderSourceReady =
    isAgentBrowserProviderSourceV1(activeRunSource) &&
    (runLive
      ? browserTransportBound
      : storedBrowserProviders.includes(activeRunSource));
  // IMP15 lane E — the local planner needs no companion. Provider readiness
  // is bound to the exact route selected for a fresh run or locked by the
  // current one; another newly available transport cannot revive stale
  // consent or make a historical route appear runnable.
  const runSourceReady =
    activeRunSource === 'local-planner' ||
    browserProviderSourceReady ||
    (companionReady &&
      activeProviderVariant !== null &&
      providerTransportKind === activeProviderVariant);
  const goalLocked =
    runId !== null &&
    stage !== 'idle' &&
    stage !== 'finished' &&
    stage !== 'stopped';
  // Drafting and discovery describe the source a draft would use now. While a
  // run is live that is its exact locked source; after a terminal failure it
  // is the newly resolved next-run source, not the historical route retained
  // in Settings and the receipt.
  const draftRunSource = goalLocked ? activeRunSource : effectiveRunSource;
  const activeCapabilityLayer =
    currentDocument?.layers.find(
      (layer) => layer.id === currentDocument.activeLayerId,
    ) ?? null;
  return {
    activeCapabilityLayer,
    activeProviderVariant,
    activeRunSource,
    browserProviderNeedsArming,
    browserProviderSourceReady,
    companionReady,
    draftRunSource,
    goalLocked,
    providerRecipientLabel,
    providerShortLabel,
    receiptStage,
    runSourceReady,
    terminalStage,
  };
}
