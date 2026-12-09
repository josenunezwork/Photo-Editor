// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { LOOK_PROPOSAL_STORAGE_KEY, lookProposalDismissed, setLookProposalDismissed, subscribeLookProposalDismissals } from './catalogueLookProposalMemory';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

it('remembers Not Now per project and brings it back on request', () => {
  const listener = vi.fn();
  const off = subscribeLookProposalDismissals(listener);
  expect(lookProposalDismissed('a')).toBe(false);
  setLookProposalDismissed('a', true);
  expect(lookProposalDismissed('a')).toBe(true);
  expect(lookProposalDismissed('b')).toBe(false);
  expect(JSON.parse(localStorage.getItem(LOOK_PROPOSAL_STORAGE_KEY)!)).toEqual(['a']);
  setLookProposalDismissed('a', false);
  expect(lookProposalDismissed('a')).toBe(false);
  expect(listener).toHaveBeenCalledTimes(2);
  off();
});

it('never re-runs the suggestion when storage cannot be read', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => undefined });
  expect(lookProposalDismissed('a')).toBe(true);
});

it('reads a damaged value as nothing dismissed', () => {
  localStorage.setItem(LOOK_PROPOSAL_STORAGE_KEY, '{not json');
  expect(lookProposalDismissed('a')).toBe(false);
});
