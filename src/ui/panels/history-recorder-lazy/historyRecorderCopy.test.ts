import { expect, it } from 'vitest';
import { HISTORY_RECORDER_COPY, historyRecorderDefaultName } from './historyRecorderCopy';

it('says steps are saved on this device, like every other storage line', () => {
  expect(HISTORY_RECORDER_COPY.libraryBoundary).toBe('Steps are saved on this device.');
  expect(HISTORY_RECORDER_COPY.saved).toBe('Steps saved on this device.');
});

it('numbers the default name so two saves never read the same', () => {
  expect(historyRecorderDefaultName([])).toBe('My Steps');
  expect(historyRecorderDefaultName(['my steps', 'My Steps 2', 'Other'])).toBe('My Steps 3');
});

it('calls them steps everywhere a person reads', () => {
  for (const line of Object.values(HISTORY_RECORDER_COPY)) expect(line).not.toMatch(/\b(recipes?|batch|targets?|artifacts?|commands?|replay)\b/iu);
});
