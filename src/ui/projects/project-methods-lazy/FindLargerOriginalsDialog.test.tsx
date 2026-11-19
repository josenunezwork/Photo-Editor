// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import * as encode from '@/lib/export/encode';
import {
  FindLargerOriginalsDialog,
  formatLargerOriginalsCsv,
  largerOriginalsCsvFileName,
} from './FindLargerOriginalsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('FindLargerOriginalsDialog', () => {
  const files = [
    { id: 'f1', title: '11-18-single_tier.jpg', width: 320, height: 320 },
    { id: 'f2', title: '12-18-double_tier,v2.jpg', width: 320, height: 320 },
    { id: 'f3', title: '48-Surface.jpg', width: 525, height: 639 },
  ] as const;

  it('lists all N filenames with the plain replacement sentence, copies the list, and saves a CSV', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const saveTextFile = vi.spyOn(encode, 'saveTextFile').mockImplementation(() => undefined);

    render(
      <TooltipProvider>
        <FindLargerOriginalsDialog
          files={files}
          onClose={vi.fn()}
          open
          projectName="Lockers Catalogue"
        />
      </TooltipProvider>,
    );

    expect(screen.getByText(COPY.findLargerOriginalsBody)).toBeTruthy();
    for (const file of files) {
      expect(screen.getByText(file.title)).toBeTruthy();
    }

    fireEvent.click(screen.getByRole('button', { name: COPY.copyList }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      '11-18-single_tier.jpg\n12-18-double_tier,v2.jpg\n48-Surface.jpg',
    );
    expect(await screen.findByText(COPY.largerOriginalsCopied(3))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: COPY.saveAsCsv }));
    const expectedFileName = largerOriginalsCsvFileName('Lockers Catalogue');
    expect(saveTextFile).toHaveBeenCalledExactlyOnceWith(
      expectedFileName,
      formatLargerOriginalsCsv(files),
      'text/csv;charset=utf-8',
    );
    expect(formatLargerOriginalsCsv(files)).toBe(
      'filename,width,height\n11-18-single_tier.jpg,320,320\n"12-18-double_tier,v2.jpg",320,320\n48-Surface.jpg,525,639\n',
    );
  });
});
