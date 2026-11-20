import { expect, it } from 'vitest';
import { isMuchSmallerProjectMethodResult, matchingProjectMethodSizeGroup, muchSmallerProjectMethodPhotos, preferModalSizeProjectMethodOptions, projectMethodDefaults, projectMethodFits, projectMethodPhotoSize, projectMethodSizeSplit, projectMethodSizingFix, representativeProjectMethodSize, smallerProjectMethodPhotos, smallestFittingProjectMethodSize } from './projectMethodSizing';

const mailbox = { width: 1000, height: 1000 };
const locker = { width: 320, height: 320 };
const subject = (sourceSize: typeof mailbox, width: number, height: number) => ({ sourceSize, bounds: { x: 8, y: 8, width, height } });

it('picks the modal photo size on mixed sets while keeping smallestFittingProjectMethodSize for fitting fixes', () => {
  expect(projectMethodPhotoSize([mailbox, mailbox])).toEqual(mailbox);
  expect(projectMethodPhotoSize([mailbox, mailbox, locker])).toEqual(mailbox);
  expect(projectMethodPhotoSize([mailbox, mailbox, { width: 500, height: 250 }])).toEqual(mailbox);
  expect(projectMethodPhotoSize([mailbox, { width: 800, height: 800 }, locker])).toEqual(locker);
  expect(smallestFittingProjectMethodSize([mailbox, mailbox, locker])).toEqual(locker);
  expect(smallestFittingProjectMethodSize([mailbox, mailbox, { width: 500, height: 250 }])).toEqual({ width: 250, height: 250 });
  expect(smallerProjectMethodPhotos([mailbox, locker, locker], mailbox)).toEqual([locker, locker]);
});

it('prefers options from the modal size group when suggesting initial samples', () => {
  const makeOpt = (id: string, width: number, height: number) => ({
    sample: { id, width, height, originalByteDigest: `digest-${id}` },
  });
  const options = [
    makeOpt('m1', 1000, 1000),
    makeOpt('m2', 1000, 1000),
    makeOpt('m3', 1000, 1000),
    makeOpt('s1', 320, 320),
    makeOpt('s2', 320, 320),
  ];
  expect(preferModalSizeProjectMethodOptions(options, options.map(o => o.sample)).map(o => o.sample.id))
    .toEqual(['m1', 'm2', 'm3']);

  // Falls back to all options when fewer than 3 distinct modal photos exist.
  const sparse = [makeOpt('m1', 1000, 1000), makeOpt('m2', 1000, 1000), makeOpt('s1', 320, 320)];
  expect(preferModalSizeProjectMethodOptions(sparse, sparse.map(o => o.sample)).map(o => o.sample.id))
    .toEqual(['m1', 'm2', 's1']);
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

it('groups catalogue product sizes within tolerance and keeps room scenes and odd shapes in others', () => {
  const photos = [
    ...Array.from({ length: 43 }, (_, index) => ({ id: `m-${index}`, width: 1000, height: 1000 })),
    ...Array.from({ length: 60 }, (_, index) => ({ id: `l-${index}`, width: 320, height: 320 })),
    ...Array.from({ length: 6 }, (_, index) => ({ id: `l420-${index}`, width: 420, height: 420 })),
    ...Array.from({ length: 3 }, (_, index) => ({ id: `diagram-${index}`, width: 525, height: 639 })),
    { id: 'tall', width: 543, height: 1000 },
    ...Array.from({ length: 9 }, (_, index) => ({ id: `room-${index}`, width: 1775, height: 1087 })),
  ];
  const split = projectMethodSizeSplit(photos);
  expect(split.groups).toHaveLength(2);
  expect(split.groups[0]).toMatchObject({ displaySize: mailbox, size: mailbox });
  expect(split.groups[0]!.photoIds).toHaveLength(43);
  expect(split.groups[1]).toMatchObject({ displaySize: locker, size: locker });
  expect(split.groups[1]!.photoIds).toHaveLength(66);
  expect(split.otherIds).toHaveLength(13);
  expect(matchingProjectMethodSizeGroup({ width: 1600, height: 1600 }, ['m-0', 'm-1', 'm-2'], split.groups)).toBe(split.groups[0]);
  expect(matchingProjectMethodSizeGroup(locker, ['ext-1'], split.groups)).toBe(split.groups[1]);
});
