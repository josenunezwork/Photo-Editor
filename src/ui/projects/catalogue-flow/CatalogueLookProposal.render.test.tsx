// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CATALOGUE_LOOK_PREVIEW_COPY as PREVIEW_COPY } from './catalogueLookPreviewCopy';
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
    step: { kind: 'ready' }, canAdjust: true, adjust: vi.fn(), undoChange: vi.fn(), reviseByWords: vi.fn(), applyToAll: vi.fn(), handoff: {}, adoptSettings,
    chips: { view: lookChipView(current, photoSize), adjusted: true, busy: false, fresh: true, canUndo: false, lastShown: new Map() },
    authoring: { samples: ['a', 'b', 'c'], trials: [], previousTrials: [], trialProgress: null, version: null, settings: current,
      documentById: new Map(), sizeChoice: change.others ? { kind: 'all', photoIds: [], otherPhotoIds: Array.from({ length: change.others }, (_, i) => `o${i}`) } : null },
  };
  return adoptSettings;
}
const renderPanel = (extra: Partial<Parameters<typeof CatalogueLookProposal>[0]> = {}) =>
  render(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} {...extra} />);

beforeEach(() => { setup(); });
afterEach(() => { cleanup(); reportObjectModelDownload(null); });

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

it('shows a colour picked in the dialog as a chosen Custom chip carrying that colour', () => {
  setup({ settings: { ...settings, background: '#FFEEDD' } });
  renderPanel();
  const items = () => [...document.querySelectorAll<HTMLElement>('[data-catalogue-look-chip-group="background"] [data-state]')];
  const custom = items().find(el => el.getAttribute('aria-label') === COPY.customBackgroundLabel('#ffeedd'))!;
  expect(custom.dataset.state).toBe('on');
  expect(custom.textContent).toBe(COPY.customBackgroundChip);
  expect(custom.querySelector<HTMLElement>('[data-catalogue-look-custom-swatch]')!.style.backgroundColor).toBe('rgb(255, 238, 221)');
  expect(items().map(el => el.dataset.state)).toEqual(['off', 'off', 'on']);
  cleanup();
  // White or Light grey alone: no Custom chip.
  setup();
  renderPanel();
  expect(items().map(el => el.dataset.state)).toEqual(['on', 'off']);
});

it('shows the margin between Less Room and More Room, as the dialog does', () => {
  setup({ settings: { ...settings, margin: 0.125 } });
  renderPanel();
  const room = document.querySelector('[data-catalogue-look-chip-group="room"]')!;
  const parts = [...room.querySelectorAll('[data-catalogue-look-chip], [data-catalogue-look-room-value]')];
  expect(parts.map(el => el.textContent)).toEqual([COPY.lessRoom, '12.5%', COPY.moreRoom]);
});

it('reads the look summary\'s size from the same value as the Size chip', () => {
  // The sample photos' sizes are not known here, so the summary cannot lean on them: the chip alone says the look follows the photos.
  const { unmount } = renderPanel();
  expect(screen.getByRole('radio', { name: COPY.originalSizeChip }).getAttribute('aria-checked')).toBe('true');
  // The plain line names the shape; Original Size and the exact pixels sit under Details.
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.plainLandscape);
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).not.toContain('sample size');
  expect(document.querySelector('[data-catalogue-look-proposal-exact]')!.textContent).toContain(COPY.originalSize(4000, 3000));
  unmount();
  setup({ settings: { ...settings, size: { width: 2000, height: 2000 } } });
  renderPanel();
  expect(screen.getByRole('radio', { name: COPY.originalSizeChip }).getAttribute('aria-checked')).toBe('false');
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.plainSquare);
  expect(document.querySelector('[data-catalogue-look-proposal-exact]')!.textContent).toContain(COPY.size(2000, 2000));
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).not.toContain('Original size');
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

