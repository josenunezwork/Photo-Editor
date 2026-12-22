// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useLibraryStore } from '@/state/libraryStore';
import type { LibraryProject } from '@/lib/library/types';
import { readProjectBriefDraftStatus } from './projectBriefDrafts';
import { discardProjectBriefDraft, markProjectBriefDraft, retainProjectBriefDraft } from './projectBriefDraftWrites';

const draft = (objective: string) => ({ objective, keep: '', avoid: '', successChecks: '' });
const leaving = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
const initial = useLibraryStore.getState().projects;
beforeEach(() => useLibraryStore.setState({ projects: [{ id: 'here' } as LibraryProject] }));
afterEach(() => {
  discardProjectBriefDraft('here');
  discardProjectBriefDraft('gone');
  useLibraryStore.setState({ projects: initial });
});

it('asks before the tab closes over unsaved instructions, and only then', () => {
  expect(leaving()).toBe(false);
  retainProjectBriefDraft('here', draft('a'), 'blocked');
  expect(leaving()).toBe(true);
  discardProjectBriefDraft('here');
  expect(leaving()).toBe(false);
});

it('does not hold the tab for a deleted project', () => {
  retainProjectBriefDraft('gone', draft('a'), 'failed');
  expect(leaving()).toBe(false);
});

it('ignores the outcome of an older save once newer words are typed', () => {
  const older = draft('a'), newer = draft('b');
  retainProjectBriefDraft('here', older, 'saving');
  retainProjectBriefDraft('here', newer, 'queued');
  markProjectBriefDraft('here', older, 'failed');
  discardProjectBriefDraft('here', older);
  expect(readProjectBriefDraftStatus('here')).toBe('queued');
});
