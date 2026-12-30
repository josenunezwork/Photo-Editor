/** What Ask may lack on this Mac: the cut-out model, which is fetched once, and the app's engine, which is off until a person turns it on. */
import type { AskPlan } from '@/lib/automation/askFace/askFace';

export interface Lacks { readonly model: boolean; /** The model lacking is the stronger one (strongCutterModel.ts). */ readonly isStrong?: boolean; /** The cut-out model of before is here: Not Now goes on with that one. */ readonly hasSpare?: boolean; readonly engine: boolean; /** The engine is wanted to draw a picture. */ readonly draws?: boolean }
/** The person's own click: without one no engine starts. */
export interface LacksClick { readonly type: string }
export interface LacksHands {
  /** `trouble`: why the last try did not do it. */
  readonly offer: (lacks: Lacks, trouble: string | null) => AskPlan;
  /** In the click on yes, or, for the model alone, on a yes from before. Null: all is here. Otherwise why not. */
  readonly bring: (lacks: Lacks, click: LacksClick | null, onStep: (words: string) => void, signal: AbortSignal) => Promise<string | null>;
}

let give: (() => Promise<LacksHands>) | null = null;
/** Told at the start (main.tsx): the download and the engine lie above the photo's own part of the app. */
export function setLacksHands(giver: typeof give): void { give = giver; }
export const lacksHands = (): Promise<LacksHands | null> => give?.() ?? Promise.resolve(null);
