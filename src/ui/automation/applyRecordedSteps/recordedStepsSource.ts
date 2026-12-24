/**
 * The photo the steps were just recorded on, handed from Save These Steps to Apply Recorded Steps. It already has them,
 * so the dialog starts with it unticked. Session memory only.
 */
let source: { readonly projectId: string; readonly refId: string } | null = null;

export function rememberRecordedStepsSource(next: { readonly projectId: string; readonly refId: string }): void { source = next; }
export function recordedStepsSource(projectId: string): string | null { return source?.projectId === projectId ? source.refId : null; }
export function clearRecordedStepsSource(): void { source = null; }
