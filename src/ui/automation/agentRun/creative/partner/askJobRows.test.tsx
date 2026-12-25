// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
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
