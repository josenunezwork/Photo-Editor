// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { readAskPhotoFacts } from '@/ui/canvas/agent/partner/askPhotoFacts';
import { askRemovalTarget } from './askCopy';
import { AskJobList } from './AskJobList';
import { askJobList, type AskJobListInput } from './askJobRows';
import { fitAskStarters, type AskStarterFit } from './askStarterFit';

afterEach(cleanup);

const FULL = ['clean-up', 'white-background', 'remove', 'blur-background', 'shadow', 'looks'];
const ids = (input: Partial<AskJobListInput> = {}) => askJobList({ text: '', engine: 'off', ...input })?.map(row => row.id);
const fit = (backdrop: 'white' | 'light' | null, read = true): AskStarterFit => fitAskStarters({ photoId: 'photo', facts: read ? { transparent: false, backdrop } : null,
  subjectStatus: 'ready', rules: { protectLabelColours: false, protectWhiteBackground: false }, wants: { background: null, shadow: null } });

it('gives a left-out job’s place to a plain fix and moves no other row', () => {
  expect(ids()).toEqual(FULL);
  expect(ids({ recent: ['blur-background'] })).toEqual(['clean-up', 'white-background', 'remove', 'contrast', 'shadow', 'looks']);
  expect(ids({ recent: ['blur-background', 'clean-up'] })).toEqual(['brighter', 'white-background', 'remove', 'contrast', 'shadow', 'looks']);
});

it('asks this device for what it can do where there is no engine', () => {
  const rows = askJobList({ text: '', engine: 'off' })!;
  expect(rows.find(row => row.id === 'remove')).toMatchObject({ action: 'write', text: 'Remove ', engine: false, paid: false, tag: null });
  expect(rows.find(row => row.id === 'shadow')).toMatchObject({ action: 'send', text: 'Add a soft contact shadow under the product', engine: false, tag: null });
  expect(askJobList({ text: '', engine: 'on' })!.find(row => row.id === 'remove')).toMatchObject({ engine: true, paid: true, tag: 'Paid' });
});

it('keeps the order of a photo it has read through edits and reopening, and shows another photo its own', () => {
  const list = (open: boolean, value: AskStarterFit) => <AskJobList text="" open={open} engine="off" fit={value} onPick={() => {}} onClose={() => {}} />;
  const { container, rerender } = render(list(true, fit(null, false)));
  const shown = () => [...container.querySelectorAll<HTMLElement>('[data-ask-job-row]')].map(row => row.dataset.askJobRow);
  expect(shown()).toEqual(FULL);
  rerender(list(false, fit(null)));
  rerender(list(true, fit(null)));
  // An edit makes the edges read as a light backdrop: White background would lead, and Blur has nothing to blur.
  rerender(list(false, fit('light')));
  rerender(list(true, fit('light')));
  expect(shown()).toEqual(['clean-up', 'white-background', 'remove', 'contrast', 'shadow', 'looks']);
  rerender(list(true, { ...fit('light'), photoId: 'another' }));
  expect(shown()[0]).toBe('white-background');
});

it('hides photo edits only on truly blank canvases, not translucent or sparse layers', () => {
  const blank = new Uint8Array(20 * 20 * 4);
  expect(readAskPhotoFacts({ width: 20, height: 20, data: blank }).empty).toBe(true);
  const blankFit = fitAskStarters({ photoId: 'blank', facts: readAskPhotoFacts({ width: 20, height: 20, data: blank }),
    subjectStatus: 'ready', rules: { protectLabelColours: false, protectWhiteBackground: false }, wants: { background: null, shadow: null } });
  expect(askJobList({ text: '', engine: 'off', fit: blankFit })).toBeNull();

  const translucent = new Uint8Array(20 * 20 * 4);
  for (let i = 3; i < translucent.length; i += 4) translucent[i] = 80;
  expect(readAskPhotoFacts({ width: 20, height: 20, data: translucent }).empty).toBeUndefined();

  const sparse = new Uint8Array(20 * 20 * 4);
  sparse[3] = 255;
  expect(readAskPhotoFacts({ width: 20, height: 20, data: sparse }).empty).toBeUndefined();

  expect(askRemovalTarget('take the person out')).toBe('person');
  expect(askRemovalTarget('take the yellow cast out')).toBeNull();
});

it('offers Add a shadow on-device only when the photo can take a contact shadow', () => {
  // Busy colourful scene (checkerboard pixels): on-device contact shadow refuses, so it is hidden off-engine.
  const busy = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      const i = (y * 64 + x) * 4;
      const odd = ((x >> 2) + (y >> 2)) & 1;
      busy[i] = odd ? 220 : 35; busy[i + 1] = odd ? 70 : 180; busy[i + 2] = odd ? 40 : 210; busy[i + 3] = 255;
    }
  }
  const busyFacts = readAskPhotoFacts({ width: 64, height: 64, data: busy });
  expect(busyFacts.shadowEligible).toBe(false);
  const busyFit = fitAskStarters({ photoId: 'busy', facts: busyFacts, subjectStatus: 'ready',
    rules: { protectLabelColours: false, protectWhiteBackground: false }, wants: { background: null, shadow: null } });
  expect(askJobList({ text: '', engine: 'off', fit: busyFit })?.map(row => row.id)).not.toContain('shadow');
  expect(askJobList({ text: '', engine: 'on', fit: busyFit })?.map(row => row.id)).toContain('shadow');

  // Plain white backdrop on a flat raster: Add a shadow is offered; on a multi-layer photo it is hidden on-device.
  const plain = new Uint8Array(64 * 64 * 4).fill(255);
  for (let y = 16; y < 44; y += 1) for (let x = 20; x < 44; x += 1) {
    const i = (y * 64 + x) * 4;
    plain[i] = 60; plain[i + 1] = 80; plain[i + 2] = 110;
  }
  expect(readAskPhotoFacts({ width: 64, height: 64, data: plain }, { flatRaster: true }).shadowEligible).toBe(true);
  expect(readAskPhotoFacts({ width: 64, height: 64, data: plain }, { flatRaster: false }).shadowEligible).toBe(false);
});
