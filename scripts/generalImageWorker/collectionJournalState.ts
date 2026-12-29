/**
 * Worker-side collection journal state and explicit set-aside route helper.
 * Reports a closed reason (`full`, `damaged`, `in-use`) for status headers and moves a damaged journal aside unchanged
 * only on an explicit user-triggered request, never automatically at startup.
 */
import {
  COLLECTION_JOURNAL_PROBLEM_HEADER,
  COLLECTION_JOURNAL_SET_ASIDE_PATH,
  formatCollectionJournalProblemHeader,
  type CollectionJournalProblem,
} from '@/lib/automation/generalImage/collectionJournalProblem';
import {
  collectionJournalErrorReason,
  openCollectionJournal,
  setAsideDamagedCollectionJournal,
  type CollectionJournal,
  type CollectionJournalOptions,
} from './collectionJournal';

export { COLLECTION_JOURNAL_PROBLEM_HEADER };

export interface CollectionJournalState {
  journal(): CollectionJournal | undefined;
  problem(): CollectionJournalProblem | null;
  statusHeader(): string | null;
  setAside(): Promise<CollectionJournal | null>;
  close(): Promise<void>;
}

export async function openCollectionJournalState(
  operatorFilePath: string,
  options: CollectionJournalOptions = {},
): Promise<CollectionJournalState> {
  let current: CollectionJournal | undefined;
  let startupProblem: CollectionJournalProblem | null = null;
  let closed = false;
  let pending: Promise<CollectionJournal | null> | null = null;
  try {
    current = await openCollectionJournal(operatorFilePath, options);
  } catch (error) {
    const reason = collectionJournalErrorReason(error) ?? 'damaged';
    startupProblem = reason === 'damaged'
      ? Object.freeze({ kind: 'damaged', canSetAside: true as const })
      : Object.freeze({ kind: reason });
  }
  const currentProblem = (): CollectionJournalProblem | null => {
    if (current) return current.isFull?.() ? Object.freeze({ kind: 'full' }) : null;
    return startupProblem;
  };
  return {
    journal: () => current,
    problem: currentProblem,
    statusHeader: () => {
      const problem = currentProblem();
      return problem ? formatCollectionJournalProblemHeader(problem) : null;
    },
    async setAside() {
      if (closed || current || startupProblem?.kind !== 'damaged' || startupProblem.canSetAside !== true) return null;
      if (pending) return pending;
      pending = (async () => {
        try {
          const recovered = await setAsideDamagedCollectionJournal(operatorFilePath, options);
          if (closed) { await recovered.journal.close().catch(() => undefined); return null; }
          current = recovered.journal;
          startupProblem = null;
          return current;
        } catch (error) {
          const reason = collectionJournalErrorReason(error);
          if (reason === 'in-use') startupProblem = Object.freeze({ kind: 'in-use' });
          return null;
        } finally {
          pending = null;
        }
      })();
      return pending;
    },
    async close() {
      closed = true;
      await pending?.catch(() => undefined);
      await current?.close();
    },
  };
}

export function isCollectionJournalSetAsideRoute(method: string | undefined, path: string): boolean {
  return method === 'POST' && path === `/v1/${COLLECTION_JOURNAL_SET_ASIDE_PATH}`;
}

/** Handles `POST /v1/collection/journal/set-aside` with exact-record validation and no host paths in the reply. */
export async function answerCollectionJournalSetAside(
  state: CollectionJournalState,
  body: unknown,
  onReady: (journal: CollectionJournal) => void,
): Promise<Readonly<{ status: number; body: Record<string, unknown> }>> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { status: 400, body: { code: 'invalid-request' } };
  }
  const record = body as Record<string, unknown>;
  if (Object.keys(record).length !== 1 || record.version !== 'general-image-v13') {
    return { status: 400, body: { code: 'invalid-request' } };
  }
  const recovered = await state.setAside();
  if (!recovered) return { status: 409, body: { code: 'collection-journal-unavailable' } };
  onReady(recovered);
  return { status: 200, body: { version: 'general-image-v13', ready: true } };
}
