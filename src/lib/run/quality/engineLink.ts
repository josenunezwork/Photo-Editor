import type { QualityChoiceAnswer, QualityChoiceRequest } from './engine';

export type AskQualityEngine = (asked: QualityChoiceRequest, signal: AbortSignal) => Promise<QualityChoiceAnswer>;

let current: { readonly address: string; readonly ask: AskQualityEngine } | null = null;
const listeners = new Set<() => void>();

/** The engine connection hands the project page a way to ask the engine that is connected now. The page never looks for one. */
export const qualityEngineLink = {
  get: () => current?.ask ?? null,
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  /** `client` loads only when a page asks. */
  connected(address: string | null, client: (address: string) => Promise<AskQualityEngine>) {
    if (address === (current?.address ?? null)) return;
    current = address === null ? null : { address, ask: async (asked, signal) => (await client(address))(asked, signal) };
    for (const listener of listeners) listener();
  },
};
