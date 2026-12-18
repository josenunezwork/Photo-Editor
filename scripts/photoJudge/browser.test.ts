import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ASK_MORE_MOODS, ASK_STARTERS } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { REQUESTS } from './browser';

it('sends every starter as its own words, since Ask draws no starter tiles to click', () => {
  for (const starter of [...ASK_STARTERS, ...ASK_MORE_MOODS]) {
    expect(REQUESTS.find(request => request.id === starter.id)?.text).toBe(starter.text);
  }
  // The starting-points grid and its More button are gone; a selector for them would wait out its timeout on every photo.
  const source = readFileSync(new URL('./browser.ts', import.meta.url), 'utf8');
  expect(source).not.toMatch(/data-ask-starter/u);
});
