import { expect, it } from 'vitest';
import { ASK_AREA_COPY } from './askAreaCopy';

it('says what the first click is waiting on in a person\'s words, not the tool\'s name', () => {
  const line = ASK_AREA_COPY.selectorDownload(5);
  expect(line).toBe('Finding what you clicked (first time only) · 5%');
  expect(line).not.toMatch(/\bPoint\b/u);
});
