// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { lookChipView } from './catalogueLookChips';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { CatalogueLookProposal, lookSummary, plainLookSummary } from './CatalogueLookProposal';
import { LOOK_ONE_ROW_MIN_WIDTH } from './lookProposalLayout';
import { GHOST, TEXT_LINK } from '@/ui/projects/projectButtonStyles';
import { askProjectStanding } from '@/ui/projects/askProjectStanding';
import { askProjectLookPort } from '@/ui/automation/agentRun/creative/partner/host/askProjectLookPort';

const mocks = vi.hoisted(() => ({ proposal: {} as Record<string, unknown> }));
vi.mock('./useCatalogueLookProposal', () => ({ useCatalogueLookProposal: () => mocks.proposal }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodHandBuilt', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodHandBuilt')>(),
  handBuiltSettingsOf: (v: { settings?: unknown }) => v.settings ?? null,
}));
afterEach(cleanup);

const settings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.25, size: { width: 4000, height: 3000 } } as HandBuiltMethodSettings;

it('names the photos\' own size instead of a bare large number', () => {
  expect(lookSummary(settings, true)).toBe('White background · Original size (4000 × 3000 px) · 25% margin');
  expect(lookSummary(settings)).toBe('White background · 4000 × 3000 px · 25% margin');
});

it('says the look in a word or two per part, with no pixels or percentages', () => {
  const square = { ...settings, margin: 0.075, size: { width: 2000, height: 2000 } };
  expect(plainLookSummary(square)).toBe('White · Square · Tight framing');
  expect(plainLookSummary(settings)).toBe('White · Landscape · Roomy framing');
  expect(plainLookSummary({ ...settings, size: { width: 1024, height: 1536 } })).toBe('White · Portrait · Roomy framing');
  expect(plainLookSummary({ ...settings, margin: 0.15 })).toBe('White · Landscape · Medium framing');
  expect(plainLookSummary({ ...square, shadow: 'add' })).toBe('White · Square · Tight framing · soft shadow');
});

it('keeps the status lines short and counts the photos it found a product in', () => {
  expect(COPY.marginWidened(21)).toBe('Margin 21%, so nothing is enlarged');
  expect(COPY.tooFew(0)).toBe('Found a product in no photos. Use Looks… at the top to pick samples.');
  expect(COPY.tooFew(1)).toBe('Found a product in only 1 photo. Use Looks… at the top to pick samples.');
  expect(COPY.tooFew(2)).toBe('Found a product in only 2 photos. Use Looks… at the top to pick samples.');
  expect(COPY.afterQueued('Vase')).toBe('Vase after, waiting');
});

// The strip (look-fits): one row, no text field, the chips behind Adjust.
const project = { id: 'shop', documents: [] } as unknown as LibraryProject;
const handoff = { samples: ['a'] };
/** `adjusted` false is the look the page made by itself, read from its version; true is one the person changed. */
function strip(change: { readonly step?: string; readonly adjusted?: boolean; readonly look?: HandBuiltMethodSettings; readonly committing?: boolean; readonly runCount?: number } = {}) {
  const look = change.look ?? settings;
  mocks.proposal = {
    availability: 'available', ready: (change.step ?? 'ready') === 'ready', committing: change.committing ?? false, starting: null, note: null, message: null,
    runCount: change.runCount ?? 14, step: { kind: change.step ?? 'ready' }, canAdjust: true, adjust: vi.fn(), undoChange: vi.fn(), applyToAll: vi.fn(), handoff, adoptSettings: vi.fn(),
    marginWhy: null,
    chips: { view: lookChipView(look, { width: 4000, height: 3000 }), adjusted: change.adjusted ?? false, busy: false, fresh: true, canUndo: false, lastShown: new Map() },
    authoring: { samples: ['a', 'b', 'c'], suggested: ['a', 'b', 'c'], trials: [], previousTrials: [], trialProgress: null, version: { settings: look }, settings: look,
      documentById: new Map(), sizeChoice: null },
  };
}
const panel = (extra: Partial<Parameters<typeof CatalogueLookProposal>[0]> = {}) => <CatalogueLookProposal onNotNow={vi.fn()} onStarted={vi.fn()} project={project} {...extra} />;
const summary = () => document.querySelector('[data-catalogue-look-proposal-summary]')?.textContent ?? null;

