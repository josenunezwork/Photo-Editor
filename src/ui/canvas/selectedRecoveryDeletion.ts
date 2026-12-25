import {
  clearReviewedRecoverySession,
  recoveryCheckpointWitnessFromOffer,
  type RecoveryCheckpointWitness,
  type ReviewedRecoveryDeletionResult,
  type StoredSession,
} from '@/lib/platform/lazySessionRecovery';
import { useDocumentTabsStore } from '@/state/documentTabsStore';

export interface SelectedRecoveryDeletionRow {
  readonly key: string;
  readonly summary: string;
  readonly age: string;
  readonly picture?: string;
  readonly witness: RecoveryCheckpointWitness | null;
  readonly outcome: ReviewedRecoveryDeletionResult | 'ready' | 'unsupported';
}

export interface SelectedRecoveryDeletionReview {
  readonly identity: object;
  readonly rows: readonly SelectedRecoveryDeletionRow[];
}

export function selectedRecoveryDeletionRow(
  session: StoredSession,
  row: { key: string; summary: string; age: string; picture?: string },
): SelectedRecoveryDeletionRow {
  const witness = recoveryCheckpointWitnessFromOffer(session);
  return { key: row.key, summary: row.summary, age: row.age, picture: row.picture, witness, outcome: witness ? 'ready' : 'unsupported' };
}

export function canRetryRecoveryDeletion(row: SelectedRecoveryDeletionRow): boolean {
  return row.witness !== null && (row.outcome === 'ready' || row.outcome === 'failed' || row.outcome === 'protected');
}

/** Only scalar offers cross the storage await; retries never read a replacement witness. */
export async function deleteSelectedRecoveryCheckpoints(
  rows: readonly SelectedRecoveryDeletionRow[],
): Promise<readonly SelectedRecoveryDeletionRow[]> {
  const settled: SelectedRecoveryDeletionRow[] = [];
  for (const row of rows) {
    const witness = row.witness;
    if (!witness || !canRetryRecoveryDeletion(row)) {
      settled.push(row);
      continue;
    }
    let outcome: ReviewedRecoveryDeletionResult;
    try {
      outcome = await clearReviewedRecoverySession(witness, () => (
        !useDocumentTabsStore.getState().tabs.some((tab) => tab.id === witness.tabId)
      ));
    } catch {
      outcome = 'failed';
    }
    settled.push({ ...row, outcome });
  }
  return settled;
}
