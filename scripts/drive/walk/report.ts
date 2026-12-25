// report.md: what broke, worst first, with the shortest steps in plain words and the command that repeats it. Pure.
import { FAULT_KINDS, FAULT_WORDS, type FaultKind } from './faults';
import { sayStep, type WalkStep } from './steps';
import type { WalkSetting } from './walker';

export interface FaultRecord {
  readonly number: number;
  readonly signature: string;
  /** The worst way it was met. */
  kind: FaultKind;
  readonly message: string;
  readonly place: string;
  /** Times met, and minutes of walking until the first. */
  times: number;
  readonly firstMinute: number;
  readonly seed: number;
  readonly setting: Omit<WalkSetting, 'url'>;
  /** Steps walked before it broke. */
  readonly walked: number;
  steps: readonly WalkStep[];
  /** What was tried: whether it came back, and how often the shortest list broke when played again at the end. */
  repeats: boolean;
  /** False until it has been tried again: a run that is stopped meanwhile must not say it did not come back. */
  tried?: boolean;
  broke: number;
  playedAgain: number;
  /** Settings of the walks it was met in, such as "1280x720 dark". */
  readonly seenIn: string[];
  /** The last picture of the window, in the fault's folder. */
  picture?: string;
}

export interface SlowStep {
  readonly ms: number;
  readonly words: string;
  readonly setting: string;
}

export interface WalkState {
  readonly schema: 'walk-state-v1';
  walks: number;
  steps: number;
  skipped: number;
  walkedMs: number;
  shortenedMs: number;
  waitedMs: number;
  checks: { undo: number; saved: number };
  faults: FaultRecord[];
  slowest: SlowStep[];
  notes: Record<string, number>;
  /** Why steps did nothing. */
  skips: Record<string, number>;
  kinds: Record<string, number>;
  nextSeed: number;
}

export const emptyWalkState = (seed: number): WalkState => ({
  schema: 'walk-state-v1', walks: 0, steps: 0, skipped: 0, walkedMs: 0, shortenedMs: 0, waitedMs: 0, checks: { undo: 0, saved: 0 }, faults: [], slowest: [], notes: {}, skips: {}, kinds: {}, nextSeed: seed,
});

export const settingWords = (setting: Omit<WalkSetting, 'url'>): string => `${setting.width.toString()}x${setting.height.toString()} ${setting.scheme}${setting.big ? ', 24 MP photos' : ''}`;

const CANNOT_SEE = 'Whether something looks right, is in the wrong place or says the wrong thing; what is wrong in the same way before and after Undo or a save; Ask, imports, exports and the Mac app; touch and pen; a fault finer than a 512-pixel picture; and how a build is timed, which is faster than the server used here.';

const minutes = (ms: number): string => (ms / 60_000).toFixed(1);

export function sortFaults(faults: readonly FaultRecord[]): FaultRecord[] {
  return [...faults].sort((a, b) => FAULT_KINDS.indexOf(a.kind) - FAULT_KINDS.indexOf(b.kind) || Number(b.repeats) - Number(a.repeats) || b.times - a.times);
}

export function reportText(state: WalkState, dir: string): string {
  const lines = ['# What the walk found', '',
    `${state.walks.toString()} walk(s), ${state.steps.toString()} steps (${state.skipped.toString()} had nothing to press and did nothing) in ${minutes(state.walkedMs)} minutes of walking; ${minutes(state.shortenedMs)} minutes went into repeating and shortening, ${minutes(state.waitedMs)} into waiting for the Mac to be less busy.`,
    `Undo and Redo were compared ${state.checks.undo.toString()} time(s), saving and reopening ${state.checks.saved.toString()} time(s).`, ''];
  if (state.faults.length === 0) lines.push('Nothing broke.', '');
  else lines.push('A number in brackets is the folder under `faults/`: the steps, the walk it came from, the last pictures and the console.', '');
  for (const fault of sortFaults(state.faults)) {
    lines.push(`## ${FAULT_WORDS[fault.kind]} [${fault.number.toString()}]`, '', `> ${fault.message.replace(/\s+/gu, ' ').slice(0, 400)}`, '');
    if (fault.place) lines.push(`Where: \`${fault.place}\``, '');
    lines.push(`Met ${fault.times.toString()} time(s), first after ${fault.firstMinute.toFixed(1)} minutes of walking, seed ${fault.seed.toString()}, step ${fault.walked.toString()} (${fault.seenIn.join('; ')}).`);
    lines.push(fault.repeats
      ? `It repeats: the steps below broke ${fault.broke.toString()} of ${fault.playedAgain.toString()} times when played again.`
      : fault.tried !== true ? 'It has not been tried again yet. The steps below are the last ones before it.' : 'It did not come back when the same steps were tried again, so it depends on timing or on something before the walk. The steps below are the last ones before it.');
    const shown = fault.repeats ? fault.steps : fault.steps.slice(-12);
    lines.push('', 'A project of three photos is open in three tabs, the first one in front. Then:', '', ...shown.map((step, index) => `${(index + 1).toString()}. ${sayStep(step)}`), '',
      '```', `npm run app:walk -- --replay "${dir}/faults/${fault.number.toString()}/steps.json"`, '```', '');
    if (fault.picture !== undefined) lines.push(`![The window when it broke](faults/${fault.number.toString()}/${fault.picture})`, '');
  }
  if (state.slowest.length > 0) lines.push('## The slowest steps', '', 'How long the page stood still; a busy Mac makes these longer.', '', ...state.slowest.map((slow) => `- ${(slow.ms / 1000).toFixed(2)} s: ${slow.words} (${slow.setting})`), '');
  const notes = Object.entries(state.notes).sort(([, a], [, b]) => b - a);
  if (notes.length > 0) lines.push('## Walks and checks that could not be finished', '', ...notes.map(([words, times]) => `- ${words} (${times.toString()})`), '');
  const skips = Object.entries(state.skips).sort(([, a], [, b]) => b - a).slice(0, 12);
  if (skips.length > 0) lines.push('## Steps that did nothing', '', ...skips.map(([why, times]) => `- ${why} (${times.toString()})`), '');
  lines.push('## What it cannot see', '', CANNOT_SEE, '');
  lines.push('## What it did', '', Object.entries(state.kinds).sort(([, a], [, b]) => b - a).map(([kind, times]) => `${kind} ${times.toString()}`).join(', '), '');
  return `${lines.join('\n')}\n`;
}