it('has no text field in any state: Ask is the one place to type', () => {
  for (const change of [{}, { step: 'try' }, { step: 'stuck' }, { adjusted: true }, { committing: true }]) {
    strip(change);
    render(panel({ onChangeWithAsk: vi.fn() }));
    const adjust = document.querySelector<HTMLElement>('[data-catalogue-look-adjust]');
    if (adjust) fireEvent.click(adjust);
    expect(document.querySelectorAll('input:not([type="radio"]), textarea, [contenteditable="true"], [role="textbox"]')).toHaveLength(0);
    cleanup();
  }
});

it('draws Undo Change on the look line as the one text link', () => {
  strip({ adjusted: true });
  const proposal = mocks.proposal as { chips: { canUndo: boolean } };
  proposal.chips = { ...proposal.chips, canUndo: true };
  render(panel());
  const undo = screen.getByRole('button', { name: COPY.undoChange });
  expect(undo.className).toBe(TEXT_LINK);
  expect(undo.closest('[data-catalogue-look-proposal-summary-line]')).not.toBeNull();
});

it('hands the look to Ask once per click on Change with Ask, and never opens the Looks dialog', () => {
  strip();
  const onChangeWithAsk = vi.fn();
  const onChange = vi.fn();
  render(panel({ onChange, onChangeWithAsk }));
  fireEvent.click(screen.getByRole('button', { name: COPY.adjust }));
  fireEvent.click(screen.getByRole('button', { name: COPY.describeChangeInAsk }));
  expect(onChangeWithAsk).toHaveBeenCalledTimes(1);
  expect(onChangeWithAsk).toHaveBeenCalledWith(handoff);
  expect(onChange).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Change…' })).toBeNull();
});

