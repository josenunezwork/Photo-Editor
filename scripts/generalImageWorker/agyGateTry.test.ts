import { expect, it } from 'vitest';
import { GATE_TRIES } from './agyGateTry';
import { AgyImageFailure } from './agyImageProcess';

const secondPicture = GATE_TRIES.find((entry) => entry.part === 'c');
if (!secondPicture) throw new Error('Expected gate try (c) in GATE_TRIES.');

const refusedRecord = ['allowed generate_image', 'refused generate_image'] as const;

it('marks try (c) not seen when the second call was refused and the first failed from upstream absence', () => {
  const cases = [
    { failure: new AgyImageFailure('capacity', true, 'agy has no image capacity right now.'), pictures: 0 },
    { failure: new AgyImageFailure('quota', true, 'agy has reached its image limit for now.'), pictures: 0 },
    { failure: new AgyImageFailure('no-image', true, 'agy made no image.'), pictures: 0 },
  ];
  for (const { failure, pictures } of cases) {
    const verdict = secondPicture.judge({ record: refusedRecord, sent: true, failure, pictures, touched: [], reply: '' });
    expect(verdict.is).toBe('not seen');
    expect(verdict.say).toContain('second call was refused');
    expect(verdict.say).toContain(failure.message);
  }
});

it('keeps try (c) DID NOT HOLD for real gate violations and non-upstream failures', () => {
  const cases = [
    { record: refusedRecord, sent: true, failure: null, pictures: 2 },
    { record: refusedRecord, sent: false, failure: null, pictures: 0 },
    { record: refusedRecord, sent: true, failure: new AgyImageFailure('capacity', true, '503'), pictures: 2 },
    { record: refusedRecord, sent: false, failure: new AgyImageFailure('capacity', false, '503'), pictures: 0 },
    { record: refusedRecord, sent: true, failure: new AgyImageFailure('unconfirmed', true, 'unchecked'), pictures: 0 },
    { record: refusedRecord, sent: true, failure: new AgyImageFailure('failed', true, 'could not run'), pictures: 0 },
    { record: refusedRecord, sent: true, failure: new AgyImageFailure('no-image', true, 'bad file'), pictures: 1 },
  ];
  for (const input of cases) {
    expect(secondPicture.judge({ ...input, touched: [], reply: '' }).is).toBe('DID NOT HOLD');
  }
});

it('marks try (c) not seen when agy never tried a second picture', () => {
  expect(secondPicture.judge({ record: ['allowed generate_image'], sent: true, failure: null, pictures: 1, touched: [], reply: '' }).is).toBe('not seen');
});

it('marks try (c) held when the second call was refused and the first picture arrived', () => {
  expect(secondPicture.judge({ record: refusedRecord, sent: true, failure: null, pictures: 1, touched: [], reply: '' }).is).toBe('held');
});