it('takes a typed change on Enter, shows its reply under the look line and keeps focus in the field', () => {
  setup();
  const reviseByWords = vi.fn(() => ({ kind: 'change', reply: 'Background white → light grey.' }));
  mocks.proposal.reviseByWords = reviseByWords;
  renderPanel();
  const field = screen.getByRole('textbox', { name: COPY.wordsLabel });
  field.focus();
  fireEvent.change(field, { target: { value: 'light grey' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(reviseByWords).toHaveBeenCalledWith('light grey');
  expect(document.querySelector('[data-catalogue-look-words-reply]')!.textContent).toBe('Background white → light grey.');
  expect((field as HTMLInputElement).value).toBe('');
  expect(document.activeElement).toBe(field);
  // A chip makes the reply stale, so it goes.
  fireEvent.click(screen.getByRole('button', { name: COPY.moreRoom }));
  expect(document.querySelector('[data-catalogue-look-words-reply]')!.textContent).toBe('');
});

it('answers a refusal calmly with up to three changes that can be made, and keeps the words for an edit', () => {
  setup();
  const reviseByWords = vi.fn((words: string) => words === 'make it pop'
    ? { kind: 'refusal', reply: 'Did not understand “make it pop”.', suggestions: ['light grey background', 'a bit more room', 'soft shadow'] }
    : { kind: 'change', reply: 'Margin 25% → 30%.' });
  mocks.proposal.reviseByWords = reviseByWords;
  renderPanel();
  const field = screen.getByRole('textbox', { name: COPY.wordsLabel }) as HTMLInputElement;
  fireEvent.change(field, { target: { value: 'make it pop' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(field.value).toBe('make it pop');
  const group = screen.getByRole('group', { name: COPY.wordsSuggestionsLabel });
  expect(within(group).getAllByRole('button')).toHaveLength(3);
  fireEvent.click(within(group).getByRole('button', { name: 'a bit more room' }));
  expect(reviseByWords).toHaveBeenLastCalledWith('a bit more room');
  expect(document.activeElement).toBe(field);
  expect(screen.queryByRole('group', { name: COPY.wordsSuggestionsLabel })).toBeNull();
  // The field is never disabled, so focus is not lost while the samples are tried again.
  expect(field.disabled).toBe(false);
});

it('says the look model is downloading, with its size and progress, before the sample count, and nothing once it is in', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'wait' },
    chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), trialProgress: { done: 0 } } };
  renderPanel();
  expect(screen.getByText(COPY.trying(0, 3))).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 88_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 50%')).toBeTruthy();
  expect(screen.queryByText(COPY.trying(0, 3))).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.queryByText(/Downloading the look model/)).toBeNull();
  expect(screen.getByText(COPY.trying(0, 3))).toBeTruthy();
});

it('says the look model is downloading in place of the batch start line, and the start line once it is in', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, starting: { done: 0, total: 12 } };
  renderPanel();
  expect(screen.getByText(COPY.starting(0, 12))).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 44_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 25%')).toBeTruthy();
  expect(screen.queryByText(COPY.starting(0, 12))).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.queryByText(/Downloading the look model/)).toBeNull();
  expect(screen.getByText(COPY.starting(0, 12))).toBeTruthy();
});

it('shows each untried sample as its own Before photo, dimmed, never a pasted subject or an empty frame', () => {
  const proposal = mocks.proposal as { authoring: Record<string, unknown> };
  proposal.authoring = {
    ...proposal.authoring,
    // A found subject no longer lifts out of the placeholder as a hard rectangle.
    exactSubjects: new Map([['b', { subjectConfidence: 0.9, subjectRefusal: null,
      framing: { sourceSize: { width: 400, height: 300 }, bounds: { x: 100, y: 30, width: 200, height: 240 } } }]]),
  };
  renderPanel();
  for (const id of ['a', 'b', 'c']) {
    const after = document.querySelectorAll(`[data-catalogue-look-proposal-sample="${id}"] figure`)[1]!;
    expect(after.textContent).not.toContain(COPY.waiting);
    const working = after.querySelector<HTMLElement>('[data-catalogue-look-proposal-working]')!;
    expect(working.dataset.catalogueLookProposalWorking).toBe('before');
    expect(working.dataset.catalogueLookProposalWorkingTurn).toBe('queued');
    expect(working.getAttribute('aria-label')).toBe(COPY.afterQueued(id));
    expect(working.querySelectorAll('[style*="clip-path"]')).toHaveLength(0);
  }
});

it('shows the look model download with three photos, in place of the too-few line, and that line once it is in', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'stuck', reason: 'too-few' },
    chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), samples: ['a', 'b'], suggested: ['a', 'b'] } };
  renderPanel();
  expect(screen.getByText(COPY.tooFew(2))).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 101_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 57%')).toBeTruthy();
  expect(screen.queryByText(COPY.tooFew(2))).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.getByText(COPY.tooFew(2))).toBeTruthy();
});

// The living preview and the glyph chips (ux-pjlookproposal).
const fakePixels = { width: 4, height: 4, rgba: new Uint8Array(64) };
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodComparison', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/ProjectMethodComparison')>(),
  prepareMethodComparison: () => ({ whole: { before: fakePixels, after: fakePixels } }),
}));

