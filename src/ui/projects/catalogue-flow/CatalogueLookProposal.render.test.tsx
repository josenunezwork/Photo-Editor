// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { reportObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CATALOGUE_LOOK_PREVIEW_COPY as PREVIEW_COPY } from './catalogueLookPreviewCopy';
import { lookChipView } from './catalogueLookChips';
import { CatalogueLookProposal, LookPreview } from './CatalogueLookProposal';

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
/** The panel with its Adjust row open (where the chips, the marks and the exact numbers are), when there is one. */
const renderPanel = (extra: Partial<Parameters<typeof CatalogueLookProposal>[0]> = {}) => {
  const view = render(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} {...extra} />);
  const adjust = document.querySelector<HTMLElement>('[data-catalogue-look-adjust]');
  if (adjust) fireEvent.click(adjust);
  return view;
};

beforeEach(() => { setup(); });
afterEach(() => { cleanup(); reportObjectModelDownload(null); vi.useRealTimers(); });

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
  // The plain line names the shape; the Size chip says Original Size, and no third line repeats the settings.
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.plainLandscape);
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).not.toContain('sample size');
  expect(document.querySelector('[data-catalogue-look-adjust-row]')).not.toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-exact]')).toBeNull();
  expect(document.body.textContent).not.toContain(COPY.originalSize(4000, 3000));
  unmount();
  setup({ settings: { ...settings, size: { width: 2000, height: 2000 } } });
  renderPanel();
  expect(screen.getByRole('radio', { name: COPY.originalSizeChip }).getAttribute('aria-checked')).toBe('false');
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.plainSquare);
  expect(document.body.textContent).not.toContain(COPY.size(2000, 2000));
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

it('says the look model is downloading, with its size and progress, before the sample count, and nothing once it is in', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'wait' },
    chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), trialProgress: { done: 0 } } };
  renderPanel();
  expect(screen.getByText(COPY.trying(0, 3), { selector: 'p' })).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 88_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 50%', { selector: 'p' })).toBeTruthy();
  expect(screen.queryByText(COPY.trying(0, 3), { selector: 'p' })).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.queryByText(/Downloading the look model/)).toBeNull();
  expect(screen.getByText(COPY.trying(0, 3), { selector: 'p' })).toBeTruthy();
});

it('throttles model download live announcements to start, 25%, 50%, 75%, and completion while visible progress updates every chunk', () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'wait' },
    chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), trialProgress: { done: 0 } } };
  renderPanel();
  const emitted: string[] = [];
  const record = () => {
    const text = screen.getByRole('status').textContent ?? '';
    if (emitted.at(-1) !== text) emitted.push(text);
  };
  for (let pct = 1; pct <= 99; pct += 1) {
    vi.setSystemTime(pct * 20);
    act(() => reportObjectModelDownload({ loaded: pct * 1_000_000 + 1, total: 100_000_000 }));
    expect(screen.getByText(`Downloading the look model (100 MB, once)… ${pct}%`, { selector: 'p' })).toBeTruthy();
    record();
  }
  vi.setSystemTime(2_100);
  act(() => reportObjectModelDownload(null));
  record();
  expect(emitted).toEqual([
    'Downloading the look model (100 MB, once)… 1%',
    'Downloading the look model (100 MB, once)… 25%',
    'Downloading the look model (100 MB, once)… 50%',
    'Downloading the look model (100 MB, once)… 75%',
    COPY.trying(0, 3),
  ]);
});

it('says the look model is downloading in place of the batch start line, and the start line once it is in', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, starting: { done: 0, total: 12 } };
  renderPanel();
  expect(screen.getByText(COPY.starting(0, 12), { selector: 'p' })).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 44_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 25%', { selector: 'p' })).toBeTruthy();
  expect(screen.queryByText(COPY.starting(0, 12), { selector: 'p' })).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.queryByText(/Downloading the look model/)).toBeNull();
  expect(screen.getByText(COPY.starting(0, 12), { selector: 'p' })).toBeTruthy();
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
  expect(screen.getByText(COPY.tooFew(2), { selector: 'p' })).toBeTruthy();
  act(() => reportObjectModelDownload({ loaded: 101_000_000, total: 176_000_000 }));
  expect(screen.getByText('Downloading the look model (176 MB, once)… 57%', { selector: 'p' })).toBeTruthy();
  expect(screen.queryByText(COPY.tooFew(2), { selector: 'p' })).toBeNull();
  act(() => reportObjectModelDownload(null));
  expect(screen.getByText(COPY.tooFew(2), { selector: 'p' })).toBeTruthy();
});

