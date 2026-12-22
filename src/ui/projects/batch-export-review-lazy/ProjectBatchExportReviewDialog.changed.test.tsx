// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { writeBatchExportPresets, writeRememberedSeveralPresetIds } from '@/lib/library/batchExportPresets';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';
import { lastWrittenNamesOf } from '@/lib/library/exportRecord/exportChanged';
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

it('reuses each photo’s last written file name per size from the export record on Export Changed', async () => {
  const H = '1'.repeat(64);
  const row = (seq: number, refId: string, fileName: string) => ({
    type: 'exported', seq, at: seq, refId, receiptId: 'r-1', fileName, fileDigest: H, fileByteLength: 100, contentKey: null,
  });
  const seqSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' as const };
  writeBatchExportPresets([
    { id: 'large', name: 'Large', settings: seqSettings },
    { id: 'thumb', name: 'Thumb', settings: { ...seqSettings, format: 'webp' } },
  ]);
  writeRememberedSeveralPresetIds('proj-1', ['large', 'thumb']);
  // Earlier export left out photo-1..3, so photo-4 was written as _002 in Large and _007 in Thumb.
  const lastExportedNames = lastWrittenNamesOf([
    row(1, 'photo-0', 'Large/Summer_001.jpg'),
    row(2, 'photo-4', 'Large/Summer_002.jpg'),
    row(3, 'photo-0', 'Thumb/Summer_001.webp'),
    row(4, 'photo-4', 'Thumb/Summer_007.webp'),
  ]);
  const user = userEvent.setup();
  const changed = [photos[4]!, photos[1]!];
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={changed}
      namingUniverse={[...photos].reverse()}
      projectId="proj-1"
      scope={PROJECT_COPY.photoScopes.changed}
      lookStates={new Map()}
      initialSettings={seqSettings}
      lastExportedNames={lastExportedNames}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Summer"
      scopeOptions={[{ id: 'changed', documents: changed }, { id: 'all', documents: photos }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  // Preset summary shows the reused recorded filename for each size, not shifted catalogue numbers.
  const summary = document.querySelector('[data-batch-export-several-summary]')?.textContent ?? '';
  expect(summary).toContain('Large/Summer_002.jpg');
  expect(summary).toContain('Thumb/Summer_007.webp');

  await user.click(screen.getByRole('button', { name: COPY.presets.several.confirm(2, 2) }));
  await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  const confirmed = onConfirm.mock.calls[0]![0];
  expect(confirmed.presetRuns[0].names.map((entry: { fileName: string }) => entry.fileName))
    .toEqual(['Summer_002.jpg', 'Summer_003.jpg']);
  expect(confirmed.presetRuns[1].names.map((entry: { fileName: string }) => entry.fileName))
    .toEqual(['Summer_007.webp', 'Summer_008.webp']);
});

it('stops reusing Export Changed names when switching Scope to All photos, and avoids shared recorded names on Export Changed', async () => {
  const H = '1'.repeat(64);
  const row = (seq: number, refId: string, fileName: string, receiptId = 'r-1') => ({
    type: 'exported', seq, at: seq, refId, receiptId, fileName, fileDigest: H, fileByteLength: 100, contentKey: null,
  });
  const seqSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, namingPattern: 'project-seq' as const };
  // photo-0 and photo-4 both wrote Summer_001.jpg (shared); photo-4 also has Summer_002.jpg as its own name.
  const lastExportedNames = lastWrittenNamesOf([
    row(1, 'photo-0', 'Summer_001.jpg', 'r-1'),
    row(2, 'photo-4', 'Summer_002.jpg', 'r-1'),
    row(3, 'photo-4', 'Summer_001.jpg', 'r-2'),
  ]);
  const user = userEvent.setup();
  const changed = [photos[0]!, photos[4]!];
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog
      documents={changed}
      namingUniverse={photos}
      scope={PROJECT_COPY.photoScopes.changed}
      lookStates={new Map()}
      initialSettings={seqSettings}
      lastExportedNames={lastExportedNames}
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Summer"
      scopeOptions={[{ id: 'changed', documents: changed }, { id: 'all', documents: photos.slice(0, 5) }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  // On Changed scope, photo-0 cannot reuse shared Summer_001.jpg (plans Summer_003.jpg).
  expect(document.querySelector('[data-batch-export-preview]')?.textContent).toContain('Summer_003.jpg');

  // Switching Scope to All photos plans a fresh catalogue sequence starting at Summer_001.jpg.
  await user.click(screen.getByRole('combobox', { name: COPY.scopeLabel }));
  await user.click(await screen.findByRole('option', { name: COPY.scopeOption(PROJECT_COPY.photoScopes.all, 5) }));
  expect(document.querySelector('[data-batch-export-preview]')?.textContent).toContain('Summer_001.jpg');

  // Switching back to Changed restores the safe non-shared Export Changed plan.
  await user.click(screen.getByRole('combobox', { name: COPY.scopeLabel }));
  await user.click(await screen.findByRole('option', { name: COPY.scopeOption(PROJECT_COPY.photoScopes.changed, 2) }));
  expect(document.querySelector('[data-batch-export-preview]')?.textContent).toContain('Summer_003.jpg');

  await user.click(screen.getByRole('button', { name: COPY.confirm(2) }));
  await vi.waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
  expect(onConfirm.mock.calls[0]![0].names.map((entry: { fileName: string }) => entry.fileName))
    .toEqual(['Summer_003.jpg', 'Summer_002.jpg']);
});

it('offered last, the changed photos are a choice and not the default, and the summary says why the rest stay behind', async () => {
  const user = userEvent.setup();
  const onConfirm = vi.fn();
  const project = photos.slice(0, 6).map((photo, index) => index === 5 ? { ...photo, flag: 'reject' as const } : photo);
  const away: LibraryDocumentRef = { ...photos[9]!, source: { kind: 'placeholder', reason: 'remote-pending' } };
  render(
    <ProjectBatchExportReviewDialog
      documents={project}
      namingUniverse={project}
      elsewhere={[away]}
      scope={PROJECT_COPY.photoScopes.all}
      lookStates={new Map(project.map((photo, index) => [photo.id, index === 4 ? 'needs-check' : 'kept']))}
      lookStatus="ready"
      hasLookReview
      onCancel={vi.fn()}
      onConfirm={onConfirm}
      open
      projectName="Catalogue"
      scopeOptions={[{ id: 'all', documents: project }, { id: 'edited-kept', documents: project.slice(0, 4) }, { id: 'changed', documents: project.slice(0, 1) }]}
    />,
    { wrapper: TooltipPrimitive.Provider },
  );
  const scope = screen.getByRole('combobox', { name: COPY.scopeLabel });
  expect(scope.textContent).toContain(COPY.scopeOption(PROJECT_COPY.photoScopes['edited-kept'], 4));
  expect(screen.getByText('4 photos · 3 left out: 1 still needs you, 1 rejected, 1 on another device')).toBeTruthy();
  await user.click(scope);
  await user.click(await screen.findByRole('option', { name: COPY.scopeOption(PROJECT_COPY.photoScopes.changed, 1) }));
  const leftOut = '6 left out: 1 still needs you, 1 rejected, 1 on another device, 3 unchanged since the last export';
  expect(screen.getByText(`1 photo · ${leftOut}`)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: COPY.confirm(1) }));
  // The receipt repeats the sentence; the photos and names are what they were.
  expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ documents: project.slice(0, 1), leftOut }));
});

it('says nothing about what stays behind until the look states are known', () => {
  render(
    <ProjectBatchExportReviewDialog documents={photos} scope={PROJECT_COPY.photoScopes.all} lookStates={new Map()} lookStatus="loading"
      onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue" scopeOptions={[{ id: 'all', documents: photos }]} />,
    { wrapper: TooltipPrimitive.Provider },
  );
  expect(document.querySelector('[data-batch-export-gap]')).toBeNull();
});
