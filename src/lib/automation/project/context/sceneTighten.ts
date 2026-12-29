/**
 * The shape of "a photo a run released, and what the person then did with it", by kind of scene. Shadow only: nothing
 * that decides output reads it.
 */
import type { PhotoSceneV1 } from './contextTypes';

/** What happened to a released photo: the person overrode it through the Fix ledger, or left it as released. */
export type ReleasedSceneOutcome = 'fixed-by-hand' | 'fixed-in-ask' | 'original' | 'omit' | 'released';

export interface ReleasedSceneEvent {
  readonly jobId: string;
  readonly ordinal: number;
  readonly scene: PhotoSceneV1;
  readonly outcome: ReleasedSceneOutcome;
  /** Fix time for an override; the run's log time for a photo left as released (epoch ms). */
  readonly at: number;
}


export const sceneKey = (scene: PhotoSceneV1) => `${scene.backdrop}/${scene.lighting}`;


/** One run as the meter replays it: its time (the run's own log time) and its released photos' events. */
export interface SceneTightenJob {
  readonly jobId: string;
  readonly at: number;
  readonly events: readonly ReleasedSceneEvent[];
}
