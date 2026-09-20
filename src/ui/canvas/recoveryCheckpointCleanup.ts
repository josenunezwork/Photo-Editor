/**
 * Reports a failed checkpoint deletion after its document action has already
 * published. Retrying only revisits IndexedDB; it never rolls back a save,
 * close, or restored tab.
 */
export async function clearRecoveryCheckpointAfterCompletedAction(
  tabId: string,
  clearSession: (tabId: string) => Promise<boolean>,
  reportFailure: (retry: () => void) => void,
): Promise<boolean> {
  let cleared = false;

  try {
    cleared = await clearSession(tabId);
  } catch {
    cleared = false;
  }

  if (!cleared) {
    reportFailure(() => {
      void clearRecoveryCheckpointAfterCompletedAction(tabId, clearSession, reportFailure);
    });
  }

  return cleared;
}
