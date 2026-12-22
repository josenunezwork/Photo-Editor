// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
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