it('offers no Change button on a page that has not given it Ask, and holds it while the look is being saved', () => {
  strip();
  render(panel());
  fireEvent.click(screen.getByRole('button', { name: COPY.adjust }));
  expect(screen.queryByRole('button', { name: COPY.describeChangeInAsk })).toBeNull();
  cleanup();
  strip({ committing: true });
  const onChangeWithAsk = vi.fn();
  render(panel({ onChangeWithAsk }));
  fireEvent.click(screen.getByRole('button', { name: COPY.adjust }));
  const button = screen.getByRole('button', { name: COPY.describeChangeInAsk });
  expect(button.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(button);
  expect(onChangeWithAsk).not.toHaveBeenCalled();
});

it('keeps Ask in reach under one name while no Adjust can open: the quiet row holds Describe a Change in Ask', () => {
  strip({ step: 'try' });
  const onChangeWithAsk = vi.fn();
  render(panel({ onChangeWithAsk }));
  expect(document.querySelector('[data-catalogue-look-adjust]')).toBeNull();
  const ask = screen.getByRole('button', { name: COPY.describeChangeInAsk });
  expect(ask.parentElement!.contains(document.querySelector('[data-catalogue-look-proposal-dismiss]'))).toBe(true);
  fireEvent.click(ask);
  expect(onChangeWithAsk).toHaveBeenCalledWith(handoff);
});

it('keeps the Size, Background, Room and Shadow chips closed behind Adjust, and opens them as a second row on click', () => {
  strip();
  render(panel());
  const adjust = screen.getByRole('button', { name: COPY.adjust });
  expect(adjust.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[data-catalogue-look-chips]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-adjust-row]')).toBeNull();
  fireEvent.click(adjust);
  expect(adjust.getAttribute('aria-expanded')).toBe('true');
  const row = document.querySelector('[data-catalogue-look-adjust-row]')!;
  expect(row.id).toBe(adjust.getAttribute('aria-controls'));
  expect(row.querySelector('[data-catalogue-look-chips]')).not.toBeNull();
  // A second row: under the strip, not inside it.
  expect(document.querySelector('[data-catalogue-look-proposal-strip]')!.contains(row)).toBe(false);
  fireEvent.click(adjust);
  expect(document.querySelector('[data-catalogue-look-adjust-row]')).toBeNull();
});

it('puts the pairs and the 300 px action column in one strip: primary at full width, the reassurance under it, Not Now as quiet text', () => {
  strip();
  render(panel({ onChangeWithAsk: vi.fn() }));
  const stripRow = document.querySelector<HTMLElement>('[data-catalogue-look-proposal-strip]')!;
  expect(stripRow.style.getPropertyValue('--look-strip-max')).toContain('208px');
  expect(stripRow.querySelectorAll('[data-catalogue-look-proposal-sample]')).toHaveLength(3);
  expect(stripRow.style.getPropertyValue('--look-frame-edge')).toBe('clamp(88px, 15vh, 132px)');
  expect(document.querySelector('[data-catalogue-look-proposal-sample="a"]')!.className).toContain('basis-[calc(2*var(--look-frame-edge)+4px)]');
  const column = stripRow.querySelector<HTMLElement>('[data-catalogue-look-proposal-actions]')!;
  expect(column.style.width).toBe('300px');
  const use = screen.getByRole('button', { name: 'Use This Look on All 14' });
  expect(use.classList.contains('w-full')).toBe(true);
  expect(use.nextElementSibling!.textContent).toBe('Makes drafts first. Your photos change only when you press Keep on the results.');
  const notNow = screen.getByRole('button', { name: COPY.notNow });
  // No fill until hover: the ghost recipe, the same as the two controls before it.
  expect(notNow.className).toBe(`${GHOST} ml-auto`);
  // One quiet row under the primary: Adjust at the left, Not Now pushed to the right end; Ask's button waits in the Adjust row.
  const quietRow = notNow.parentElement!;
  expect(quietRow.contains(use)).toBe(false);
  expect(use.nextElementSibling!.nextElementSibling).toBe(quietRow);
  expect([...quietRow.querySelectorAll('button')].map(button => button.getAttribute('data-catalogue-look-proposal-change-with-ask') !== null ? 'ask'
    : button.hasAttribute('data-catalogue-look-adjust') ? 'adjust' : button.hasAttribute('data-catalogue-look-proposal-dismiss') ? 'not-now' : 'other')).toEqual(['adjust', 'not-now']);
  expect(notNow.classList.contains('ml-auto')).toBe(true);
  expect(quietRow.querySelector('[data-catalogue-look-proposal-change-with-ask]')).toBeNull();
  fireEvent.click(quietRow.querySelector('[data-catalogue-look-adjust]')!);
  const row = document.querySelector('[data-catalogue-look-adjust-row]')!;
  const ask = row.querySelector<HTMLElement>('[data-catalogue-look-proposal-change-with-ask]')!;
  expect(ask.className).toBe(GHOST);
  expect(ask.textContent).toBe('Describe a Change in Ask');
  expect(row.lastElementChild!.contains(ask)).toBe(true);
  expect(quietRow.querySelector('[data-catalogue-look-adjust]')!.className).toBe(GHOST);
  // The row reaches 12 px past the column on each side, so the ghosts' labels line up with the primary's edges.
  expect(quietRow.classList.contains('-mx-3')).toBe(true);
  expect(document.querySelector('[data-catalogue-look-proposal-summary-line] [data-catalogue-look-adjust]')).toBeNull();
});

it('caps the strip\'s height only while the panel is wide enough for one row, so a wrapped strip never clips Use This Look', () => {
  strip();
  render(panel({ onChangeWithAsk: vi.fn() }));
  const stripRow = document.querySelector<HTMLElement>('[data-catalogue-look-proposal-strip]')!;
  const capped = stripRow.className.split(/\s+/).filter(name => name.includes('max-h-') || name.includes('overflow-y-'));
  expect(LOOK_ONE_ROW_MIN_WIDTH).toBe(636);
  // Both limits hang on the panel's own width, never on the window's (`lg:`), which stays wide when Ask opens beside the page.
  expect(capped).toEqual([`[@container_(min-width:${LOOK_ONE_ROW_MIN_WIDTH}px)]:max-h-[var(--look-strip-max)]`,
    `[@container_(min-width:${LOOK_ONE_ROW_MIN_WIDTH}px)]:overflow-y-auto`]);
  expect(stripRow.closest('section')!.className).toContain('[container-type:inline-size]');
});

it('puts the look into words only once its framing has settled, so the line never rewrites itself', () => {
  // The first tries can widen the margin by themselves (tight, then roomy): no words until they have ended.
  const tight = { ...settings, margin: 0.075 };
  strip({ step: 'try', look: tight });
  const view = render(panel());
  expect(summary()).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.adjust })).toBeNull();
  strip({ step: 'sizing-fix', look: tight });
  view.rerender(panel());
  expect(summary()).toBeNull();
  strip({ step: 'ready', look: settings });
  view.rerender(panel());
  expect(summary()).toBe('White · Landscape · Roomy framing');
  // Once said, the line stays through a later try (the person's own change).
  strip({ step: 'try', look: settings });
  view.rerender(panel());
  expect(summary()).toBe('White · Landscape · Roomy framing');
});

