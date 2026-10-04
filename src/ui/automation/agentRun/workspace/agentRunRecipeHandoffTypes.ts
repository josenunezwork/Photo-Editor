import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { StrictCustomAutomationRecipeAppendResult } from '@/lib/automation/recipe/recipeStorage';

/** Weak ledger identity and scalar visit evidence never retain the native document. */
export interface AgentRunRecipeHandoffBinding {
  readonly ledger: WeakRef<AgentAcceptedMutationLedgerV1>;
  readonly runId: string;
  readonly mutationsUsed: number;
  readonly documentId: string;
  readonly documentRevision: number;
  readonly replacementEpoch: number;
}

export interface AgentRunRecipeProjectOutcome {
  readonly projectId: string | null;
  readonly photo: 'not-issued' | 'returned-unconfirmed' | 'unconfirmed';
  readonly navigation: 'opened' | 'retired' | 'unconfirmed' | 'unavailable';
}

export interface AgentRunRecipeHandoffRequest {
  readonly binding: AgentRunRecipeHandoffBinding;
  readonly projectId: string | null;
  readonly isCurrent: () => boolean;
}

export type AgentRunRecipeProjectHandler = (
  request: AgentRunRecipeHandoffRequest,
) => Promise<AgentRunRecipeProjectOutcome>;

export type AgentRunRecipeStorageStatus = StrictCustomAutomationRecipeAppendResult['status'] | 'absent';

export interface AgentRunRecipeHandoffAttempt {
  readonly binding: AgentRunRecipeHandoffBinding;
  readonly recipe: AutomationRecipe;
  readonly comparisonText: string;
  readonly selectedProjectId: string | null;
  readonly storage: AgentRunRecipeStorageStatus;
  readonly handoffIssued: boolean;
  readonly project: AgentRunRecipeProjectOutcome | null;
}

export interface AgentRunRecipeHandoffView {
  readonly attempt: AgentRunRecipeHandoffAttempt | null;
  readonly pending: boolean;
  readonly issue: 'unreadable' | 'too-large' | 'unavailable' | null;
}