// The living preview and the glyph chips (ux-pjlookproposal).
const fakePixels = { width: 4, height: 4, rgba: new Uint8Array(64) };
vi.mock('@/ui/projects/project-methods-lazy/ProjectMethodComparison', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/ProjectMethodComparison')>(),
  prepareMethodComparison: () => ({ whole: { before: fakePixels, after: fakePixels } }),
}));

const renderPreview = () => render(<LookPreview pixels={{ before: fakePixels, after: fakePixels }} />);

it('shows the look once in the Adjust row: the chips, with no swatch, second percentage chip or third line of words', () => {
  setup({ settings: { ...settings, background: '#FFEEDD', margin: 0.125, shadow: 'add' } });
  renderPanel();
  const row = document.querySelector<HTMLElement>('[data-catalogue-look-adjust-row]')!;
  expect(row.querySelector('[data-catalogue-look-glyphs], [data-catalogue-look-glyph]')).toBeNull();
  expect(row.querySelector('[data-catalogue-look-chips]')).not.toBeNull();
  expect(row.querySelector('[data-catalogue-look-proposal-exact]')).toBeNull();
  expect(row.textContent).not.toContain(COPY.margin(12.5));
  // The chips are the row's only child.
  expect([...row.children].map(child => child.tagName)).toEqual(['DIV']);
  // One name for the offer, the one the rest of the project page uses.
  expect(document.getElementById('catalogue-look-proposal-title')!.textContent).toBe('Suggested look');
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.textContent).toContain(COPY.shadowAdded);
});

it('rests the preview on After and says After, and keeps it out of the strip (the pairs are there)', () => {
  renderPanel();
  expect(document.querySelector('[data-catalogue-look-preview]')).toBeNull();
  cleanup();
  renderPreview();
  const preview = screen.getByRole('slider', { name: 'Preview of the look, before and after' });
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
  expect(document.querySelector<HTMLElement>('[data-catalogue-look-preview-before]')!.style.clipPath).toBe('inset(0 100% 0 0)');
  expect(document.querySelector<HTMLElement>('[data-catalogue-look-preview-tab]')!.textContent).toBe('After');
});

it('wipes Before across the preview with the pointer, and rests again on leave', () => {
  renderPreview();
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
  renderPreview();
  const preview = screen.getByRole('slider');
  const before = document.querySelector<HTMLElement>('[data-catalogue-look-preview-before]')!;
  fireEvent.focus(preview);
  expect(preview.getAttribute('aria-valuenow')).toBe('50');
  fireEvent.keyDown(preview, { key: 'ArrowRight' });
  expect(before.style.clipPath).toBe('inset(0 40% 0 0)');
  fireEvent.keyDown(preview, { key: 'End' });
  expect(preview.getAttribute('aria-valuenow')).toBe('100');
  const tab = document.querySelector<HTMLElement>('[data-catalogue-look-preview-tab]')!;
  expect([tab.textContent, tab.style.opacity]).toEqual(['Before', '1']);
  fireEvent.keyDown(preview, { key: 'Home' });
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
  fireEvent.keyDown(preview, { key: 'ArrowRight' });
  fireEvent.blur(preview);
  expect(preview.getAttribute('aria-valuenow')).toBe('0');
});

it('waits on the first three photos beside house-sheen frames, not black boxes or grey pulses, before any sample exists', () => {
  (mocks.proposal.authoring as { samples: string[] }).samples = [];
  const { container } = renderPanel({ project: { ...project, documents: ['a', 'b', 'c', 'd'].map(id => ({ id, title: id })) } as unknown as typeof project });
  expect(container.querySelectorAll('[data-catalogue-look-proposal-stand-in]')).toHaveLength(3);
  expect(container.querySelectorAll('[data-skeleton-sheen]')).toHaveLength(3);
  expect(container.querySelector('[data-catalogue-look-proposal-after-to-come]')).toBeNull();
  expect(container.querySelector('.animate-pulse, [class*="animate-pulse"]')).toBeNull();
});

it('speaks the preview words from the copy module', () => {
  expect(PREVIEW_COPY.label).toBe('Preview of the look, before and after');
  expect([0, 4, 50, 96, 100].map(PREVIEW_COPY.valueText)).toEqual(['After', 'After', 'Before 50% across', 'Before', 'Before']);
  renderPreview();
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe(PREVIEW_COPY.valueText(0));
});

