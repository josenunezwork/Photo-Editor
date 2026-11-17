import { expect, it } from 'vitest';
import { cancelProjectCreationRequest, requestProjectCreation, takeProjectCreationRequest } from './projectCreationRequest';
it('carries the Start create gesture once across lazy navigation', () => {
  expect(takeProjectCreationRequest()).toBe(false);
  requestProjectCreation();
  expect(takeProjectCreationRequest()).toBe(true);
  expect(takeProjectCreationRequest()).toBe(false);
});

it('retires a create gesture when navigation leaves Projects before it loads', () => {
  requestProjectCreation();
  cancelProjectCreationRequest();
  expect(takeProjectCreationRequest()).toBe(false);
});
