import { create } from 'zustand';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';

/**
 * A fix the person pressed in Check Consistency, on its way to Ask beside that project, which drafts it on exactly
 * these photos. On-device intents only (`requestAskSetFix` refuses any that names engine work). Session only; the
 * newest press replaces one no Ask took.
 */
export interface AskSetFixRequest {
  readonly projectId: string;
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
}

export const useAskSetFixStore = create<{ readonly pending: AskSetFixRequest | null }>(() => ({ pending: null }));

export function requestAskSetFix(request: AskSetFixRequest): boolean {
  if (request.intent.engineStepWords !== null || !request.refIds.length) return false;
  useAskSetFixStore.setState({ pending: request });
  return true;
}

/** Taken once, by the Ask seated beside that project. */
export function takeAskSetFix(projectId: string): AskSetFixRequest | null {
  const { pending } = useAskSetFixStore.getState();
  if (pending?.projectId !== projectId) return null;
  useAskSetFixStore.setState({ pending: null });
  return pending;
}

export function cancelAskSetFix(): void { useAskSetFixStore.setState({ pending: null }); }
