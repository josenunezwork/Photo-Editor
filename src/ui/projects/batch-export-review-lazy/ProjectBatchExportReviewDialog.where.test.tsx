// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_SETTINGS_STORAGE_KEY,
  DEFAULT_BATCH_EXPORT_SETTINGS,
  INDIVIDUAL_BATCH_EXPORT_LIMIT,
  type BatchExportDestination,
} from '@/lib/library/batchExportSettings';
import { planConfiguredBatchExportNames } from '@/lib/library/batchExportNamePlanner';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

type User = ReturnType<typeof userEvent.setup>;

const photo = (id: string): LibraryDocumentRef => ({
  id, title: `${id}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
});
const photos = (count: number) => Array.from({ length: count }, (_, index) => photo(`p${index + 1}`));
const directory = { kind: 'directory', name: 'Out' } as unknown as FileSystemDirectoryHandle;
const where = () => screen.getByRole('combobox', { name: COPY.whereLabel });
const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

function show(documents: LibraryDocumentRef[], extra: Partial<Parameters<typeof ProjectBatchExportReviewDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const props = {
    documents, scope: 'Selected', lookStates: new Map(), onCancel: vi.fn(), onConfirm, open: true, projectName: 'Catalogue',
    ...extra,
  };
  const view = render(<ProjectBatchExportReviewDialog {...props} />, { wrapper: TooltipPrimitive.Provider });
  return { onConfirm, view, props };
}

async function openWhere(user: User) {
  await user.click(where());
  return screen.findAllByRole('option');
}

async function chooseWhere(user: User, label: string) {
  await user.click(where());
  await user.click(await screen.findByRole('option', { name: label }));
}

beforeEach(() => {
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => directory));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.removeItem(BATCH_EXPORT_SETTINGS_STORAGE_KEY);
});

describe('export dialog: Where', () => {
  it.each([
    [1, COPY.whereOptions.downloads, COPY.confirm(1)],
    [INDIVIDUAL_BATCH_EXPORT_LIMIT, COPY.whereOptions.downloads, COPY.confirm(INDIVIDUAL_BATCH_EXPORT_LIMIT)],
    [INDIVIDUAL_BATCH_EXPORT_LIMIT + 1, COPY.whereOptions.zip, COPY.zip(INDIVIDUAL_BATCH_EXPORT_LIMIT + 1)],
  ])('defaults %i photos to %s', (count, whereLabel, primaryLabel) => {
    show(photos(count));
    expect(where().textContent).toContain(whereLabel);
    expect(primary().textContent).toBe(primaryLabel);
  });

  it.each([
    ['zip', true, COPY.whereOptions.zip, COPY.zip(1)],
    ['folder', true, COPY.whereOptions.folder, COPY.saveToFolder(1)],
    // As on main: without folder access a resumed folder export falls back to the count's default.
    ['folder', false, COPY.whereOptions.downloads, COPY.confirm(1)],
  ] as const)('resuming a %s export (folder access: %s) defaults to %s', (destination, folderAccess, whereLabel, primaryLabel) => {
    if (!folderAccess) vi.stubGlobal('showDirectoryPicker', undefined);
    const settings = DEFAULT_BATCH_EXPORT_SETTINGS;
    const all = photos(2);
    const names = planConfiguredBatchExportNames(all, 'Catalogue', settings);
    show(all.slice(1), { resume: { destination, settings, names } });
    expect(where().textContent).toContain(whereLabel);
    expect(primary().textContent).toBe(primaryLabel);
  });

  it.each([
    [COPY.whereOptions.downloads, { kind: 'downloads' }],
    [COPY.whereOptions.zip, { kind: 'zip' }],
    [COPY.whereOptions.folder, { kind: 'folder', directory }],
  ] as const)('%s sends the same destination, settings and audit snapshot as the old button', async (label, destination) => {
    const user = userEvent.setup();
    const documents = photos(2);
    const { onConfirm } = show(documents);
    await user.click(screen.getByRole('checkbox', { name: COPY.includeExportAuditLabel }));
    await chooseWhere(user, label);
    await user.click(primary());
    await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    const confirmed = onConfirm.mock.calls[0]![0];
    expect(confirmed.destination as BatchExportDestination).toEqual(destination);
    expect(confirmed).toEqual({
      settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, includeExportAuditCsv: true, sourceChoice: 'edited' },
      destination,
      documents,
      scope: 'Selected',
      names: planConfiguredBatchExportNames(documents, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS),
      auditContext: expect.objectContaining({
        selectedIds: new Set(documents.map(({ id }) => id)), scope: 'Selected',
      }),
    });
    expect(window.showDirectoryPicker).toHaveBeenCalledTimes(destination.kind === 'folder' ? 1 : 0);
  });

  it('shows Folder as refused with its reason when the browser has no folder access', async () => {
    vi.stubGlobal('showDirectoryPicker', undefined);
    const user = userEvent.setup();
    show(photos(3));
    const options = await openWhere(user);
    const folder = options.find(option => option.textContent === COPY.whereFolderRefused);
    expect(folder).toBeTruthy();
    expect(folder!.getAttribute('aria-disabled')).toBe('true');
    expect(options.find(option => option.textContent === COPY.whereOptions.zip)!.getAttribute('aria-disabled')).toBeNull();
  });

  it('shows Downloads as refused above the limit and when finishing an export', async () => {
    const user = userEvent.setup();
    show(photos(INDIVIDUAL_BATCH_EXPORT_LIMIT + 1));
    const options = await openWhere(user);
    const downloads = options.find(option => option.textContent === COPY.whereDownloadsRefused(INDIVIDUAL_BATCH_EXPORT_LIMIT));
    expect(downloads!.getAttribute('aria-disabled')).toBe('true');
    cleanup();
    const all = photos(2);
    const names = planConfiguredBatchExportNames(all, 'Catalogue', DEFAULT_BATCH_EXPORT_SETTINGS);
    show(all.slice(1), { resume: { destination: 'zip', settings: DEFAULT_BATCH_EXPORT_SETTINGS, names } });
    const resumed = await openWhere(userEvent.setup());
    expect(resumed.find(option => option.textContent === COPY.whereDownloadsResumeRefused)!.getAttribute('aria-disabled'))
      .toBe('true');
  });

  it('falls back to ZIP when a Downloads choice stops fitting the photo count', async () => {
    const user = userEvent.setup();
    const { view, props, onConfirm } = show(photos(2));
    await chooseWhere(user, COPY.whereOptions.zip);
    await chooseWhere(user, COPY.whereOptions.downloads);
    view.rerender(<ProjectBatchExportReviewDialog {...props} documents={photos(5)} />);
    expect(primary().textContent).toBe(COPY.zip(5));
    await user.click(primary());
    expect(onConfirm.mock.calls[0]![0].destination).toEqual({ kind: 'zip' });
  });

  it('forgets the choice when the dialog closes', async () => {
    const user = userEvent.setup();
    const { view, props } = show(photos(3));
    await chooseWhere(user, COPY.whereOptions.folder);
    expect(primary().textContent).toBe(COPY.saveToFolder(3));
    view.rerender(<ProjectBatchExportReviewDialog {...props} open={false} />);
    view.rerender(<ProjectBatchExportReviewDialog {...props} open />);
    expect(primary().textContent).toBe(COPY.zip(3));
  });
});
