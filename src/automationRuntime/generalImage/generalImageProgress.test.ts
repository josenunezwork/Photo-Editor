import { describe, expect, it } from 'vitest';
import { GeneralImageProgress } from './generalImageProgress';

const one = { id: 'req-1', text: 'Keep the truck' };
const two = { id: 'req-2', text: 'Change the color' };
const criteria = [one, two];
const goal = 'Edit the photo';

describe('reviewed strategy progress', () => {
  it('tracks repeated criteria and host family independent of method identity and parameters', () => {
    const progress = new GeneralImageProgress();
    progress.record(goal, [], 'python', [one]);
    progress.record(goal, [], 'python', [two]);
    expect(progress.advice(goal, [], criteria)).toEqual([]);
    progress.record(goal, [], 'python', [one]);
    expect(progress.advice(goal, [], criteria)).toEqual([expect.stringContaining('req-1 using python')]);
    progress.record(goal, [], 'image service', [one]);
    expect(progress.advice(goal, [], criteria)).toHaveLength(1);
  });

  it('clears only relevant plateaus after strict coverage improvement without regression', () => {
    const progress = new GeneralImageProgress();
    for (let index = 0; index < 2; index++) {
      progress.record(goal, [], 'python', [one]);
      progress.record(goal, [], 'image service', [two]);
    }
    progress.improve(['old'], ['old']);
    progress.improve(['old'], ['req-1', 'req-2']);
    expect(progress.advice(goal, [], criteria)).toHaveLength(2);
    progress.improve(['old'], ['old', 'req-1']);
    expect(progress.advice(goal, [], criteria)).toEqual([expect.stringContaining('req-2 using image service')]);
  });

  it('isolates changed intent and criteria, keeps repeated direction, and clears for a new source', () => {
    const progress = new GeneralImageProgress();
    progress.record(goal, ['Keep shape'], 'python', [one]);
    progress.record(goal, ['Keep shape', 'Keep shape'], 'python', [one]);
    expect(progress.advice(goal, ['Keep shape'], criteria)).toHaveLength(1);
    expect(progress.advice(goal, ['Different goal'], criteria)).toEqual([]);
    expect(progress.advice('Different task', ['Keep shape'], criteria)).toEqual([]);
    expect(progress.advice(goal, ['Keep shape'], [{ ...one, text: 'Change shape' }])).toEqual([]);
    progress.clear();
    expect(progress.advice(goal, ['Keep shape'], criteria)).toEqual([]);
  });
});
