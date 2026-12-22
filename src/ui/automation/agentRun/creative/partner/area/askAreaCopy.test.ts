import { expect, it } from 'vitest';
import { ASK_AREA_COPY } from './askAreaCopy';

it('says the first mark is waiting on a download, without the tool\'s name', () => {
  const line = ASK_AREA_COPY.selectorDownload(5);
  expect(line).toBe('Downloading the object finder · 5%');
  expect(line).not.toMatch(/\bPoint\b/u);
});
