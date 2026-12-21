import { expect, it } from 'vitest';
import { HISTORY_RECORDER_COPY } from './historyRecorderCopy';

it('says recipes are saved on this device, like every other storage line', () => {
  expect(HISTORY_RECORDER_COPY.libraryBoundary).toBe('Recipes are saved on this device.');
  expect(HISTORY_RECORDER_COPY.saved).toBe('Recipe saved on this device.');
});