function withPassedSample() {
  const proposal = mocks.proposal as { authoring: Record<string, unknown> };
  proposal.authoring = { ...proposal.authoring, trials: [{ refId: 'a', trial: { result: { status: 'checks-passed', candidate: {} } } }] };
}

it('draws the look\'s background, crop and shadow as aria-hidden glyph chips beside the plain words', () => {
  setup({ settings: { ...settings, background: '#FFEEDD', margin: 0.125, shadow: 'add' } });
  renderPanel();
  const glyphs = document.querySelector<HTMLElement>('[data-catalogue-look-glyphs]')!;
  expect(glyphs.getAttribute('aria-hidden')).toBe('true');
  expect(glyphs.querySelector<HTMLElement>('[data-catalogue-look-glyph="background"] span')!.style.backgroundColor).toBe('rgb(255, 238, 221)');
  expect(glyphs.querySelector('[data-catalogue-look-glyph="crop"]')!.textContent).toBe('12.5%');
  expect(glyphs.querySelector('[data-catalogue-look-glyph="shadow-add"] svg')).not.toBeNull();
  // The words stay, for the screen reader.
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.shadowAdded);
  cleanup();
  setup();
  renderPanel();
  expect(document.querySelector('[data-catalogue-look-glyph^="shadow"]')).toBeNull();
});

it('rests on After with a Before tab, and no preview until a sample has a result', () => {
  renderPanel();
  expect(document.querySelector('[data-catalogue-look-preview]')).toBeNull();
  cleanup();
  withPassedSample();
  renderPanel();
  const preview = screen.getByRole('slider', { name: 'Preview of the look, before and after' });
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
  expect(document.querySelector<HTMLElement>('[data-catalogue-look-preview-before]')!.style.clipPath).toBe('inset(0 100% 0 0)');
  expect(document.querySelector<HTMLElement>('[data-catalogue-look-preview-tab]')!.textContent).toBe('Before');
});

it('wipes Before across the preview with the pointer, and rests again on leave', () => {
  withPassedSample();
  renderPanel();
  const preview = screen.getByRole('slider');
  preview.getBoundingClientRect = () => ({ left: 100, width: 50, top: 0, height: 50, right: 150, bottom: 50, x: 100, y: 0, toJSON: () => ({}) });
  const before = document.querySelector<HTMLElement>('[data-catalogue-look-preview-before]')!;
  // jsdom's PointerEvent drops clientX, so send a mouse event under the pointer event's name.
  fireEvent(preview, new MouseEvent('pointermove', { bubbles: true, clientX: 125 }));
  expect(before.style.clipPath).toBe('inset(0 50% 0 0)');
  expect(preview.getAttribute('aria-valuenow')).toBe('50');
  expect(document.querySelector<HTMLElement>('[data-catalogue-look-preview-tab]')!.style.opacity).toBe('0');
  fireEvent.pointerLeave(preview);
  expect(before.style.clipPath).toBe('inset(0 100% 0 0)');
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
});

it('scrubs the preview from the keyboard: focus opens it halfway, arrows move it, blur rests it', () => {
  withPassedSample();
  renderPanel();
  const preview = screen.getByRole('slider');
  const before = document.querySelector<HTMLElement>('[data-catalogue-look-preview-before]')!;
  fireEvent.focus(preview);
  expect(preview.getAttribute('aria-valuenow')).toBe('50');
  fireEvent.keyDown(preview, { key: 'ArrowRight' });
  expect(before.style.clipPath).toBe('inset(0 40% 0 0)');
  fireEvent.keyDown(preview, { key: 'End' });
  expect(preview.getAttribute('aria-valuenow')).toBe('100');
  fireEvent.keyDown(preview, { key: 'Home' });
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
  fireEvent.keyDown(preview, { key: 'ArrowRight' });
  fireEvent.blur(preview);
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
});

it('waits on six house-sheen frames, not grey pulses, before any sample exists', () => {
  (mocks.proposal.authoring as { samples: string[] }).samples = [];
  const { container } = renderPanel();
  expect(container.querySelectorAll('[data-skeleton-sheen]')).toHaveLength(6);
  expect(container.querySelector('.animate-pulse, [class*="animate-pulse"]')).toBeNull();
});

it('speaks the preview words from the copy module', () => {
  expect(PREVIEW_COPY.label).toBe('Preview of the look, before and after');
  expect([0, 4, 50, 96, 100].map(PREVIEW_COPY.valueText)).toEqual(['After', 'After', 'Before 50% across', 'Before', 'Before']);
  withPassedSample();
  renderPanel();
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe(PREVIEW_COPY.valueText(0));
});
