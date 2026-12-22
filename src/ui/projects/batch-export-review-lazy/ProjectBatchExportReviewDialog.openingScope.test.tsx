// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog, type BatchExportScopeOption } from './ProjectBatchExportReviewDialog';

const SCOPES = PROJECT_BATCH_EXPORT_COPY.photoScopes;
const photo = (id: string, flag?: 'reject'): LibraryDocumentRef => ({
  id, title: `${id}.jpg`, width: 1200, height: 800, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, ...(flag ? { flag } : {}),
});
const photos = ['a', 'b', 'c'].map(id => photo(id));

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function sheet(scopeOptions: readonly BatchExportScopeOption[], patch: {
  readonly lookStatus?: 'loading' | 'unavailable' | 'ready';
  readonly lookStates?: ReadonlyMap<string, ProjectPhotoLookState>;
  readonly onCancel?: () => void;
} = {}) {
  return <ProjectBatchExportReviewDialog documents={photos} scope={SCOPES.all} lookStates={new Map()} lookStatus="ready"
    hasLookReview onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue" scopeOptions={scopeOptions} {...patch} />;
}
const show = (element: JSX.Element) => render(element, { wrapper: TooltipPrimitive.Provider });
const scopeText = () => screen.getByRole('combobox', { name: COPY.scopeLabel }).textContent;
const primary = () => document.querySelector<HTMLButtonElement>('[data-batch-export-confirm]')!;

it('prefers a narrower choice with photos over every photo', () => {
  show(sheet([
    { id: 'shown', documents: [] }, { id: 'all', documents: photos }, { id: 'edited-kept', documents: [] },
    { id: 'selected', documents: [photos[0]!] },
  ]));
  expect(scopeText()).toContain(COPY.scopeOption(SCOPES.selected, 1));
  expect(screen.getByText('No photos are edited or kept yet. This exports 1 photo as it is.')).toBeTruthy();
  expect(primary().disabled).toBe(false);
});

it('still leaves rejects out when only the whole project has photos', () => {
  show(sheet([{ id: 'all', documents: [...photos, photo('r', 'reject')] }, { id: 'edited-kept', documents: [] }]));
  expect(scopeText()).toContain(COPY.scopeOption(SCOPES['except-rejects'], 3));
  expect(screen.getByText('No photos are edited or kept yet. This exports 3 photos as they are.')).toBeTruthy();
});

it('keeps the empty choice in the menu, dimmed, with its reason', async () => {
  const user = userEvent.setup();
  show(sheet([{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [] }]));
  expect(screen.getByText('No photos are edited or kept yet. This exports all 3 photos as they are.')).toBeTruthy();
  await user.click(screen.getByRole('combobox', { name: COPY.scopeLabel }));
  const empty = await screen.findByRole('option', { name: 'Edited or kept photos · none yet' });
  expect(empty.getAttribute('aria-disabled')).toBe('true');
});

it('says nothing extra when the usual choice has photos', () => {
  show(sheet([{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [photos[0]!] }]));
  expect(scopeText()).toContain(COPY.scopeOption(SCOPES['edited-kept'], 1));
  expect(screen.queryByText(/This exports/u)).toBeNull();
});

it.each(['loading', 'unavailable'] as const)('does not widen while kept photos are unknown (%s)', (lookStatus) => {
  show(sheet([{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [] }], { lookStatus }));
  expect(scopeText()).toContain(COPY.scopeOptionEmpty(SCOPES['edited-kept'], 'edited-kept', lookStatus));
  expect(screen.getByText(COPY.lookStatus[lookStatus])).toBeTruthy();
  expect(primary().disabled).toBe(true);
});

it('does not widen under the pointer when the last kept photo stops being kept while the sheet is open', () => {
  const kept = new Map([['a', 'kept'] as const]);
  const { rerender } = show(sheet([{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [photos[0]!] }], { lookStates: kept }));
  expect(primary().disabled).toBe(false);
  rerender(sheet([{ id: 'all', documents: photos }, { id: 'edited-kept', documents: [] }]));
  expect(primary().disabled).toBe(true);
  expect(screen.getByText(COPY.noFinishedPhotos)).toBeTruthy();
});

it('shows one sentence and a single Close when no choice has photos', async () => {
  const onCancel = vi.fn();
  show(sheet([{ id: 'all', documents: [] }, { id: 'edited-kept', documents: [] }], { onCancel }));
  expect(screen.getByText(COPY.nothingToExport)).toBeTruthy();
  expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual(['Close']);
  await userEvent.setup().click(screen.getByRole('button', { name: 'Close' }));
  expect(onCancel).toHaveBeenCalledOnce();
});
