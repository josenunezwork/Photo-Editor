// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { AskStartingPoints } from '@/ui/automation/agentRun/creative/partner/AskStartingPoints';
import { ASK_MORE_MOODS, ASK_STARTERS, type AskStarter } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_MORE_BUTTON_SELECTOR, ASK_MORE_MOODS_TILES_SELECTOR, ASK_RECOMMENDED_TILES_SELECTOR } from './askStarterSelectors';

afterEach(cleanup);
const button = (starter: AskStarter) => createElement('button', { key: starter.id, type: 'button' }, starter.label);
const labelsIn = (selector: string) => [...document.querySelectorAll(`${selector} button`)].map(element => element.textContent);

it('pins the Ask starter selectors to the attributes AskStartingPoints renders', () => {
  render(createElement(AskStartingPoints, { area: false, engineStarters: [], renderStarter: button }));
  expect(document.querySelector(ASK_MORE_BUTTON_SELECTOR)?.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector(ASK_MORE_MOODS_TILES_SELECTOR)).toBeNull();
  const recommendedBefore = labelsIn(ASK_RECOMMENDED_TILES_SELECTOR);
  for (const starter of ASK_MORE_MOODS) expect(recommendedBefore).not.toContain(starter.label);
  // Leading starters past the visible tiles also wait behind More.
  const hidden = ASK_STARTERS.filter(starter => !recommendedBefore.includes(starter.label));
  expect(hidden.length).toBeGreaterThan(0);
  fireEvent.click(document.querySelector(ASK_MORE_BUTTON_SELECTOR)!);
  expect(document.querySelector(ASK_MORE_BUTTON_SELECTOR)?.getAttribute('aria-expanded')).toBe('true');
  const extension = labelsIn(ASK_MORE_MOODS_TILES_SELECTOR);
  for (const starter of [...ASK_MORE_MOODS, ...hidden]) expect(extension).toContain(starter.label);
  for (const starter of ASK_STARTERS.filter(starter => recommendedBefore.includes(starter.label))) {
    expect(extension).not.toContain(starter.label);
  }
});
