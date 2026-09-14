import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

/**
 * The font list is a roving listbox behind a Radix Popover, and its group
 * headers are `sticky`. Without scroll padding on the scroll container, every
 * ArrowDown that crosses into a new group scrolls the newly focused option to
 * the top of the viewport — directly under the header it has just passed. That
 * is WCAG 2.2 SC 2.4.11 Focus Not Obscured (Minimum), an AA criterion, and it
 * is the same defect the Pro dock has, one keystroke more often.
 *
 * jsdom performs no layout, so it cannot tell a padded scroll container from an
 * unpadded one at the DOM: `scrollTop`, `getBoundingClientRect` and
 * `scrollIntoView` are all inert. The classes are pinned at the source instead,
 * the way `PanelDock.scrollAffordance.contract.test.ts` pins Radix's `type`
 * prop. The browser proof belongs in a Playwright spec.
 */
const source = readFileSync(new URL('./FontBrowser.tsx', import.meta.url), 'utf8');

describe('FontBrowser scroll padding', () => {
  it('keeps the roving listbox from parking a focused option under a sticky group header', () => {
    const listbox = /<div\b[^>]*role="listbox"[^>]*>/s.exec(source)?.[0] ?? '';
    expect(listbox).toContain('aria-label="Font families"');
    expect(listbox).toContain('overflow-y-auto');

    // 28px against a 23px header: `py-1` (8px) around a 10px line box at the
    // inherited 1.5 line-height, with the remainder left as daylight so a
    // rounded line box cannot re-occlude the option.
    expect(listbox).toContain('scroll-pt-7');
  });

  it('still renders the sticky header the padding exists for', () => {
    // If the header ever stops being sticky the padding is dead weight, and if
    // it grows past 28px the padding is wrong. Either way this pairing is what
    // has to be re-derived, not silently kept.
    expect(source).toContain('className="sticky top-0 z-10 flex items-center justify-between bg-panel-raised px-1 py-1"');
  });
});
