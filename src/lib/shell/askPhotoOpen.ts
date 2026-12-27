import { anyProjectPhotoSelected, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';

/** Reserves presentation before the importer publishes its first fitted frame. */
export function announceAskPhotoOpened(documentId: string): void {
  const state = useAgentWorkspaceStore.getState();
  if (state.showAskOnPhotoOpen && !state.open) state.reservePhoto(documentId);
}

/** The optional graph is requested only after idle, or after a second on a busy computer; failures leave manual retry available. */
export function loadAskAtIdle(load: () => Promise<unknown>, settled: (available: boolean) => void): () => void {
  let cancelled = false;
  const warm = () => { void load().then(() => { if (!cancelled) settled(true); }, () => { if (!cancelled) settled(false); }); };
  const idle = typeof window.requestIdleCallback === 'function';
  const token = idle ? window.requestIdleCallback(warm, { timeout: 1000 }) : window.setTimeout(warm, 0);
  return () => {
    cancelled = true;
    if (idle) window.cancelIdleCallback(token); else window.clearTimeout(token);
  };
}

/**
 * Has Ask's code ready before the first photo: once, at idle, after two quiet seconds on the Start screen. Never when
 * the network rule says to `skip` it, or when Ask will not open with a photo. Loading code sends nothing.
 */
export function warmAskOnStart(load: () => Promise<unknown>, skip: () => boolean): () => void {
  let cancel = () => window.clearTimeout(timer);
  const timer = window.setTimeout(() => {
    if (!skip() && useAgentWorkspaceStore.getState().showAskOnPhotoOpen) cancel = loadAskAtIdle(load, () => undefined);
  }, 2000);
  return () => cancel();
}

/**
 * Selecting photos in a project is the moment before Ask is opened on them, so Ask's code is warmed then, at idle,
 * and opening it shows the set at once instead of a loading line. Loading code captures and sends nothing. A failed
 * load is tried again on the next selection change.
 */
export function preloadAskOnProjectSelection(load: () => Promise<unknown>): () => void {
  let loaded = false;
  let pending: (() => void) | null = null;
  const consider = () => {
    if (loaded || pending || !anyProjectPhotoSelected()) return;
    pending = loadAskAtIdle(load, available => { pending = null; loaded = available; });
  };
  const unsubscribe = subscribeProjectPhotoSelection(consider);
  consider();
  return () => { unsubscribe(); pending?.(); pending = null; };
}
