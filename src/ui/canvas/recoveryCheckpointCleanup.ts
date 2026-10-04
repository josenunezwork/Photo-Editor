/**
 * Reports a failed checkpoint deletion after its document action has already
 * published. Retrying only revisits IndexedDB; it never rolls back a save,
 * close, or restored tab.
 */
export interface RecoveryCleanupAttempt<TWitness> {
  readonly outcome: 'cleared' | 'failed' | 'superseded';
  readonly witness: TWitness | null;
}

export async function clearRecoveryCheckpointAfterCompletedAction<TWitness>(
  tabId: string,
  cleanup: (tabId: string, previousWitness: TWitness | null) => Promise<RecoveryCleanupAttempt<TWitness>>,
  reportFailure: (retry: (() => void) | null) => void,
  initialWitness: TWitness | null = null,
): Promise<'cleared' | 'failed' | 'superseded'> {
  const clear = async (previousWitness: TWitness | null): Promise<'cleared' | 'failed' | 'superseded'> => {
    let result: RecoveryCleanupAttempt<TWitness> = { outcome: 'failed', witness: previousWitness };

    try {
      result = await cleanup(tabId, previousWitness);
    } catch {
      result = { outcome: 'failed', witness: previousWitness };
    }

    if (result.outcome === 'failed') {
      // An explicit offer remains the deletion target; the result decides whether retry is safe.
      const retryWitness = initialWitness ?? result.witness;
      reportFailure(result.witness ? () => { void clear(retryWitness); } : null);
    }
    return result.outcome;
  };

  return clear(initialWitness);
}