it('leaves the next step to the page’s Download while the model is not here: no second button, no second sentence', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'wait' }, chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), samples: [], version: null } };
  mocks.proposal.waitsForModel = true;
  const withPhotos = { ...project, documents: [{ id: 'a', title: 'A' }] } as unknown as typeof project;
  const { unmount } = renderPanel({ project: withPhotos, modelReady: false });
  // The page's question says why and holds the filled button, whether it asks or failed.
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-until-kept]')).toBeNull();
  expect(document.body.textContent).not.toMatch(/Download/);
  expect(document.body.textContent).not.toContain(COPY.choosingSamples);
  // Nothing is being made while it waits, so the empty frames stay still (re-look low 6).
  expect(document.querySelector('[data-skeleton-sheen]')).toBeNull();
  unmount();
  // Answered: the suggestion goes on with its own words.
  mocks.proposal.waitsForModel = false;
  renderPanel({ project: withPhotos, modelReady: true });
  expect(document.body.textContent).toContain(COPY.choosingSamples);
  expect(document.querySelector('[data-skeleton-sheen]')).not.toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).not.toBeNull();
});

it('draws an empty dashed After beside each photo, and seats the page’s question in the card, only until the model is here', () => {
  setup();
  mocks.proposal = { ...mocks.proposal, ready: false, step: { kind: 'wait' }, chips: { ...(mocks.proposal.chips as object), adjusted: false },
    authoring: { ...(mocks.proposal.authoring as object), samples: [], version: null } };
  const question = <p>Page question</p>;
  const withPhoto = { ...project, documents: [{ id: 'a', title: 'A' }] } as unknown as typeof project;
  const toCome = () => document.querySelectorAll('[data-catalogue-look-proposal-after-to-come]');
  mocks.proposal.waitsForModel = true;
  const { unmount } = renderPanel({ project: withPhoto, modelReady: false, modelQuestion: question });
  expect(document.querySelector('[data-catalogue-look-proposal-model-question]')?.textContent).toBe('Page question');
  expect(toCome().length).toBeGreaterThan(0);
  // The photo dimmed in the After frame read as the look itself being a dark picture.
  for (const after of toCome()) expect(after.querySelector('img, canvas')).toBeNull();
  unmount();
  // No photo here can need the model, so it is not here and nothing asks for it either.
  mocks.proposal.waitsForModel = false;
  const plain = renderPanel({ project: withPhoto, modelReady: false, modelQuestion: question });
  expect(document.querySelector('[data-catalogue-look-proposal-model-question]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).not.toBeNull();
  plain.unmount();
  renderPanel({ project: withPhoto, modelReady: true, modelQuestion: question });
  expect(document.querySelector('[data-catalogue-look-proposal-model-question]')).toBeNull();
  expect(toCome()).toHaveLength(0);
});

it('shows a sample refused for enlarging its product as waiting while the automatic sizing fix is still to come', () => {
  const refused = { refId: 'b', reason: 'This size and margin would enlarge the product.', enlargementFraming: [{}],
    trial: { result: { status: 'needs-check', receipt: { failures: [] } } } };
  const proposal = mocks.proposal as { authoring: Record<string, unknown>; chips: Record<string, unknown> } & Record<string, unknown>;
  proposal.chips = { ...proposal.chips, adjusted: false };
  proposal.ready = false;
  proposal.step = { kind: 'sizing-fix' };
  proposal.authoring = { ...proposal.authoring, trials: [refused] };
  proposal.sizingFixAhead = true;
  renderPanel();
  const pair = document.querySelector<HTMLElement>('[data-catalogue-look-proposal-sample="b"]')!;
  expect(pair.textContent).not.toContain('would enlarge');
  // With no repair left to make, the same sample says why it failed.
  cleanup();
  proposal.sizingFixAhead = false;
  proposal.step = { kind: 'stuck', reason: 'failed-samples' };
  renderPanel();
  expect(document.querySelector('[data-catalogue-look-proposal-sample="b"]')!.textContent).toContain('would enlarge');
});

it('steps through the samples in the larger view with the buttons and the arrow keys, skipping one with no picture', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.stubGlobal('ImageData', class {});
  const frame = { width: 1, height: 1, rgba: new Uint8Array(4) };
  const passed = (refId: string) => ({ refId, reason: null, trial: { result: { status: 'checks-passed', candidate: {
    transform: { scale: 1, translateX: 0, translateY: 0 }, source: frame, preview: frame, width: 1, height: 1 } } } });
  const proposal = mocks.proposal as { authoring: Record<string, unknown>; chips: Record<string, unknown> };
  proposal.chips = { ...proposal.chips, adjusted: false };
  proposal.authoring = { ...proposal.authoring, trials: [passed('a'), { refId: 'b', reason: 'No result', trial: { result: { status: 'needs-check', receipt: { failures: [] } } } }, passed('c')] };
  try {
    const { rerender } = renderPanel();
    const opener = screen.getByRole('button', { name: COPY.enlarge('a') });
    opener.focus();
    fireEvent.click(opener);
    expect(within(screen.getByRole('dialog', { name: COPY.largeTitle('a') })).getByText(COPY.largePosition(1, 2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.largeNext }));
    expect(within(screen.getByRole('dialog', { name: COPY.largeTitle('c') })).getByText(COPY.largePosition(2, 2))).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: COPY.largeTitle('a') })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByRole('dialog', { name: COPY.largeTitle('c') })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.largePrevious }));
    expect(screen.getByRole('dialog', { name: COPY.largeTitle('a') })).toBeTruthy();
    // A sample that loses its picture closes the view, and getting one again does not reopen it.
    const panel = <CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />;
    const trials = proposal.authoring.trials;
    proposal.authoring = { ...proposal.authoring, trials: [] };
    rerender(panel);
    expect(screen.queryByRole('dialog')).toBeNull();
    proposal.authoring = { ...proposal.authoring, trials };
    rerender(<CatalogueLookProposal onChange={vi.fn()} onNotNow={vi.fn()} onStarted={vi.fn()} project={project} />);
    expect(screen.getByRole('button', { name: COPY.enlarge('a') })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally { vi.unstubAllGlobals(); vi.restoreAllMocks(); }
});

