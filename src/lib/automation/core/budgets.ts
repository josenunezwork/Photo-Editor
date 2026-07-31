import type { CanonicalJsonBudget } from './canonicalJson';

export const AUTOMATION_CORE_BUDGETS: Readonly<{ readonly parser: CanonicalJsonBudget; readonly agentRunProtocol: CanonicalJsonBudget }> = Object.freeze({
  parser: Object.freeze({ maxDepth: 32, maxNodes: 1_024, maxStringCodeUnits: 65_536, maxUtf8Bytes: 65_536 }),
  agentRunProtocol: Object.freeze({ maxDepth: 12, maxNodes: 1_024, maxStringCodeUnits: 1_048_576, maxUtf8Bytes: 1_048_576 }),
});
