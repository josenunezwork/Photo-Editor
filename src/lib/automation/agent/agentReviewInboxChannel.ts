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
const sourcePublisherOwners = new Map<AgentReviewInboxSourceV1, symbol>();
let mergedRows: readonly AgentReviewInboxRowV1[] = [];

/** Subscribes a UI adapter without importing presentation code into automation. */
export function subscribeAgentReviewInboxRows(
  onStoreChange: () => void,
): () => void {
  subscribers.add(onStoreChange);
  return () => {
    subscribers.delete(onStoreChange);
  };
}

function replaceSourceRows(
  source: AgentReviewInboxSourceV1,
  rows: readonly AgentReviewInboxRowV1[],
): void {
  rowsBySource.set(source, rows);
  mergedRows = [...rowsBySource.values()].flat();
  for (const notify of subscribers) notify();
}

/** Replaces one producer's complete source slice. */
export function publishAgentReviewInboxRows(
  source: AgentReviewInboxSourceV1,
  rows: readonly AgentReviewInboxRowV1[],
): void {
  sourcePublisherOwners.delete(source);
  replaceSourceRows(source, rows);
}

export interface AgentReviewInboxSourcePublisher {
  publish: (rows: readonly AgentReviewInboxRowV1[]) => void;
  dispose: () => void;
}

/** Registers a source under an owner token so stale cleanup cannot clear it. */
export function registerAgentReviewInboxSourcePublisher(
  source: AgentReviewInboxSourceV1,
  rows: readonly AgentReviewInboxRowV1[],
): AgentReviewInboxSourcePublisher {
  const owner = Symbol();
  sourcePublisherOwners.set(source, owner);
  replaceSourceRows(source, rows);
  return {
    publish: (nextRows: readonly AgentReviewInboxRowV1[]) => {
      if (sourcePublisherOwners.get(source) === owner) {
        replaceSourceRows(source, nextRows);
      }
    },
    dispose: () => {
      if (sourcePublisherOwners.get(source) !== owner) return;
      sourcePublisherOwners.delete(source);
      replaceSourceRows(source, []);
    },
  };
}

/** Stable imperative snapshot for tests and non-React consumers. */
export function readAgentReviewInboxRows(): readonly AgentReviewInboxRowV1[] {
  return mergedRows;
}
