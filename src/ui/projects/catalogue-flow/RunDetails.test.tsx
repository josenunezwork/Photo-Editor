// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { notCheckedOf, VERIFIER_CATALOGUE, type ResultEvidenceV1 } from '@/lib/automation/project/record';
import { testEvidence, testVerifier } from '@/lib/automation/project/record/recordTestFixtures';
import { GHOST, RESERVE_LABEL, SECTION_HEADING } from '@/ui/projects/projectButtonStyles';
import { NotLookedAfter, RunSummary, type RunDetailsInput } from './RunDetails';

afterEach(cleanup);

const MADE_HERE = 'Made on this computer. Nothing was sent. Nothing was paid for.';
const FULL_SIZE = 'Drafts are measured at full size after they are made. A draft counts as ready once it has passed.';
/** The whole list, in the order and the words the person reads. */
const ALL_19 = [
  'Whether the whole product is still there', 'small text on the product', 'true colour', 'the picture’s size',
  'the space around the product', 'whether the product is centred', 'the background’s colour', 'bits of the old background',
  'a pale fringe around the product', 'gaps in the product that got filled in', 'changes to the product itself',
  'traces of a removed logo', 'text that should have gone', 'lost detail in the lightest and darkest parts', 'the shadow',
  'stray specks', 'whether it found the right thing', 'softness after enlarging', 'what the image engine changed',
];

const rows = (count: number, patch: Partial<ResultEvidenceV1> = {}): ResultEvidenceV1[] => Array.from({ length: count }, (_, ordinal) =>
  testEvidence({ resultId: `method:job-1:${ordinal}`, ordinal, notChecked: notCheckedOf([testVerifier()]), ...patch }));
const input = (patch: Partial<RunDetailsInput> = {}): RunDetailsInput => ({
  photos: 200, ready: 153, measured: null, needYou: 11, kept: 0, decided: 0, leftAlone: 36, results: 4, evidence: rows(4), ...patch,
});
const itemText = (item: HTMLElement) => (item.textContent ?? '').replace(/\s*·\s*$/, '').trim();
/** The opened list sets each name on its own line, so each starts with a capital. */
const lineCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

