import { expect, it } from 'vitest';
import { cancelProjectCreationRequest, projectCreationRequestCount, requestProjectCreation, subscribeProjectCreationRequests, takeProjectCreationRequest } from './projectCreationRequest';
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

it('tells an already-open Projects list about each new request so it can take it', () => {
  const heard: number[] = [];
  const stop = subscribeProjectCreationRequests(() => heard.push(projectCreationRequestCount()));
  const before = projectCreationRequestCount();
  requestProjectCreation();
  stop();
  requestProjectCreation();
  expect(heard).toEqual([before + 1]);
  expect(takeProjectCreationRequest()).toBe(true);
});
