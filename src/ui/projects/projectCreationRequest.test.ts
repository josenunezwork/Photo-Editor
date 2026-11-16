import { expect, it } from 'vitest';
import { requestProjectCreation, takeProjectCreationRequest } from './projectCreationRequest';
it('carries the Start create gesture once across lazy navigation', () => {
  expect(takeProjectCreationRequest()).toBe(false);
  requestProjectCreation();
  expect(takeProjectCreationRequest()).toBe(true);
  expect(takeProjectCreationRequest()).toBe(false);
});
