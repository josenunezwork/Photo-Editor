// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExportGap, ExportGapPhoto, ExportGapWhy } from './exportGap';
import { ExportGapLines } from './ExportGapLines';

const made = (why: ExportGapWhy, count: number): ExportGapPhoto[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${why}-${index + 1}`, title: `${why}-${index + 1}.jpg`, why }));
const outside36 = [...made('need-you', 3), ...made('ready-not-kept', 20), ...made('no-look', 10), ...made('not-chosen', 3)];
const line = (name: 'not-in-export' | 'unfinished') => document.querySelector<HTMLElement>(`[data-batch-export-gap-line="${name}"]`);

afterEach(cleanup);

describe('ExportGapLines', () => {
  it('draws nothing for an empty gap', () => {
    const { container } = render(<ExportGapLines gap={{ notInExport: [], unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });

  it('says how many photos are not in the export, for 36 and for 1', () => {
    const { rerender } = render(<ExportGapLines gap={{ notInExport: outside36, unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(line('not-in-export')!.textContent).toBe('36 left out: 3 still need you, 20 ready but not kept, 10 no look, 3 not chosenShow');
    expect(line('unfinished')).toBeNull();
    expect(screen.queryByRole('button', { name: /Leave/ })).toBeNull();
    rerender(<ExportGapLines gap={{ notInExport: outside36.slice(0, 1), unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(line('not-in-export')!.textContent).toBe('1 left out: still needs youShow');
  });

  it('with the count says the whole export in one line, and that nothing stays behind when nothing does', () => {
    const { rerender } = render(<ExportGapLines count={38} gap={{ notInExport: made('need-you', 4), unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(line('not-in-export')!.textContent).toBe('38 photos · 4 left out: still need youShow');
    rerender(<ExportGapLines count={42} gap={{ notInExport: [], unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(line('not-in-export')!.textContent).toBe('42 photos · every photo in this project');
    expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
  });

  it('Show lists every name under its group heading, leaves out empty groups, and becomes Hide', async () => {
    const user = userEvent.setup();
    render(<ExportGapLines gap={{ notInExport: outside36, unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    expect(screen.queryByRole('group')).toBeNull();
    const show = screen.getByRole('button', { name: 'Show' });
    expect(show.getAttribute('aria-expanded')).toBe('false');
    await user.click(show);
    expect(screen.getAllByRole('group').map(group => group.getAttribute('aria-labelledby')
      && document.getElementById(group.getAttribute('aria-labelledby')!)!.textContent))
      .toEqual(['Need you · 3', 'Ready, not kept · 20', 'No look · 10', 'Not chosen · 3']);
    for (const [heading, why, count] of [
      ['Need you · 3', 'need-you', 3], ['Ready, not kept · 20', 'ready-not-kept', 20], ['No look · 10', 'no-look', 10], ['Not chosen · 3', 'not-chosen', 3],
    ] as const) {
      const names = within(screen.getByRole('group', { name: heading })).getAllByRole('listitem').map(item => item.textContent);
      expect(names).toEqual(made(why, count).map(photo => photo.title));
    }
    // A list past eight rows scrolls in place and can be reached by keyboard; a short one is plain.
    expect(screen.getByRole('list', { name: 'Ready, not kept · 20' }).getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('list', { name: 'Need you · 3' }).hasAttribute('tabindex')).toBe(false);
    const hide = screen.getByRole('button', { name: 'Hide' });
    expect(hide).toBe(show);
    expect(hide.getAttribute('aria-expanded')).toBe('true');
    await user.click(hide);
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('draws only the groups that hold a photo', async () => {
    render(<ExportGapLines gap={{ notInExport: [...made('no-look', 2), ...made('need-you', 1)], unfinishedInExport: [] }} onLeaveOut={vi.fn()} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getAllByRole('group')).toHaveLength(2);
    expect(screen.getByRole('group', { name: 'Need you · 1' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'No look · 2' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('Ready, not kept');
    expect(document.body.textContent).not.toContain('Not chosen');
  });

  it('says how many photos in the export are not finished, for 3 and for 1, and lists their names', async () => {
    const three = [...made('need-you', 2), ...made('ready-not-kept', 1)];
    const { rerender } = render(<ExportGapLines gap={{ notInExport: [], unfinishedInExport: three }} onLeaveOut={vi.fn()} />);
    expect(line('not-in-export')).toBeNull();
    expect(line('unfinished')!.textContent).toBe('3 photos in this export are not finished. They go out as they are now.ShowLeave Those 3 Out');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show' }));
    expect(within(line('unfinished')!).getAllByRole('listitem').map(item => item.textContent)).toEqual(three.map(photo => photo.title));
    // The names say which photos, never why: no state is drawn beside a name.
    expect(screen.queryByRole('group')).toBeNull();
    rerender(<ExportGapLines gap={{ notInExport: [], unfinishedInExport: three.slice(0, 1) }} onLeaveOut={vi.fn()} />);
    expect(line('unfinished')!.textContent).toContain('1 photo in this export is not finished. It goes out as it is now.');
    expect(screen.getByRole('button', { name: 'Leave It Out' })).toBeTruthy();
  });

  it('marks the unfinished callout as a warning and keeps the toggle width when Show becomes Hide', async () => {
    const user = userEvent.setup();
    render(<ExportGapLines gap={{ notInExport: [], unfinishedInExport: made('need-you', 3) }} onLeaveOut={vi.fn()} />);
    const callout = line('unfinished')!;
    const glyph = callout.querySelector('svg');
    expect(glyph).not.toBeNull();
    expect(glyph!.getAttribute('aria-hidden')).toBe('true');
    expect(glyph!.nextElementSibling?.textContent).toContain('3 photos in this export are not finished');
    const toggle = within(callout).getByRole('button', { name: 'Show' });
    expect(toggle.querySelector('[data-reserve="Show"]')).not.toBeNull();
    await user.click(toggle);
    expect(within(callout).getByRole('button', { name: 'Hide' }).querySelector('[data-reserve="Show"]')).not.toBeNull();
  });

  it('Leave Those 3 Out hands over exactly those ids, once, and offers no second way to export', async () => {
    const onLeaveOut = vi.fn();
    const three = made('need-you', 3);
    render(<ExportGapLines gap={{ notInExport: outside36, unfinishedInExport: three }} onLeaveOut={onLeaveOut} />);
    expect(screen.queryByRole('button', { name: /^(Export|Download|Save)/u })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave Those 3 Out' }));
    expect(onLeaveOut).toHaveBeenCalledExactlyOnceWith(['need-you-1', 'need-you-2', 'need-you-3']);
  });

  it('moves focus to the count that rose once the photos are left out', async () => {
    const three = made('need-you', 3);
    function Sheet() {
      const [gap, setGap] = useState<ExportGap>({ notInExport: outside36, unfinishedInExport: three });
      return <ExportGapLines gap={gap} onLeaveOut={() => setGap({ notInExport: [...outside36, ...three], unfinishedInExport: [] })} />;
    }
    render(<Sheet />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave Those 3 Out' }));
    expect(line('unfinished')).toBeNull();
    expect(line('not-in-export')!.textContent).toBe('39 left out: 6 still need you, 20 ready but not kept, 10 no look, 3 not chosenShow');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show' }));
  });
});
