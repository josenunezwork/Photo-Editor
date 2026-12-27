import { expect, it } from 'vitest';
import { heldPhotosText, heldWords } from './heldWords';

const finished = { source: 'bag.jpg', status: 'held', reasons: ['room-scene:lifestyle-source'], draft: { outputs: [{ path: 'method/0001-bag.jpg-result.gates' }, { path: 'method/0001-bag.jpg-result.png' }] } };

it('says in words what holds a photo, and which file to look at', () => {
  expect(heldPhotosText([finished, { source: 'ok.jpg', status: 'released', reasons: [] }])).toContain('  bag.jpg: It shows a scene or a person, not one product on a plain ground. Draft: method/0001-bag.jpg-result.png');
  expect(heldPhotosText([{ source: 'ok.jpg', status: 'released', reasons: [] }])).toBe('');
  expect(heldWords({ source: 'a', status: 'held', reasons: ['segmentation:fail', 'qualification:framing(fill=0.8,outputClipped=0)', 'background-residual'] })).toContain('old background');
});

it('does not call a finished product a scene when only the finder of people says so', () => {
  expect(heldWords({ ...finished, personCheck: { verdict: 'person', personShare: 0.28 } })).toContain('no second model is set up');
  // Confirmed by the second model, it is a person.
  expect(heldWords({ ...finished, personCheck: { verdict: 'person', personShare: 0.28, samSeesPerson: true } })).toContain('a scene or a person');
});
