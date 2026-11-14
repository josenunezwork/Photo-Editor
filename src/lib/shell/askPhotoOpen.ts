import { useAgentWorkspaceStore } from './agentWorkspaceLayout';

/** Reserves presentation before the importer publishes its first fitted frame. */
export function announceAskPhotoOpened(documentId: string): void {
  const state = useAgentWorkspaceStore.getState();
  if (state.showAskOnPhotoOpen && !state.open) state.reservePhoto(documentId);
}

/** The optional graph is requested only after idle; failures leave manual retry available. */
export function loadAskAtIdle(load: () => Promise<unknown>, settled: (available: boolean) => void): () => void {
  let cancelled = false;
  const warm = () => { void load().then(() => { if (!cancelled) settled(true); }, () => { if (!cancelled) settled(false); }); };
  const idle = typeof window.requestIdleCallback === 'function';
  const token = idle ? window.requestIdleCallback(warm) : window.setTimeout(warm, 0);
  return () => {
    cancelled = true;
    if (idle) window.cancelIdleCallback(token); else window.clearTimeout(token);
  };
}
