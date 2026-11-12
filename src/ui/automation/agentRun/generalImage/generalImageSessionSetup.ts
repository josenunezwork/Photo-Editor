import type { GeneralImagePace } from '@/lib/automation/generalImage/types';

/** The choices a person made for their last hand-started engine task, held in memory for this page session only. */
export interface GeneralImageSessionSetup {
  readonly pairingAddress: string;
  readonly sharePreviews: boolean;
  readonly maxModelCostMicros: number;
  readonly pace: GeneralImagePace;
}

let current: GeneralImageSessionSetup | null = null;
const listeners = new Set<() => void>();

function publish(next: GeneralImageSessionSetup | null): void {
  current = next;
  for (const listener of listeners) listener();
}

/** Never written to storage: a reload forgets the pairing address and the sharing choice together. */
export const generalImageSessionSetup = Object.freeze({
  get: (): GeneralImageSessionSetup | null => current,
  set: (setup: GeneralImageSessionSetup): void => { publish(Object.freeze({ ...setup })); },
  clear: (): void => { if (current !== null) publish(null); },
  subscribe: (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
});
