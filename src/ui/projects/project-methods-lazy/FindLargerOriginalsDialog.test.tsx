// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as encode from '@/lib/export/encode';
import { useLibraryStore } from '@/state/libraryStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import {
  FindLargerOriginalsDialog,
  formatLargerOriginalsCsv,
  largerOriginalsCsvFileName,
} from './FindLargerOriginalsDialog';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useLibraryStore.setState({ projects: [] });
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
          targetSize={{ width: 1200, height: 900 }}
        />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.findLargerOriginalsTitle });
    expect(dialog.querySelector('[data-dialog-icon-tile="warn"]')).not.toBeNull();
    expect(within(dialog).getByText('Lockers Catalogue · 3 small photos · needs ≥ 1200 × 900 px')).toBeTruthy();
    expect(screen.getByText(COPY.findLargerOriginalsBody)).toBeTruthy();
    for (const file of files) {
      expect(screen.getByText(file.title)).toBeTruthy();
      expect(screen.queryByText(file.id)).toBeNull();
    }

    const copyButton = screen.getByRole('button', { name: 'Copy 3 Filenames' });
    const saveCsvButton = screen.getByRole('button', { name: COPY.saveAsCsv });
    const closeButton = screen.getByRole('button', { name: COPY.close });
    const footer = dialog.querySelector('[data-project-method-larger-originals-footer="true"]') as HTMLElement;
    const footerButtons = within(footer).getAllByRole('button');
    expect(footerButtons).toEqual([saveCsvButton, closeButton, copyButton]);
    expect(document.activeElement).toBe(copyButton);

    fireEvent.click(copyButton);
    expect(writeText).toHaveBeenCalledExactlyOnceWith(
      '11-18-single_tier.jpg\n12-18-double_tier,v2.jpg\n48-Surface.jpg',
    );
    expect(await screen.findByText(COPY.largerOriginalsCopied(3))).toBeTruthy();

    fireEvent.click(saveCsvButton);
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

  it('renders project thumbnails from the library store when available and focuses Close when empty', () => {
    useLibraryStore.setState({
      projects: [
        {
          id: 'proj-1',
          name: 'Studio Ceramics',
          createdAt: 1,
          updatedAt: 1,
          documents: [
            {
              id: 'doc-1',
              title: 'tiny-cup-04.png',
              width: 240,
              height: 180,
              layerCount: 1,
              thumbnail: TINY_PNG_DATA_URL,
              addedAt: 1,
              source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
            },
          ],
        },
      ],
    });

    const { rerender } = render(
      <TooltipProvider>
        <FindLargerOriginalsDialog
          files={[{ id: 'doc-1', title: 'tiny-cup-04.png', width: 240, height: 180 }]}
          onClose={vi.fn()}
          open
          projectName="Studio Ceramics"
        />
      </TooltipProvider>,
    );

    const dialog = screen.getByRole('dialog', { name: COPY.findLargerOriginalsTitle });
    const img = dialog.querySelector('img');
    expect(img?.getAttribute('src')).toBe(TINY_PNG_DATA_URL);
    expect(screen.getByRole('button', { name: 'Copy 1 Filename' })).toBeTruthy();

    rerender(
      <TooltipProvider>
        <FindLargerOriginalsDialog
          files={[]}
          onClose={vi.fn()}
          open={false}
          projectName="Studio Ceramics"
        />
      </TooltipProvider>,
    );
    rerender(
      <TooltipProvider>
        <FindLargerOriginalsDialog
          files={[]}
          onClose={vi.fn()}
          open
          projectName="Studio Ceramics"
        />
      </TooltipProvider>,
    );

    const closeBtn = screen.getByRole('button', { name: COPY.close });
    expect(document.activeElement).toBe(closeBtn);
    expect((screen.getByRole('button', { name: COPY.copyList }) as HTMLButtonElement).disabled).toBe(true);
  });
});
