import { expect, it } from 'vitest';

import { askedLooks } from './askedLooks';

const photo = { width: 1000, height: 1000 }, person = { name: 'Person removed', box: { left: 100, top: 200, width: 150, height: 300 } };
const asks = (line: string, places = [person]) => askedLooks([line], places, photo);

it('marks the place where the program sends the person looking, and takes the sentence out of the line', () => {
  const { doubts, lines } = asks('The person is gone. Please zoom in where the person stood and around the dog’s head before you keep them.');
  expect(lines).toEqual(['The person is gone.']);
  expect(doubts).toMatchObject([{ why: 'Please look closely where the person stood and around the dog’s head before you keep them.', box: person.box }]);
});

it('orders nobody to zoom where no place is known, and loses no word of warning', () => {
  const words = 'Done. Please zoom in on the lamp before you keep it.', look = { doubts: [], lines: ['Done. Please look closely at the lamp before you keep it.'] };
  expect(asks(words)).toEqual(look);
  // The whole photo, or one of two alike, is no place.
  expect(asks(words, [{ name: 'Lamp', box: { left: 0, top: 0, width: 1000, height: 900 } }])).toEqual(look);
  expect(asks(words, [{ ...person, name: 'Lamp' }, { ...person, name: 'Lamp 2' }])).toEqual(look);
  expect(asks('Please zoom in to check the edges.').lines).toEqual(['Please look closely to check the edges.']);
  expect(asks('The logo may zoom in later. The person is gone.')).toEqual({ doubts: [], lines: ['The logo may zoom in later. The person is gone.'] });
});
