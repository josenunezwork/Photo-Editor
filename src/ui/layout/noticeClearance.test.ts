// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';

import { keepNoticesClearOfBars, noticeTop } from './noticeClearance';

const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

afterEach(() => { document.body.replaceChildren(); });

it('stands below the bars in its way, and at the foot where the top lies on the selected area', () => {
  const usual = box(458, 124, 742, 170), foot = 866, height = 46;
  const hint = box(64, 120, 520, 160), selectionBar = box(64, 782, 631, 818), aside = box(800, 120, 1100, 160);
  expect(noticeTop(usual, [aside], foot, null)).toBe(124);
  expect(noticeTop(usual, [hint, aside], foot, null)).toBe(168);
  // An area further down is not covered, one at the top is.
  expect(noticeTop(usual, [selectionBar], foot, box(500, 300, 700, 500))).toBe(124);
  expect(noticeTop(usual, [selectionBar], foot, box(560, 120, 640, 230))).toBe(782 - 8 - height);
  // The whole photo is under both places.
  expect(noticeTop(usual, [selectionBar], foot, box(0, 0, 1148, 874))).toBe(124);
});

it.each([[false, ''], [true, '44px']])('counts a bar on the photo only while it is shown: %s', (shown, clear) => {
  document.body.innerHTML = '<div><main><div class="floating-material"></div></main><div id="seat"><div>Done.</div></div></div>';
  const at = (selector: string, top: number, height: number) => {
    const element = document.querySelector<HTMLElement>(selector)!;
    element.getBoundingClientRect = () => new DOMRect(100, top, 300, height);
    return element;
  };
  const seat = at('#seat', 124, 46);
  at('#seat > div', 128, 38);
  at('.floating-material', 120, 40).checkVisibility = () => shown;
  const stop = keepNoticesClearOfBars(seat);
  expect(seat.style.getPropertyValue('--notice-clear')).toBe(clear);
  stop();
});

it('clears the active calendar workspace bar so editor notices never overlap page tabs', () => {
  document.body.innerHTML = '<div><main><div data-calendar-workspace-bar="true"></div></main><div id="seat"><div>Updated.</div></div></div>';
  const at = (selector: string, top: number, height: number) => {
    const element = document.querySelector<HTMLElement>(selector)!;
    element.getBoundingClientRect = () => new DOMRect(100, top, 800, height);
    return element;
  };
  const seat = at('#seat', 120, 40);
  at('#seat > div', 124, 36);
  at('[data-calendar-workspace-bar]', 108, 36);
  const stop = keepNoticesClearOfBars(seat);
  // Bar bottom (144) + 8 px gap - seat usual top (120) = 32 px clearance.
  expect(seat.style.getPropertyValue('--notice-clear')).toBe('32px');
  stop();
});
