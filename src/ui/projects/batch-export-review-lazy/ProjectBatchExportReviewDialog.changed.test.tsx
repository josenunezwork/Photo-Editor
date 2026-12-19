// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 30 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(['loading', 'ready'] as const)('keeps the changed photos chosen from the delivery bar while look states are %s', async lookStatus => {
  const changed = photos.slice(0, 5);
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={changed}
      scope={PROJECT_COPY.photoScopes.changed}
      lookStates={new Map(photos.map((photo, index) => [photo.id, index < 13 ? 'kept' : 'needs-check']))}
      lookStatus={lookStatus}
      hasLookReview
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Catalogue"
      scopeOptions={[{ id: 'changed', documents: changed }, { id: 'all', documents: photos }, { id: 'edited-kept', documents: photos.slice(0, 13) }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  expect(screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent)
    .toContain(COPY.scopeOption(PROJECT_COPY.photoScopes.changed, 5));
  // Confirm waits for look states (existing rule); once ready it exports exactly the changed photos.
  if (lookStatus === 'loading') return;
  await userEvent.setup().click(screen.getByRole('button', { name: COPY.zip(5) }));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ documents: changed }));
});

it('preserves catalogue sequence numbers and shows the folder conflict hint on changed scope', async () => {
  vi.stubGlobal('showDirectoryPicker', vi.fn(async () => ({ kind: 'directory' })));
  const user = userEvent.setup();
  const changed = [photos[4]!, photos[19]!];
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={changed}
      namingUniverse={photos}
      scope={PROJECT_COPY.photoScopes.changed}
      lookStates={new Map()}
      initialSettings={{ ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' }}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Summer"
      scopeOptions={[{ id: 'changed', documents: changed }, { id: 'all', documents: photos }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  // Photo #5 and #20 keep their catalogue numbers instead of resetting to _001 and _002.
  expect(document.querySelector('[data-batch-export-preview]')?.textContent).toContain('Summer_005.jpg');

  // Switching Where to Folder… surfaces the conflict selector outside collapsed More options with the changed-scope hint.
  await user.click(screen.getByRole('combobox', { name: COPY.whereLabel }));
  await user.click(await screen.findByRole('option', { name: COPY.whereOptions.folder }));
  const conflict = document.querySelector('[data-batch-export-conflict]');
  const moreOptions = document.querySelector('[data-batch-export-also-write]');
  expect(conflict).not.toBeNull();
  expect(conflict?.getAttribute('data-batch-export-conflict-surfaced')).toBe('true');
  expect(moreOptions?.contains(conflict)).toBe(false);
  expect(screen.getByText(COPY.conflictChangedHint)).toBeTruthy();
  // Safe default remains keep-both.
  expect(screen.getByRole('combobox', { name: COPY.conflictLabel }).textContent).toContain(COPY.conflictPolicies['keep-both']);

  await user.click(screen.getByRole('button', { name: COPY.saveToFolder(2) }));
  await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  expect(onConfirm.mock.calls[0]![0].names.map((entry: { fileName: string }) => entry.fileName))
    .toEqual(['Summer_005.jpg', 'Summer_020.jpg']);
});