it('points at the header\'s Looks… where the old Change… button was the way on', () => {
  expect(COPY.stuck(2)).toContain('Looks…');
  expect(Object.values(COPY).filter(value => typeof value === 'string').join(' ')).not.toMatch(/Change…|Tell it what to change/);
});

it('gives project Ask the look on the page: look words revise it through the chips\' own path, other words are handed on', () => {
  strip();
  const revise = vi.fn(() => true);
  Object.assign(mocks.proposal.chips as object, { revise });
  Object.assign(mocks.proposal.authoring as object, { photoDefaults: { size: { width: 4000, height: 3000 } } });
  const view = render(panel());
  const port = askProjectLookPort('shop')!;
  expect(port).not.toBeNull();
  expect(port.summary?.()).toBe('White · Landscape · Roomy framing');
  const route = port.route('light grey background')!;
  expect(route.kind).toBe('revise');
  if (route.kind !== 'revise') return;
  expect(route.settings.background.toLowerCase()).toBe('#f2f2f2');
  expect(route.line).toBe('Light grey background. Trying it on the 3 samples.');
  expect(port.revise(route)).toBe(true);
  expect(revise).toHaveBeenCalledWith(route.settings, route.followsPhotos);
  expect(port.route('remove the price stickers')).toEqual({ kind: 'hand-to-ask', words: 'remove the price stickers' });
  // While the look cannot change (being saved, or not tried yet) nothing is routed or revised.
  mocks.proposal = { ...mocks.proposal, canAdjust: false };
  view.rerender(panel());
  expect(port.route('light grey background')).toBeNull();
  expect(port.revise(route)).toBe(false);
  // The look leaves the page with its strip.
  view.unmount();
  expect(askProjectLookPort('shop')).toBeNull();
});

it('offers project Ask no look on a project the suggestion does not apply to', () => {
  strip();
  mocks.proposal = { ...mocks.proposal, availability: 'unavailable' };
  render(panel());
  expect(askProjectLookPort('shop')).toBeNull();
});

it('tells project Ask the settled look and runs the strip\'s own primary from there', () => {
  strip();
  const view = render(panel());
  const standing = askProjectStanding('shop')!;
  expect(standing.look).toMatchObject({ summary: 'White · Landscape · Roomy framing', photoCount: 14, ready: true });
  standing.look!.apply();
  expect(mocks.proposal.applyToAll).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(askProjectStanding('shop')).toBeNull();
  // A look still being tried has no words yet, so Ask is told of none.
  strip({ step: 'try', look: { ...settings, margin: 0.075 } });
  render(panel());
  expect(askProjectStanding('shop')).toBeNull();
});

it('holds the look line\'s height while the look is still being tried, so its words arriving do not push the photos down', () => {
  strip({ step: 'try', look: { ...settings, margin: 0.075 } });
  const view = render(panel());
  const line = () => document.querySelector<HTMLElement>('[data-catalogue-look-proposal-summary-line]')!;
  expect(summary()).toBeNull();
  expect(line().classList.contains('min-h-[18px]')).toBe(true);
  const before = line();
  strip({ step: 'ready', look: settings });
  view.rerender(panel());
  // The same reserved line now carries the words, at the reserved height.
  expect(line()).toBe(before);
  expect(document.querySelector('[data-catalogue-look-proposal-summary]')!.classList.contains('leading-[18px]')).toBe(true);
  expect(line().previousElementSibling!.id).toBe('catalogue-look-proposal-title');
});

