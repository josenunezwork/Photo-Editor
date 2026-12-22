// @vitest-environment jsdom
import { exactTimeText } from '@/lib/shell/timeFormat';
import { readFileSync } from 'node:fs';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { lazy, Suspense, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPORT_FILE_NAME_DIGEST_PREFIX, storedExportFileName } from '@/lib/library/exportRecord/exportRecordWriter';
import { ExportRecordSheet, FILE_NAME_DIGEST_PREFIX, type ExportRecordSheetProps } from './ExportRecordSheet';

const AT = new Date(new Date().getFullYear(), 11, 17, 14, 5).getTime();
const padded = (index: number) => index.toString().padStart(3, '0');
/** Rows handed over out of name order, as an export finishes them. */
function madeFiles(count: number): ExportRecordSheetProps['files'] {
  const rows = Array.from({ length: count }, (_, index) => ({ fileName: `mug-${padded(index + 1)}.jpg`, photoName: `Mug ${index + 1}` as string | null }));
  return [...rows.filter((_, index) => index % 2 === 1).reverse(), ...rows.filter((_, index) => index % 2 === 0)];
}
function show(props: Partial<ExportRecordSheetProps> = {}) {
  const onClose = vi.fn();
  const files = props.files ?? madeFiles(164);
  const view = render(<ExportRecordSheet open at={AT} destination="zip" outcome="completed" asked={files.length} writtenPhotos={files.length} unhashed={0}
    files={files} notInIt={[]} onClose={onClose} {...props} />, { wrapper: TooltipPrimitive.Provider });
  return { onClose, view };
}
const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1)
  .map(row => within(row).getAllByRole('cell').map(cell => cell.textContent));

afterEach(cleanup);

