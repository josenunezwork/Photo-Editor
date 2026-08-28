import type {
  AgentReviewInboxRowV1,
  AgentReviewInboxSourceV1,
} from './agentReviewInbox';

/**
 * In-memory publication channel for Review inbox references.
 *
 * The snapshot is a lower bound of what mounted producers currently know, never
 * a completeness claim. A producer replaces only its own source slice, so it
 * cannot erase a sibling. The merged array is cached and rebuilt only on a
 * publish; `useSyncExternalStore` requires that referential stability.
 */

const rowsBySource = new Map<
  AgentReviewInboxSourceV1,
  readonly AgentReviewInboxRowV1[]
>();
const subscribers = new Set<() => void>();
let mergedRows: readonly AgentReviewInboxRowV1[] = Object.freeze([]);

/** Subscribes a UI adapter without importing presentation code into automation. */
export function subscribeAgentReviewInboxRows(
  onStoreChange: () => void,
): () => void {
  subscribers.add(onStoreChange);
  return () => {
    subscribers.delete(onStoreChange);
  };
}

/** Replaces one producer's complete source slice. */
export function publishAgentReviewInboxRows(
  source: AgentReviewInboxSourceV1,
  rows: readonly AgentReviewInboxRowV1[],
): void {
  const ownedRows = structuredClone(rows);
  rowsBySource.set(source, ownedRows);
  mergedRows = Object.freeze(Array.from(rowsBySource.values()).flat());
  for (const notify of subscribers) notify();
}

/** Stable imperative snapshot for tests and non-React consumers. */
export function readAgentReviewInboxRows(): readonly AgentReviewInboxRowV1[] {
  return mergedRows;
}
