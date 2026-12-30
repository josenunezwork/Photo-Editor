import { expect, it } from 'vitest';

import { nextAskLive, readAskLive, type AskLiveEvent } from './askLiveEvents';
import { programPlan } from './programSteps';

const files = ['a.jpg', 'b.jpg', 'c.jpg'];
const begun: readonly AskLiveEvent[] = [{ kind: 'started', who: 'Claude', files }, { kind: 'saying', words: 'Trying it on 3 files' }];

it('counts only files that were really asked for, and each once', () => {
  const now = readAskLive([...begun, ...['a.jpg', 'b.jpg', 'a.jpg', 'gone.jpg'].map((file): AskLiveEvent => ({ kind: 'touching', places: [{ file }] }))]);
  expect(now.beside).toBe('2 of 3');
  expect(now.tiles.map(({ is }) => is)).toEqual(['read', 'read', 'waiting']);
});

it('shows nothing of what a stopped job had made, and nothing that still arrives', () => {
  const stopped = readAskLive([...begun, { kind: 'made', name: 'a-new.jpg', from: 'a.jpg' }, { kind: 'done', how: 'stopped' }]);
  expect(stopped).toMatchObject({ end: 'stopped', steps: [], tiles: [], places: [] });
  expect(nextAskLive(stopped, { kind: 'made', name: 'b-new.jpg', from: 'b.jpg' })).toBe(stopped);
});

it('goes back to a state: the steps after it are gone, and so is their text', () => {
  const now = readAskLive([{ kind: 'started', who: null }, { kind: 'saying', words: 'Cutting out the mug' }, { kind: 'made', name: 'Cut out', state: 1 }, { kind: 'made', name: 'New ground', state: 2 }, { kind: 'saying', piece: 'x' }, { kind: 'went back', why: 'The edge was cut.', to: 1 }]);
  expect(now.steps.map(({ words }) => words)).toEqual(['Cutting out the mug', 'Cut out']);
  expect(now).toMatchObject({ line: 'The edge was cut.', text: '' });
});

it('plans only with commands that already stand in the program, not in its words or notes', () => {
  const text = "Here it is:\n```js\nconst doc = await openFile(), price = doc.one('Sale/Price');\n// then cut(it)\nprice.setText('9 €');\ndoc.one(`Logo`).move({top: 0});\ndoc.add(resize(price.picture(), {width: 9}), {name: 'Small price'});\ndoc.saveCopy();\n```";
  expect(programPlan(text)).toEqual({ layers: ['Sale/Price', 'Logo'], steps: ['Look at what is there', 'Change the words in “Price”', 'Move “Logo”', 'Add “Small price”', 'Change the size of “Price”', 'Save the result'] });
  expect(programPlan(text.slice(0, text.indexOf('setText'))).steps).toEqual(['Look at what is there']);
  expect(programPlan('KEEP').steps).toEqual([]);
});

it('hands on what is in doubt with the end, and forgets it when the next job begins', () => {
  const done = readAskLive([...begun, { kind: 'done', how: 'finished', doubts: [{ why: 'Of 3 layers new.psd has 1 left.' }] }]);
  expect(done.doubts).toHaveLength(1);
  expect(nextAskLive(done, begun[0]!).doubts).toEqual([]);
});