describe('ExportRecordSheet', () => {
  it('names when the export ran, how many files went where, and lists all 164 by file name with their photos', () => {
    show();
    const dialog = screen.getByRole('dialog', { name: `Last export · ${exactTimeText(new Date(2026, 11, 17, 14, 5).getTime())}` });
    expect(within(dialog).getByText('164 files · ZIP')).toBeTruthy();
    expect(within(screen.getByRole('table')).getAllByRole('columnheader').map(header => header.textContent)).toEqual(['File', 'Photo']);
    const rows = bodyRows();
    expect(rows).toHaveLength(164);
    expect(rows).toEqual(Array.from({ length: 164 }, (_, index) => [`mug-${padded(index + 1)}.jpg`, `Mug ${index + 1}`]));
    expect(document.body.textContent).not.toContain('more');
    expect(document.body.textContent).toContain('This list is kept on this device only.');
    // The list region scrolls in place and can be reached by keyboard.
    expect(screen.getByRole('region', { name: 'Files in the last export' }).getAttribute('tabindex')).toBe('0');
  });

  it('names the other two places an export can go', () => {
    const { view } = show({ destination: 'downloads', files: madeFiles(2) });
    expect(screen.getByText('2 files · Downloads')).toBeTruthy();
    view.unmount();
    show({ destination: 'folder', files: madeFiles(1) });
    expect(screen.getByText('1 file · Folder')).toBeTruthy();
  });

  it('keeps the subfolder a file was written into, and sorts numbers as numbers', () => {
    show({ files: [
      { fileName: 'web/mug-10.jpg', photoName: 'Mug ten' }, { fileName: 'print/mug-2.jpg', photoName: 'Mug two' },
      { fileName: 'web/mug-2.jpg', photoName: 'Mug two' },
    ] });
    expect(bodyRows().map(row => row[0])).toEqual(['print/mug-2.jpg', 'web/mug-2.jpg', 'web/mug-10.jpg']);
    // A short list is read by eye: no Find field.
    expect(screen.queryByRole('searchbox')).toBeNull();
  });

  it('says a photo that has left the project is no longer in it', () => {
    show({ files: [{ fileName: 'a.jpg', photoName: 'Dark mug' }, { fileName: 'b.jpg', photoName: null }] });
    expect(bodyRows()).toEqual([['a.jpg', 'Dark mug'], ['b.jpg', 'No longer in the project']]);
  });

  it('draws the first 200 of 564 rows, counts the rest, and Find filters by either column', () => {
    const files = [...madeFiles(563), { fileName: 'zz-last.jpg', photoName: null }];
    show({ files });
    expect(bodyRows()).toHaveLength(200);
    expect(bodyRows()[199]).toEqual(['mug-200.jpg', 'Mug 200']);
    expect(screen.getByText('and 364 more')).toBeTruthy();
    const find = screen.getByRole('searchbox', { name: 'Find' });
    // By file name, reaching a row past the first 200.
    fireEvent.change(find, { target: { value: 'MUG-56' } });
    expect(bodyRows()).toEqual([['mug-560.jpg', 'Mug 560'], ['mug-561.jpg', 'Mug 561'], ['mug-562.jpg', 'Mug 562'], ['mug-563.jpg', 'Mug 563']]);
    expect(screen.queryByText(/^and \d+ more$/u)).toBeNull();
    // By the photo's name.
    fireEvent.change(find, { target: { value: 'mug 400' } });
    expect(bodyRows()).toEqual([['mug-400.jpg', 'Mug 400']]);
    // A photo that has gone is found by the words shown for it.
    fireEvent.change(find, { target: { value: 'no longer' } });
    expect(bodyRows()).toEqual([['zz-last.jpg', 'No longer in the project']]);
    // A wide match is capped again and counted.
    fireEvent.change(find, { target: { value: 'mug' } });
    expect(bodyRows()).toHaveLength(200);
    expect(screen.getByText('and 363 more')).toBeTruthy();
    fireEvent.change(find, { target: { value: 'teapot' } });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('No file or photo name matches.');
  });

  it('the Find field has a clear control that empties it and restores every row', () => {
    show({ files: madeFiles(30) });
    const find = screen.getByRole('searchbox', { name: 'Find' });
    fireEvent.change(find, { target: { value: 'mug 3' } });
    expect(bodyRows().length).toBeLessThan(30);
    fireEvent.click(screen.getByRole('button', { name: 'Clear Search' }));
    expect((find as HTMLInputElement).value).toBe('');
    expect(bodyRows()).toHaveLength(30);
  });

  it('says where a stopped export stopped', () => {
    show({ outcome: 'stopped', asked: 164, writtenPhotos: 80, files: madeFiles(80) });
    expect(screen.getByText('80 files · ZIP')).toBeTruthy();
    expect(screen.getByText('Stopped after 80 of 164 photos.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('could not confirm');
  });

  // The record counts photos; a photo is several files when the export had several sizes. The stopped line used to
  // set the file count against the photo count ("Stopped after 4 of 3 files."); it now compares photos with photos.
  it('does not claim more files were written than asked on a stopped multi-preset export', () => {
    show({
      destination: 'folder',
      outcome: 'stopped',
      asked: 3,
      writtenPhotos: 1,
      files: [
        { fileName: 'Large/p0.png', photoName: 'Photo 0' },
        { fileName: 'Large/p1.png', photoName: 'Photo 1' },
        { fileName: 'Large/p2.png', photoName: 'Photo 2' },
        { fileName: 'Thumb/p0.png', photoName: 'Photo 0' },
      ],
    });
    expect(screen.getByText('4 files · Folder')).toBeTruthy();
    expect(screen.getByText('Stopped after 1 of 3 photos.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Stopped after 4 of 3');
  });

  it('says so when the app could not confirm the export', () => {
    show({ outcome: 'unconfirmed', asked: 164, files: madeFiles(20) });
    expect(screen.getByText('The app could not confirm this export. These files were sent before it lost track.')).toBeTruthy();
    expect(document.body.textContent).not.toContain('Stopped after');
  });

  it('counts files handed over that are missing from the list', () => {
    show({ unhashed: 2, asked: 12, files: madeFiles(10) });
    expect(screen.getByText('12 files · ZIP')).toBeTruthy();
    expect(screen.getByText('2 files could not be listed.')).toBeTruthy();
    expect(bodyRows()).toHaveLength(10);
  });

  it('says in one plain sentence that a finished export handed over no file, instead of an empty body', () => {
    show({ files: [], asked: 0 });
    expect(screen.getByText('No files were sent in this export.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    cleanup();
    // A stopped export already says how far it got; a file missing from the list is not "no file".
    show({ files: [], asked: 4, outcome: 'stopped' });
    expect(document.querySelector('[data-export-record-empty]')).toBeNull();
    cleanup();
    show({ files: [], asked: 2, unhashed: 2 });
    expect(document.querySelector('[data-export-record-empty]')).toBeNull();
  });

  it('says how many project photos were not in the export and lists them on Show', async () => {
    const user = userEvent.setup();
    const notInIt = Array.from({ length: 36 }, (_, index) => `Plate ${index + 1}`);
    show({ notInIt });
    const line = document.querySelector<HTMLElement>('[data-export-record-not-in-it]')!;
    expect(line.textContent).toBe('36 photos were not in it.Show');
    await user.click(within(line).getByRole('button', { name: 'Show' }));
    expect(within(line).getAllByRole('listitem').map(item => item.textContent)).toEqual(notInIt);
    await user.click(within(line).getByRole('button', { name: 'Hide' }));
    expect(within(line).queryByRole('listitem')).toBeNull();
    cleanup();
    show({ notInIt: ['Plate 1'] });
    expect(screen.getByText('1 photo was not in it.')).toBeTruthy();
    cleanup();
    show();
    expect(document.querySelector('[data-export-record-not-in-it]')).toBeNull();
  });

  it('closes on Close and on Escape, returns focus to the opener, and offers no way to copy or save the list', async () => {
    const user = userEvent.setup();
    function Band() {
      const [open, setOpen] = useState(false);
      return <>
        <button onClick={() => setOpen(true)} type="button">Show Files</button>
        {open ? <ExportRecordSheet open at={AT} destination="zip" outcome="completed" asked={2} writtenPhotos={2} unhashed={0}
          files={madeFiles(2)} notInIt={['Plate 1']} onClose={() => setOpen(false)} /> : null}
      </>;
    }
    render(<Band />, { wrapper: TooltipPrimitive.Provider });
    const opener = screen.getByRole('button', { name: 'Show Files' });
    await user.click(opener);
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getAllByRole('button').map(button => button.textContent || button.getAttribute('aria-label')))
      .toEqual([expect.stringMatching(/^Close/u), 'Show', 'Close']);
    expect(dialog.querySelector('a, [download]')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
    await user.click(opener);
    expect(screen.getByRole('dialog')).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });

  it('loads through React.lazy by its default export', async () => {
    const Lazy = lazy(() => import('./ExportRecordSheet'));
    render(<Suspense fallback={null}><Lazy open at={AT} destination="folder" outcome="completed" asked={1} writtenPhotos={1} unhashed={0}
      files={madeFiles(1)} notInIt={[]} onClose={vi.fn()} /></Suspense>, { wrapper: TooltipPrimitive.Provider });
    expect(await screen.findByText('1 file · Folder')).toBeTruthy();
  });

  it('never shows a file name the record kept only as a digest: the row reads "(name not kept)" and Find cannot reach the digest', async () => {
    expect(FILE_NAME_DIGEST_PREFIX).toBe(EXPORT_FILE_NAME_DIGEST_PREFIX);
    const digest = await storedExportFileName('SKU-1042-red.jpg', 'digest');
    show({ files: [{ fileName: digest, photoName: 'Red mug' }, { fileName: 'mug-002.jpg', photoName: 'Mug 2' }] });
    expect(bodyRows()).toEqual([['(name not kept)', 'Red mug'], ['mug-002.jpg', 'Mug 2']]);
    expect(document.body.textContent).not.toContain(EXPORT_FILE_NAME_DIGEST_PREFIX);
    expect(document.body.textContent).not.toContain(digest.slice(EXPORT_FILE_NAME_DIGEST_PREFIX.length, 20));
  });

  it('takes props only: it imports no record, store or library module', () => {
    const source = readFileSync('src/ui/projects/batch-export-review-lazy/export-record/ExportRecordSheet.tsx', 'utf8');
    const from = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map(match => match[1]);
    expect(from).toEqual(['react', 'lucide-react', '@/ui/primitives/Dialog', '@/ui/primitives/dialogLayout', '@/ui/primitives/SearchInput', '@/ui/projects/projectButtonStyles', './ExportGapLines', './exportRecordCopy', '@/ui/primitives/dialogParts']);
    expect(source).not.toMatch(/clipboard|navigator\.|fetch\(|localStorage|indexedDB/u);
  });
});
