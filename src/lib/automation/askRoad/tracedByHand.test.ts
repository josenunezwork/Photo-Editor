import { expect, it } from 'vitest';

import type { Step } from './passes';
import { tracedByHand } from './tracedByHand';

const step = (state: Step['state']): Step => ({ key: state, tool: 'cutOut', words: 'the towel', of: 'a.jpg', from: ['a.jpg'], at: null, state, made: null, said: '', usd: 0, ms: 0 });
const memory = (...all: Step[]) => ({ steps: new Map(all.map((one) => [one.key, one])) }), OUTLINE = 'const outline = [[540,268],[564,262],[590, 268],[610,283],[623,306],\n [627,328]];';

it('names an outline that was drawn by hand after a refusal, and nothing else', () => {
  expect(tracedByHand(OUTLINE, [], memory(step('refused')))).toContain('the towel');
  // Cut out after all: the outline stands there only for the case that it is refused.
  expect(tracedByHand(OUTLINE, [step('done')], memory(step('refused'), step('done')))).toBeNull();
  expect(tracedByHand('doc.add(fill(10, 10), {});', [], memory(step('refused')))).toBeNull();
  expect(tracedByHand(OUTLINE, [], memory())).toBeNull();
});
