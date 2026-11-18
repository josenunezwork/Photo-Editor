import { expect, it } from 'vitest';
import { isMuchSmallerProjectMethodResult, muchSmallerProjectMethodPhotos, projectMethodDefaults, projectMethodFits, projectMethodPhotoSize, projectMethodSizingFix, representativeProjectMethodSize, smallerProjectMethodPhotos } from './projectMethodSizing';

const mailbox = { width: 1000, height: 1000 };
const locker = { width: 320, height: 320 };
const subject = (sourceSize: typeof mailbox, width: number, height: number) => ({ sourceSize, bounds: { x: 8, y: 8, width, height } });

it('takes the common size and caps both axes to every chosen photo without distorting its proportions', () => {
  expect(projectMethodPhotoSize([mailbox, mailbox])).toEqual(mailbox);
  expect(projectMethodPhotoSize([mailbox, mailbox, locker])).toEqual(locker);
  expect(projectMethodPhotoSize([mailbox, mailbox, { width: 500, height: 250 }])).toEqual({ width: 250, height: 250 });
  expect(smallerProjectMethodPhotos([mailbox, locker, locker], mailbox)).toEqual([locker, locker]);
});

it('uses the tightest half-point margin that fits all measured products on the same canvas', () => {
  const framings = [subject(mailbox, 760, 700), subject(mailbox, 755, 740)];
  const defaults = projectMethodDefaults([mailbox, mailbox], framings);
  expect(defaults).toEqual({ size: mailbox, margin: 0.125, measured: true });
  expect(framings.every(framing => projectMethodFits(framing, mailbox, defaults.margin))).toBe(true);
  expect(projectMethodFits(framings[1]!, mailbox, 0.12)).toBe(false);
  expect(projectMethodDefaults([mailbox, mailbox], framings.slice(0, 1)).measured).toBe(false);
  expect(projectMethodDefaults([mailbox, mailbox, mailbox, mailbox], framings, 2)).toEqual({ size: mailbox, margin: 0.125, measured: true });
});

it('fits a smaller result if even the widest margin would enlarge a tiny product', () => {
  const framing = subject(mailbox, 70, 60);
  const defaults = projectMethodDefaults([mailbox], [framing]);
  expect(defaults.measured).toBe(true);
  expect(defaults.size!.width).toBeLessThan(mailbox.width);
  expect(projectMethodFits(framing, defaults.size!, defaults.margin)).toBe(true);
});

it('offers a source-sized fix or the next whole-point margin that fits every refused product', () => {
  const large = { width: 1200, height: 1200 };
  expect(projectMethodSizingFix([mailbox], [subject(mailbox, 940, 900)], large, 0.075)).toEqual({ size: mailbox });
  expect(projectMethodSizingFix([mailbox, mailbox], [subject(mailbox, 790, 760), subject(mailbox, 770, 780)], mailbox, 0.075))
    .toEqual({ margin: 0.11 });
  expect(projectMethodSizingFix([mailbox], [], mailbox, 0.075)).toBeUndefined();
});

it('flags results much smaller than their originals without flagging minor trims', () => {
  expect(isMuchSmallerProjectMethodResult(mailbox, locker)).toBe(true);
  expect(isMuchSmallerProjectMethodResult({ width: 420, height: 420 }, locker)).toBe(false);
  expect(isMuchSmallerProjectMethodResult({ width: 1280, height: 1280 }, { width: 1200, height: 1200 })).toBe(false);
  expect(muchSmallerProjectMethodPhotos([mailbox, { width: 420, height: 420 }, locker], locker)).toEqual([mailbox]);
  expect(representativeProjectMethodSize([locker, mailbox, mailbox, { width: 2000, height: 1341 }])).toEqual(mailbox);
});
