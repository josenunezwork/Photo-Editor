// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { ProjectMethodNeedCheckGroups } from '@/ui/projects/project-methods-lazy/ProjectMethodNeedCheckGroups';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { BUSY_FULL, RESERVE_LABEL } from '@/ui/projects/projectButtonStyles';
import { pageChoiceOrdinals } from './catalogueResolveGroup';
import { NEED_YOU_CHOICES_COPY as COPY } from './needYouChoicesCopy';
import { NeedYouChoices } from './NeedYouChoices';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const pressed = (action: string) => document.querySelector<HTMLButtonElement>(`[data-need-you-action="${action}"]`);

describe('NeedYouChoices', () => {
  it('shows each button with its own count and hides one with nothing to act on', () => {
    const onChoose = vi.fn();
    const { rerender } = render(<NeedYouChoices keepOwnSize={3} smallerResult={2} busy={null} disabled={false} onChoose={onChoose} />);
    expect(pressed('keep-own-size')?.textContent).toBe('Keep Own Size (3)');
    expect(pressed('smaller-result')?.textContent).toBe('Smaller Result (2)');
    fireEvent.click(pressed('smaller-result')!);
    expect(onChoose).toHaveBeenCalledExactlyOnceWith('smaller-result');
    rerender(<NeedYouChoices keepOwnSize={0} smallerResult={2} busy={null} disabled={false} onChoose={onChoose} />);
    expect(pressed('keep-own-size')).toBeNull();
    expect(pressed('smaller-result')).not.toBeNull();
  });

  it('reads Working… on the pressed button and refuses the other while it works', () => {
    const onChoose = vi.fn();
    render(<NeedYouChoices keepOwnSize={3} smallerResult={3} busy="keep-size" disabled={false} onChoose={onChoose} />);
    expect(pressed('keep-own-size')?.textContent).toBe(COPY.working);
    expect(pressed('smaller-result')?.getAttribute('aria-disabled')).toBe('true');
    expect(pressed('smaller-result')?.disabled).toBe(false);
    // The one working keeps its full strength (it is busy and refused at once); the one it holds back only dims.
    expect(pressed('keep-own-size')?.getAttribute('aria-busy')).toBe('true');
    expect(pressed('keep-own-size')?.className).toContain(BUSY_FULL);
    expect(pressed('smaller-result')?.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(pressed('smaller-result')!);
    fireEvent.click(pressed('keep-own-size')!);
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('keeps the pressed button as wide as its idle label while it reads Working…, with the waiting ring inside', () => {
    const { rerender } = render(<NeedYouChoices keepOwnSize={3} smallerResult={2} busy={null} disabled={false} onChoose={vi.fn()} />);
    const label = (action: string) => pressed(action)!.querySelector<HTMLElement>('span[data-reserve]')!;
    expect(label('keep-own-size').getAttribute('data-reserve')).toBe('Keep Own Size (3)');
    expect(label('keep-own-size').className).toContain(RESERVE_LABEL);
    expect(document.querySelector('[data-busy-mark]')).toBeNull();
    rerender(<NeedYouChoices keepOwnSize={3} smallerResult={2} busy="keep-size" disabled={false} onChoose={vi.fn()} />);
    expect(label('keep-own-size').textContent).toBe(COPY.working);
    expect(label('keep-own-size').getAttribute('data-reserve')).toBe('Keep Own Size (3)');
    // The ring is inside the reserved span, so it cannot add to the button's width; the other button has none.
    expect(label('keep-own-size').querySelectorAll('[data-busy-mark="unknown"]').length).toBe(1);
    expect(pressed('keep-own-size')!.children.length).toBe(1);
    expect(pressed('smaller-result')!.querySelector('[data-busy-mark]')).toBeNull();
    expect(label('smaller-result').getAttribute('data-reserve')).toBe('Smaller Result (2)');
  });

  it('refuses both while another action of the row is working', () => {
    const onChoose = vi.fn();
    render(<NeedYouChoices keepOwnSize={1} smallerResult={1} busy={null} disabled onChoose={onChoose} />);
    fireEvent.click(pressed('keep-own-size')!);
    expect(pressed('keep-own-size')?.getAttribute('aria-disabled')).toBe('true');
    expect(onChoose).not.toHaveBeenCalled();
  });

  it('words the result as the brief says', () => {
    expect(COPY.done('keep-size', 3, 0)).toBe('3 drafts made at their own size.');
    expect(COPY.done('keep-size', 2, 1)).toBe('2 drafts made at their own size. 1 still needs you.');
    expect(COPY.done('keep-size', 1, 0)).toBe('1 draft made at its own size.');
    expect(COPY.done('smaller-result', 3, 0)).toBe('3 smaller drafts made.');
    expect(COPY.done('smaller-result', 2, 1)).toBe('2 smaller drafts made. 1 still needs you.');
    expect(COPY.done('smaller-result', 1, 2)).toBe('1 smaller draft made. 2 still need you.');
    expect(COPY.done('keep-size', 0, 3)).toBe('No draft could be made. These photos still need you.');
    expect(COPY.done('keep-size', 0, 1)).toBe('No draft could be made. This photo still needs you.');
  });

  it('says why nothing was made, and claims no reason when one photo\'s is not known', () => {
    const small = ['source-enlargement-required'];
    expect(COPY.done('smaller-result', 0, 2, [small, small]))
      .toBe('No draft could be made. Product too small even for a smaller result. These photos still need you.');
    expect(COPY.done('keep-size', 0, 1, [small])).toBe('No draft could be made. Product too small at its own size. This photo still needs you.');
    expect(COPY.done('smaller-result', 0, 3, [small, ['not-separated'], small]))
      .toBe('No draft could be made. Product too small even for a smaller result (2), Product unclear (1). These photos still need you.');
    expect(COPY.done('smaller-result', 0, 1, ['photo-changed'])).toContain(' Edited since the run. ');
    expect(COPY.done('smaller-result', 0, 1, ['photo-unreadable'])).toContain(' Photo could not be read. ');
    for (const unknown of ['moved-on', 'not-saved', []] as const) {
      expect(COPY.done('smaller-result', 0, 2, [small, unknown])).toBe('No draft could be made. These photos still need you.');
    }
  });

  it('every string of the copy passes the word check', () => {
    const strings = [COPY.keepOwnSize(3), COPY.smallerResult(1), COPY.working, COPY.busyRefusal,
      ...(['keep-size', 'smaller-result'] as const).flatMap(choice => [0, 1, 2].flatMap(made => [0, 1, 2].map(still => COPY.done(choice, made, still))))];
    for (const text of strings) {
      expect(text).not.toMatch(/\b(held|check|checks|rule|rules|step|steps|tool|tools|per ?cent|percent)\b|%/i);
    }
  });
});

describe('pageChoiceOrdinals against Review', () => {
  it('is never wider than what Review\'s own buttons send for the same rows', async () => {
    const ids = ['tiny1', 'tiny2', 'mb1', 'unknown', 'two'];
    const project: LibraryProject = {
      id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1,
      documents: ids.map(id => ({ id, title: `Photo ${id}`, width: 320, height: 320, layerCount: 1, thumbnail: null, addedAt: 1,
        source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } })),
    };
    const size = { width: 320, height: 320 };
    const rows: ProjectMethodResultRow[] = [
      { ordinal: 0, documentRefId: 'tiny1', state: 'needs-check', reason: null, failure: { failures: ['source-enlargement-required'], sourceSize: size, keepSizeEligible: false } },
      { ordinal: 1, documentRefId: 'tiny2', state: 'needs-check', reason: null, failure: { failures: ['source-enlargement-required'], sourceSize: size, keepSizeEligible: false } },
      { ordinal: 2, documentRefId: 'mb1', state: 'needs-check', reason: null, failure: { failures: ['source-enlargement-required'], sourceSize: size, keepSizeEligible: true } },
      // No keepSizeEligible: Review decides from the look's size profile; the page leaves it out of Keep Own Size.
      { ordinal: 3, documentRefId: 'unknown', state: 'needs-check', reason: null, failure: { failures: ['source-enlargement-required'], sourceSize: size } },
    ];
    const { definition } = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Look', request: 'Match', size: { width: 1000, height: 1000 } });
    const onKeepOwnSize = vi.fn();
    const onTrySmallerResults = vi.fn();
    render(<ProjectMethodNeedCheckGroups busy={false} connected={false} jobId="job" lookDefinition={definition} project={project}
      rows={rows} onKeepOwnSize={onKeepOwnSize} onTrySmallerResults={onTrySmallerResults} terminal />);
    const keep = screen.queryByRole('button', { name: /Own Size/ });
    if (keep) fireEvent.click(keep);
    fireEvent.click(screen.getByRole('button', { name: PROJECT_METHODS_COPY.trySmallerResults(4) }));
    const reviewKeep = new Set<number>((onKeepOwnSize.mock.calls[0]?.[0] as number[] | undefined) ?? []);
    const reviewSmaller = new Set<number>(onTrySmallerResults.mock.calls[0]![0] as number[]);

    const pageKeep = pageChoiceOrdinals(rows, 'keep-size', definition);
    const pageSmaller = pageChoiceOrdinals(rows, 'smaller-result', definition);
    expect(pageKeep).toEqual([2]);
    expect(pageSmaller).toEqual([0, 1, 2, 3]);
    expect(pageKeep.every(ordinal => reviewKeep.has(ordinal))).toBe(true);
    expect(pageSmaller.every(ordinal => reviewSmaller.has(ordinal))).toBe(true);
  });
});
