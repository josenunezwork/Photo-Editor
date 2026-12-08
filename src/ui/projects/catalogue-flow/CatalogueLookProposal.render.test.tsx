// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { lookChipView } from './catalogueLookChips';
import { CatalogueLookProposal } from './CatalogueLookProposal';

// The panel's drawing, with its hook faked: what each chip group, the frames and the notice look like for given state.
const mocks = vi.hoisted(() => ({ proposal: {} as Record<string, unknown> }));
vi.mock('./useCatalogueLookProposal', () => ({ useCatalogueLookProposal: () => mocks.proposal }));

const photoSize = { width: 4000, height: 3000 };
const settings: HandBuiltMethodSettings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.25, size: photoSize };
const project = { id: 'shop', documents: [] } as unknown as LibraryProject;

function setup(change: { readonly settings?: HandBuiltMethodSettings; readonly others?: number } = {}) {
  const current = change.settings ?? settings;
  const adoptSettings = vi.fn();
  mocks.proposal = {
    availability: 'available', ready: true, committing: false, starting: null, note: null, message: null, runCount: 14,
    step: { kind: 'ready' }, canAdjust: true, adjust: vi.fn(), undoChange: vi.fn(), applyToAll: vi.fn(), handoff: {}, adoptSettings,
    chips: { view: lookChipView(current, photoSize), adjusted: true, busy: false, fresh: true, canUndo: false, lastShown: new Map() },
    authoring: { samples: ['a', 'b', 'c'], trials: [], previousTrials: [], trialProgress: null, version: null, settings: current,
      documentById: new Map(), sizeChoice: change.others ? { kind: 'all', photoIds: [], otherPhotoIds: Array.from({ length: change.others }, (_, i) => `o${i}`) } : null },
  };
  return adoptSettings;
}
const renderPanel = (extra: Partial<Parameters<typeof CatalogueLookProposal>[0]> = {}) =>
  render(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} {...extra} />);

beforeEach(() => { setup(); });
afterEach(() => cleanup());

it('names each chip group in a small caption and keeps the groups in one row', () => {
  renderPanel();
  const row = document.querySelector('[data-catalogue-look-chips]')!;
  for (const [group, caption] of [['size', COPY.chipSizeCaption], ['background', COPY.chipBackgroundCaption], ['room', COPY.chipRoomCaption]] as const) {
    expect(within(row.querySelector<HTMLElement>(`[data-catalogue-look-chip-group="${group}"]`)!).getByText(caption)).toBeTruthy();
  }
});

it('shows the soft shadow toggle as pressed with a check, and plain when off', () => {
  const { unmount } = renderPanel();
  const off = screen.getByRole('button', { name: COPY.softShadow });
  expect(off.getAttribute('aria-pressed')).toBe('false');
  expect(off.querySelector('svg')).toBeNull();
  unmount();
  setup({ settings: { ...settings, shadow: 'add' } });
  renderPanel();
  const on = screen.getByRole('button', { name: COPY.softShadow });
  expect(on.getAttribute('aria-pressed')).toBe('true');
  expect(on.querySelector('svg')).not.toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.shadowAdded);
});

it('gives both frames of a pair the same hairline and radius', () => {
  renderPanel();
  const frames = [...document.querySelectorAll('[data-catalogue-look-proposal-sample="a"] figure')];
  expect(frames).toHaveLength(2);
  const shared = (frame: Element) => [...frame.classList].filter(name => /^(rounded|border)/.test(name)).sort().join(' ');
  expect(shared(frames[0]!)).toContain('border');
  expect(shared(frames[0]!)).toBe(shared(frames[1]!));
});

it('mentions photos of another size only while the look keeps the photos\' size, and says what happens to them', () => {
  setup({ others: 4 });
  const { unmount } = renderPanel();
  expect(screen.getByText(COPY.otherSizes(4))).toBeTruthy();
  expect(COPY.otherSizes(4)).toMatch(/own size.*check/);
  unmount();
  setup({ others: 4, settings: { ...settings, size: { width: 2000, height: 2000 } } });
  renderPanel();
  expect(screen.queryByText(COPY.otherSizes(4))).toBeNull();
});

it('stays mounted but out of sight while the dialog is open, and hands adopted settings to the hook once', () => {
  const adoptSettings = setup();
  const { rerender } = renderPanel({ suspended: true });
  expect(document.querySelector('[data-catalogue-look-proposal]')!.classList.contains('hidden')).toBe(true);
  const next = { ...settings, margin: 0.4 };
  rerender(<CatalogueLookProposal adopt={{ id: 1, settings: next }} onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  expect(document.querySelector('[data-catalogue-look-proposal]')!.classList.contains('hidden')).toBe(false);
  expect(adoptSettings).toHaveBeenCalledTimes(1);
  expect(adoptSettings).toHaveBeenCalledWith(next);
  rerender(<CatalogueLookProposal adopt={{ id: 1, settings: next }} onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
  expect(adoptSettings).toHaveBeenCalledTimes(1);
});
