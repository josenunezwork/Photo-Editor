export type AgentDocumentGeometryExecutionCode =
  | 'committed' | 'committed-renderer-unavailable'
  | 'selection-active' | 'target-incompatible' | 'unsafe' | 'capability-unavailable'
  | 'aborted' | 'document-changed' | 'commit-failed' | 'recovery-required';

export interface AgentDocumentGeometryExecutionResult {
  readonly code: AgentDocumentGeometryExecutionCode;
  readonly receipt?: Readonly<{ revisionBefore: number; revisionAfter: number }>;
}
