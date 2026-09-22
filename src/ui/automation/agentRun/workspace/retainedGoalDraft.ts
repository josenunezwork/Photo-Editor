/**
 * Unsubmitted Agent Run words survive closing the workspace within this tab.
 * A document ID is the exact lookup key; neither a different document nor a
 * run can inherit the text. This module never stores consent or execution state.
 */
const retained = new Map<string | null, string>();
let captureCurrent: (() => void) | null = null;

export function retainUnsubmittedGoal(sourceDocumentId: string | null, text: string): void {
  if (text.trim().length === 0) {
    retained.delete(sourceDocumentId);
    return;
  }
  retained.delete(sourceDocumentId);
  retained.set(sourceDocumentId, text);
}

export function readUnsubmittedGoal(sourceDocumentId: string | null): string | null {
  return retained.get(sourceDocumentId) ?? null;
}

export function clearUnsubmittedGoal(sourceDocumentId: string | null): void {
  retained.delete(sourceDocumentId);
}

/** The mounted workspace registers a read-only snapshot for the shell's idle close. */
export function registerUnsubmittedGoalCapture(capture: () => void): () => void {
  captureCurrent = capture;
  return () => { if (captureCurrent === capture) captureCurrent = null; };
}

export function captureUnsubmittedGoalOnClose(): void {
  captureCurrent?.();
}