describe('RunSummary', () => {
  it('draws the heading, the counts, where the results were made and the full-size sentence', () => {
    render(<RunSummary input={input()} />);
    const section = screen.getByRole('region', { name: 'This run' });
    expect(within(section).getByRole('heading', { level: 3, name: 'This run' })).toBeTruthy();
    expect(within(section).getByText('200 photos · 153 ready · 11 need you · 36 left as they were')).toBeTruthy();
    expect(within(section).getByText(MADE_HERE)).toBeTruthy();
    expect(within(section).getByText(FULL_SIZE)).toBeTruthy();
  });

  it('counts drafts and measured while the drafts are still being measured', () => {
    render(<RunSummary input={input({ ready: 156, measured: 91, needYou: 8 })} />);
    expect(screen.getByText('200 photos · 156 drafts · 91 measured at full size · 8 need you · 36 left as they were')).toBeTruthy();
  });

  it('leaves the made-here sentence out of the page when a row is missing or one was made elsewhere', () => {
    const missing = render(<RunSummary input={input({ evidence: rows(3) })} />);
    expect(missing.container.textContent).not.toContain('Nothing was sent');
    expect(missing.container.textContent).not.toContain('Made on this computer');
    expect(screen.getByText(FULL_SIZE)).toBeTruthy();
    missing.unmount();
    const engine = render(<RunSummary input={input({ evidence: [...rows(3),
      testEvidence({ resultId: 'method:job-1:3', ordinal: 3, resultClass: 'generated', madeBy: 'engine' })] })} />);
    expect(engine.container.textContent).not.toContain('Nothing was sent');
    expect(engine.container.textContent).not.toContain('Nothing was paid for');
  });

  it('still shows the counts when they disagree, and adds nothing', () => {
    const { container } = render(<RunSummary input={input({ needYou: 12 })} />);
    expect(container.querySelector('[data-run-details-counts]')?.textContent).toBe('200 photos · 153 ready · 12 need you · 36 left as they were');
    expect(container.querySelectorAll('p')).toHaveLength(3);
  });

  it('draws nothing, heading included, for a run with nothing to count', () => {
    const { container } = render(<RunSummary input={input({ photos: 0, ready: 0, needYou: 0, leftAlone: 0, results: 0, evidence: [] })} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('NotLookedAfter', () => {
  it('names three and says how many more, under a real heading', () => {
    render(<NotLookedAfter input={input()} />);
    const section = screen.getByRole('region', { name: 'Not looked after by the app' });
    expect(within(section).getByRole('heading', { level: 3, name: 'Not looked after by the app' })).toBeTruthy();
    expect(within(section).getByText('Whether the whole product is still there · small text on the product · true colour · and 16 more')).toBeTruthy();
    expect(within(section).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(section).getByRole('button', { name: 'Show' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('opens the whole list of 19 with Show, in order and in these words, and closes it with Show Less', async () => {
    render(<NotLookedAfter input={input()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(ALL_19.map(lineCase));
    // Nineteen names are a list, one name to a line with no dots between, not one run-on sentence.
    const list = screen.getByRole<HTMLElement>('list');
    expect(list.dataset.runDetailsList).toBe('lines');
    expect(list.textContent).not.toContain('·');
    expect(screen.queryByText(/and 16 more/)).toBeNull();
    const less = screen.getByRole('button', { name: 'Show Less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    await userEvent.click(less);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.getByText(/and 16 more$/)).toBeTruthy();
  });

  it('fades in only the names Show adds, and holds the button at the wider label\'s width', async () => {
    render(<NotLookedAfter input={input()} />);
    const button = () => document.querySelector<HTMLButtonElement>('[data-run-details-show]')!;
    const label = () => button().querySelector<HTMLElement>('span')!;
    // The shared ghost and nothing else: no margin of its own pulls it out of the row.
    expect(button().className).toBe(GHOST);
    expect(label().className).toBe(RESERVE_LABEL);
    expect(label().dataset.reserve).toBe('Show Less');
    expect(document.querySelector('.mo-reveal')).toBeNull();

    await userEvent.click(button());
    const items = screen.getAllByRole('listitem');
    expect(items.map(item => item.classList.contains('mo-reveal'))).toEqual(ALL_19.map((_, index) => index >= 3));
    expect(items.some(item => item.classList.contains('inline'))).toBe(false);
    expect(button().className).toBe(GHOST);
    expect(label().dataset.reserve).toBe('Show');
    expect(button().textContent).toBe('Show Less');
  });

  it('sets both headings in the page\'s one section heading', () => {
    render(<><RunSummary input={input()} /><NotLookedAfter input={input()} /></>);
    expect(screen.getAllByRole('heading', { level: 3 }).map(heading => heading.className)).toEqual([`mb-1 ${SECTION_HEADING}`, `mb-1 ${SECTION_HEADING}`]);
  });

  it('adds no arriving name to a list short enough to show whole', () => {
    render(<NotLookedAfter input={input({ evidence: rows(4, { notChecked: ['tone-shifted', 'shadow-wrong'] }) })} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(document.querySelector('.mo-reveal')).toBeNull();
    // Two names stay one short sentence: no lines for a list that fits one.
    expect(screen.getByRole<HTMLElement>('list').dataset.runDetailsList).toBe('true');
    expect(screen.getByRole('list').textContent).toBe('True colour · the shadow');
  });

  it('is reached and worked by keyboard alone, and the button keeps focus', async () => {
    render(<NotLookedAfter input={input()} />);
    await userEvent.tab();
    const show = screen.getByRole('button', { name: 'Show' });
    expect(document.activeElement).toBe(show);
    expect(show.getAttribute('aria-controls')).toBeTruthy();
    expect(document.getElementById(show.getAttribute('aria-controls') ?? '')).not.toBeNull();
    await userEvent.keyboard('{Enter}');
    expect(screen.getAllByRole('listitem')).toHaveLength(19);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show Less' }));
    await userEvent.keyboard(' ');
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show' }));
  });

  it('lists all 19 for a run with no stored rows', async () => {
    render(<NotLookedAfter input={input({ evidence: [] })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(19);
  });

  it('works the list out: one thing fewer when a measurement that looks for it passed on every row', async () => {
    const catalogue = VERIFIER_CATALOGUE.map(entry => entry.id === 'output-size' ? { ...entry, detects: ['frame-size' as const] } : entry);
    const verifiers = [testVerifier({ id: 'output-size', unit: 'pixels', value: 1, limit: { min: null, max: 2 } })];
    render(<NotLookedAfter input={input({ evidence: rows(4, { verifiers, notChecked: notCheckedOf(verifiers, catalogue) }) })} />);
    expect(screen.getByText(/· and 15 more$/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    const items = screen.getAllByRole('listitem').map(itemText);
    expect(items).toHaveLength(18);
    expect(items).toContain('The space around the product');
    expect(items).not.toContain('The picture’s size');
  });

  it('shows a short list whole, with no Show, and draws nothing at all when the rows leave nothing', () => {
    const short = render(<NotLookedAfter input={input({ evidence: rows(4, { notChecked: ['tone-shifted', 'shadow-wrong'] }) })} />);
    expect(screen.getAllByRole('listitem').map(itemText)).toEqual(['True colour', 'the shadow']);
    expect(screen.queryByRole('button')).toBeNull();
    short.unmount();
    const { container } = render(<NotLookedAfter input={input({ evidence: rows(4, { notChecked: [] }) })} />);
    expect(container.innerHTML).toBe('');
  });
});