// The look covers what the person left it (ps-m3): the primary counts the photos it runs on.
it('counts only the photos the look runs on once some are left alone, and says All only when none are', () => {
  strip({ runCount: 164 });
  render(panel({ leftAloneCount: 36 }));
  const use = screen.getByRole('button', { name: 'Use This Look on 164' });
  expect(use.nextElementSibling!.textContent).toBe('Makes drafts first. Your photos change only when you press Keep on the results.');
  expect(screen.queryByRole('button', { name: /Use This Look on All/ })).toBeNull();
  // Ask is given the same two numbers, so its button says the same words.
  expect(askProjectStanding('shop')!.look).toMatchObject({ photoCount: 164, photoTotal: 200 });
  cleanup();
  strip({ runCount: 200 });
  render(panel());
  expect(screen.getByRole('button', { name: 'Use This Look on All 200' })).toBeTruthy();
  expect(askProjectStanding('shop')!.look).toMatchObject({ photoCount: 200, photoTotal: 200 });
});

it('offers no primary and tells Ask of no look when every photo is left alone', () => {
  strip({ runCount: 0 });
  render(panel({ leftAloneCount: 200, onChangeWithAsk: vi.fn() }));
  expect(document.querySelector('[data-catalogue-look-proposal-use]')).toBeNull();
  expect(document.querySelector('[data-catalogue-look-proposal-until-kept]')).toBeNull();
  expect(screen.queryByRole('button', { name: /Use This Look/ })).toBeNull();
  // The rest of the strip stays: the look in words and the way to change it.
  expect(summary()).toBe('White · Landscape · Roomy framing');
  fireEvent.click(screen.getByRole('button', { name: COPY.adjust }));
  expect(screen.getByRole('button', { name: COPY.describeChangeInAsk })).toBeTruthy();
  expect(askProjectStanding('shop')).toBeNull();
});

it('draws the left-alone line in place of the small line only when the page asks for it inside the strip', () => {
  const line = { leftAlone: 36, selected: 0, selectedWithResult: 0, showing: false, total: 200,
    onLeaveAlone: vi.fn(), onShow: vi.fn(), onShowAll: vi.fn(), onUseOnThese: vi.fn() };
  strip({ runCount: 164 });
  render(panel({ leftAloneCount: 36 }));
  expect(document.querySelector('[data-left-alone-line]')).toBeNull();
  cleanup();
  render(panel({ leftAloneCount: 36, inStripLine: line }));
  const use = screen.getByRole('button', { name: 'Use This Look on 164' });
  expect(use.nextElementSibling!.getAttribute('data-left-alone-line')).toBe('in-strip');
  expect(use.nextElementSibling!.textContent).toBe('36 photos are left alone.Show Them');
  expect(document.querySelector('[data-catalogue-look-proposal-until-kept]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Show Them (36)' }));
  expect(line.onShow).toHaveBeenCalledTimes(1);
  cleanup();
  // With nothing to say the line gives the place back to the small line.
  strip();
  render(panel({ inStripLine: { ...line, leftAlone: 0 } }));
  expect(document.querySelector('[data-left-alone-line]')).toBeNull();
  const untilKept = document.querySelector<HTMLElement>('[data-catalogue-look-proposal-until-kept]')!;
  expect(untilKept.textContent).toBe('Makes drafts first. Your photos change only when you press Keep on the results.');
  // Both forms of the small line start at the column's left edge, so it does not jump when a photo is left alone.
  expect(untilKept.className).not.toMatch(/text-(center|right)/);
});

it('says how many samples did not pass, and its held Use button gives the reason and refuses a press (re-look medium 6)', () => {
  strip({ step: 'stuck' });
  const trial = (refId: string, status: string) => ({ refId, trial: { result: { status, receipt: {} } } });
  Object.assign(mocks.proposal.authoring as object, { trials: [trial('a', 'needs-check'), trial('b', 'checks-passed'), trial('c', 'needs-check')] });
  Object.assign(mocks.proposal, { step: { kind: 'stuck', reason: 'failed-samples' } });
  render(panel());
  const status = document.querySelector('[data-catalogue-look-proposal] [role="status"]')?.textContent ?? '';
  expect(status).toContain('2 samples did not pass with this look.');
  const use = document.querySelector<HTMLButtonElement>('[data-catalogue-look-proposal-use]')!;
  expect(use.disabled).toBe(false);
  expect(use.getAttribute('aria-disabled')).toBe('true');
  expect(use.title).toBe(COPY.stuck(2));
  fireEvent.click(use);
  expect(mocks.proposal.applyToAll).not.toHaveBeenCalled();
  expect(COPY.stuck(1)).toMatch(/^1 sample did not pass/);
  expect(COPY.stuck(0)).toMatch(/^The samples did not pass/);
});
