/**
 * "Tighten freely" by scene (shadow only): when a person keeps fixing photos a run released, of one kind of scene, that
 * kind of scene would be held for a look first. Pure: reads released-photo events, returns scene classes and a meter.
 * It never relaxes, never reads or changes hold reasons (`DENIED_ADJUSTMENT_REASONS` is untouched) and changes no
 * threshold; nothing that decides output calls it.
 */
import { MIN_FIXES_TO_TIGHTEN, MIN_RUNS_TO_RELAX } from './projectInference';
import type { ContextOutcomeKind, ContextWhyV1, PhotoSceneBackdrop, PhotoSceneLighting, PhotoSceneV1 } from './contextTypes';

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

export interface SceneCheckFirstV1 {
  readonly scene: PhotoSceneV1;
  /** `evidence.reason` is `'unknown'`: a released photo has no hold reason; the scene is the key. */
  readonly why: ContextWhyV1;
}

/** Overrides across this many separate runs, at least, before a scene is checked first (one batch never decides). */
export const MIN_RUNS_TO_TIGHTEN_SCENE = MIN_RUNS_TO_RELAX;

const BACKDROP_PHRASE: Readonly<Record<PhotoSceneBackdrop, string>> = {
  'plain-light': 'a light plain backdrop', 'plain-dark': 'a dark plain backdrop',
  'plain-colour': 'a coloured plain backdrop', textured: 'a textured backdrop',
};
const LIGHTING_PHRASE: Readonly<Record<PhotoSceneLighting, string>> = {
  even: '', gradient: ' with uneven light', dim: ' in dim light', bright: ' in bright light',
};

/** "on a dark plain backdrop in dim light" */
export const scenePhrase = (scene: PhotoSceneV1) => `on ${BACKDROP_PHRASE[scene.backdrop]}${LIGHTING_PHRASE[scene.lighting]}`;
export const sceneKey = (scene: PhotoSceneV1) => `${scene.backdrop}/${scene.lighting}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Scene classes whose released photos the person overrode at least `MIN_FIXES_TO_TIGHTEN` times across at least
 * `MIN_RUNS_TO_TIGHTEN_SCENE` runs, where the newest event for that scene is an override (a later run that left such
 * photos as released cancels it). Sorted by scene key.
 */
export function sceneCheckFirst(events: readonly ReleasedSceneEvent[]): SceneCheckFirstV1[] {
  const byScene = new Map<string, ReleasedSceneEvent[]>();
  for (const event of events) {
    const key = sceneKey(event.scene);
    const list = byScene.get(key);
    if (list) list.push(event); else byScene.set(key, [event]);
  }
  const out: SceneCheckFirstV1[] = [];
  for (const [, list] of [...byScene.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const overrides = list.filter(e => e.outcome !== 'released');
    // A photo counts once, at its newest override.
    const photos = new Map<string, ReleasedSceneEvent>();
    for (const e of overrides) {
      const id = JSON.stringify([e.jobId, e.ordinal]);
      const seen = photos.get(id);
      if (!seen || e.at > seen.at) photos.set(id, e);
    }
    const runs = new Set([...photos.values()].map(e => e.jobId)).size;
    if (photos.size < MIN_FIXES_TO_TIGHTEN || runs < MIN_RUNS_TO_TIGHTEN_SCENE) continue;
    // Newest event decides; on a tie a photo left as released wins, so a tie never tightens.
    const newest = list.reduce((best, e) => (e.at > best.at || (e.at === best.at && e.outcome === 'released') ? e : best));
    if (newest.outcome === 'released') continue;
    const scene = list[0]!.scene;
    const outcome: ContextOutcomeKind = newest.outcome;
    out.push({
      scene: { backdrop: scene.backdrop, lighting: scene.lighting },
      why: {
        sentence: `Checked first: you fixed ${plural(photos.size, 'released photo', 'released photos')} ${scenePhrase(scene)} in ${plural(runs, 'run', 'runs')}.`,
        evidence: { outcome, reason: 'unknown', photos: photos.size, runs },
      },
    });
  }
  return out;
}

/** One run as the meter replays it: its time (the run's own log time) and its released photos' events. */
export interface SceneTightenJob {
  readonly jobId: string;
  readonly at: number;
  readonly events: readonly ReleasedSceneEvent[];
}

export interface SceneTightenJobScore {
  readonly jobId: string;
  /** Released photos in this job. */
  readonly released: number;
  /** Released photos the person then overrode. */
  readonly fixed: number;
  /** Released photos whose scene was check-first from earlier jobs alone: what the job would have held. */
  readonly wouldHold: number;
  /** Would have been held, and the person then overrode it. */
  readonly heldAndFixed: number;
}

export interface SceneTightenScore {
  readonly jobs: readonly SceneTightenJobScore[];
  readonly total: Omit<SceneTightenJobScore, 'jobId'> & {
    /** heldAndFixed / wouldHold; null when nothing would have been held. */
    readonly precision: number | null;
    /** heldAndFixed / fixed; null when nothing was fixed. */
    readonly recall: number | null;
  };
}

/**
 * The shadow meter, in the shape of `scoreShadowNotes`: replaying jobs oldest first, how many released photos each job
 * would have held for a look and how many of those the person then fixed. A job's check-first scenes come only from
 * earlier jobs' events recorded before the job ran, never from its own.
 */
export function scoreSceneTighten(jobs: readonly SceneTightenJob[]): SceneTightenScore {
  const ordered = [...jobs].sort((a, b) => a.at - b.at || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
  const scores: SceneTightenJobScore[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const job = ordered[i]!;
    const evidence = ordered.slice(0, i).flatMap(earlier => earlier.events.filter(e => e.at < job.at && e.jobId !== job.jobId));
    const checkFirst = new Set(sceneCheckFirst(evidence).map(entry => sceneKey(entry.scene)));
    // One verdict per photo: overridden if any override event names it.
    const photos = new Map<number, { scene: PhotoSceneV1; fixed: boolean }>();
    for (const e of job.events) {
      if (e.jobId !== job.jobId) continue;
      const seen = photos.get(e.ordinal);
      photos.set(e.ordinal, { scene: e.scene, fixed: (seen?.fixed ?? false) || e.outcome !== 'released' });
    }
    let fixed = 0; let wouldHold = 0; let heldAndFixed = 0;
    for (const photo of photos.values()) {
      const held = checkFirst.has(sceneKey(photo.scene));
      if (photo.fixed) fixed++;
      if (held) wouldHold++;
      if (held && photo.fixed) heldAndFixed++;
    }
    scores.push({ jobId: job.jobId, released: photos.size, fixed, wouldHold, heldAndFixed });
  }
  const sum = (k: keyof Omit<SceneTightenJobScore, 'jobId'>) => scores.reduce((n, s) => n + s[k], 0);
  const released = sum('released'); const fixed = sum('fixed'); const wouldHold = sum('wouldHold'); const heldAndFixed = sum('heldAndFixed');
  return {
    jobs: scores,
    total: { released, fixed, wouldHold, heldAndFixed,
      precision: wouldHold === 0 ? null : heldAndFixed / wouldHold,
      recall: fixed === 0 ? null : heldAndFixed / fixed },
  };
}