it('holds Undo Change, Fill More, Smaller Size and Keep Logos with the reason that holds them, and lets them work once free', () => {
  const proposal = mocks.proposal as Record<string, unknown> & { chips: object; authoring: object };
  const fillMore = vi.fn(); const choose = vi.fn();
  const revise = vi.fn();
  proposal.chips = { ...proposal.chips, canUndo: true, revise };
  proposal.marginWhy = { percent: 29, fillMore, smallerSize: { choice: 'photos', choose } };
  // Stuck on samples whose logo could not be confirmed, so Keep Logos As They Are is offered.
  proposal.authoring = { ...proposal.authoring, settings: { ...settings, logos: { policy: 'remove' } },
    trials: [{ refId: 'a', trial: { result: { status: 'needs-check', receipt: { failures: ['logo-uncertain'] } } } }] };
  proposal.step = { kind: 'stuck', reason: 'failed-samples' };
  proposal.ready = false;
  const buttons = () => ['[data-catalogue-look-undo]', '[data-catalogue-look-proposal-fill-more]',
    '[data-catalogue-look-proposal-smaller-size]', '[data-catalogue-look-proposal-keep-logos]']
    .map(selector => document.querySelector<HTMLButtonElement>(selector)!);
  const pressAll = () => { for (const button of buttons()) fireEvent.click(button); };
  const calls = () => [proposal.undoChange, fillMore, choose, revise].map(fn => (fn as ReturnType<typeof vi.fn>).mock.calls.length);

  for (const [committing, reason] of [[false, COPY.adjustWaitSamples], [true, COPY.adjustWaitSaving]] as const) {
    proposal.canAdjust = false; proposal.committing = committing;
    renderPanel();
    for (const button of buttons()) {
      // Focusable and announced as unavailable, with its reason, never a silent native disabled.
      expect(button.disabled).toBe(false);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.title).toBe(reason);
    }
    pressAll();
    expect(calls()).toEqual([0, 0, 0, 0]);
    cleanup();
  }

  proposal.canAdjust = true; proposal.committing = false;
  renderPanel();
  for (const button of buttons()) {
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    expect(button.hasAttribute('title')).toBe(false);
  }
  pressAll();
  expect(calls()).toEqual([1, 1, 1, 1]);
});

it('asks for the model with its own Download when a press was refused for want of it, unless the page already asks', async () => {
  localStorage.clear();
  vi.stubGlobal('caches', { match: async () => undefined });
  setup();
  const dismissModelAsk = vi.fn();
  const applyWithoutModel = vi.fn();
  Object.assign(mocks.proposal, { asksForModel: true, dismissModelAsk, applyWithoutModel });
  const { unmount } = renderPanel({ modelReady: true });
  expect(await screen.findByRole('button', { name: 'Download' })).toBeTruthy();
  expect(document.body.textContent).toContain('this look needs a one-time 176 MB download. It runs on this device.');
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).toBeNull();
  fireEvent.click(document.querySelector('[data-object-model-ask-control="not-now"]')!);
  expect(applyWithoutModel).toHaveBeenCalledTimes(1);
  expect(dismissModelAsk).not.toHaveBeenCalled();
  unmount();
  // After it the button is back, with what a press does now.
  Object.assign(mocks.proposal, { asksForModel: false, appliesWithoutModel: true });
  const skipped = renderPanel({ modelReady: true });
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).not.toBeNull();
  expect(document.body.textContent).toContain('Apply works without the download. Photos that need it will wait for a check.');
  skipped.unmount();
  Object.assign(mocks.proposal, { asksForModel: true, appliesWithoutModel: false, waitsForModel: true });
  renderPanel({ modelReady: false });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(screen.queryByRole('button', { name: 'Download' })).toBeNull();
  vi.unstubAllGlobals();
});
