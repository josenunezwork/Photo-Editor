// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { notCheckedOf, VERIFIER_CATALOGUE, type ResultEvidenceV1 } from '@/lib/automation/project/record';
import { testEvidence, testVerifier } from '@/lib/automation/project/record/recordTestFixtures';
import { NotLookedAfter, RunSummary, type RunDetailsInput } from './RunDetails';

afterEach(cleanup);


const rows = (count: number, patch: Partial<ResultEvidenceV1> = {}): ResultEvidenceV1[] => Array.from({ length: count }, (_, ordinal) =>
  testEvidence({ resultId: `method:job-1:${ordinal}`, ordinal, notChecked: notCheckedOf([testVerifier()]), ...patch }));
const input = (patch: Partial<RunDetailsInput> = {}): RunDetailsInput => ({
  photos: 200, ready: 153, measured: null, needYou: 11, kept: 0, decided: 0, leftAlone: 36, results: 4, evidence: rows(4), ...patch,
});
const itemText = (item: HTMLElement) => (item.textContent ?? '').replace(/\s*·\s*$/, '').trim();

describe('RunSummary', () => {

  it('counts drafts and measured while the drafts are still being measured', () => {
    render(<RunSummary input={input({ ready: 156, measured: 91, needYou: 8 })} />);
    expect(screen.getByText('200 photos · 156 drafts · 91 measured at full size · 8 need you · 36 left as they were')).toBeTruthy();
  });
});

describe('NotLookedAfter', () => {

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
});
