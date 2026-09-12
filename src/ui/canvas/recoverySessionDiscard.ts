export interface RecoverySessionForDiscard {
  readonly tabId?: string;
}

export interface RecoveryDiscardResult<TSession> {
  readonly discarded: TSession[];
  readonly retained: TSession[];
}

/**
 * Deletes the supplied crash checkpoints and reports the rows that must remain
 * visible because their persistent delete did not complete.
 */
export async function discardRecoverySessionCheckpoints<TSession extends RecoverySessionForDiscard>(
  sessions: readonly TSession[],
  clearSession: (tabId: string) => Promise<boolean>,
): Promise<RecoveryDiscardResult<TSession>> {
  const outcomes = await Promise.all(sessions.map(async (session) => {
    try {
      return { cleared: await clearSession(session.tabId ?? 'current'), session };
    } catch {
      return { cleared: false, session };
    }
  }));

  return {
    discarded: outcomes.filter((outcome) => outcome.cleared).map((outcome) => outcome.session),
    retained: outcomes.filter((outcome) => !outcome.cleared).map((outcome) => outcome.session),
  };
}
