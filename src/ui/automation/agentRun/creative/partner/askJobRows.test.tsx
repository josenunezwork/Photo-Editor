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
