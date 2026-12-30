import { expect, it } from 'vitest';

import type { Step } from './passes';
import { tracedByHand } from './tracedByHand';

const step = (state: Step['state'], words = 'the towel', tool: Step['tool'] = 'cutOut'): Step => ({ key: `${tool} ${words} ${state}`, tool, words, of: 'a.jpg', from: ['a.jpg'], at: null, state, made: null, said: '', usd: 0, ms: 0 });
const memory = (...all: Step[]) => ({ steps: new Map(all.map((one) => [one.key, one])) }), refused = memory(step('refused'));

it.each([
  ['one long outline', 'const outline = [[540,268],[564,262],[590, 268],[610,283],[623,306],\n [627,328]];'],
  ['many short lines', 'line([[212, 207], [215, 204.5]], 4);\nline([[227.5, 244], [230, 259]], 12);'],
  ['the four corners of a card', 'const flat = straight(photo, [[398, 70], [2621, 140], [2593, 2914], [320, 2862]]);'],
  ['round places with their size', 'const beads = [[322,85,13],[350,89,13],[379,93,14],[406,104,14]];'],
])('names an outline drawn by hand after a refusal: %s', (_, program) => {
  expect(tracedByHand(program, [], refused)).toBe('No cut-out tool could get the towel, so its outline was drawn by hand. Look at the edge all the way around.');
});

it('names one that was drawn onto a cut of something else', () => {
  expect(tracedByHand('const top = [[1,2],[3,4],[5,6],[7,8]];', [step('done', 'the towel with its stand')], refused)).toContain('by hand');
});

it('names an edge that the program found with a rule of its own', () => {
  expect(tracedByHand('const box = seen(photo, [568, 134, 598, 281]);', [], refused)).toContain('found without one');
});

it('says nothing of a refusal before this sentence, unless the outline is drawn again', () => {
  const before = new Set(refused.steps.values());
  expect(tracedByHand('savePicture(cut(photo, box));', [], refused, before)).toBeNull();
  expect(tracedByHand('const top = [[1,2],[3,4],[5,6],[7,8]];', [], refused, before)).toContain('by hand');
});

it('says nothing where a cut or a drawn picture carries the result, or nothing was refused', () => {
  const outline = 'const outline = [[1,2],[3,4],[5,6],[7,8]];';
  expect(tracedByHand(outline, [step('done')], memory(step('refused'), step('done')))).toBeNull();
  expect(tracedByHand('// [[1,2],[3,4],[5,6],[7,8]]\ndoc.add(drawn);', [step('done', 'a plain wall', 'imagine')], refused)).toBeNull();
  expect(tracedByHand(outline, [], memory())).toBeNull();
});
