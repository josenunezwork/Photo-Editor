// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { EXPORT_RECORD_COPY as GAP } from './export-record/exportRecordCopy';
import { ProjectBatchExportReviewDialog, type BatchExportScopeOption } from './ProjectBatchExportReviewDialog';

const SCOPES = PROJECT_COPY.photoScopes;
const photo = (index: number, flag?: 'pick' | 'reject'): LibraryDocumentRef => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
  ...(flag ? { flag } : {}),
} as LibraryDocumentRef);
// Eight photos after a cull: two rejects, one pick, five unflagged.
const culled = Array.from({ length: 8 }, (_, index) => photo(index, index === 2 || index === 5 ? 'reject' : index === 0 ? 'pick' : undefined));
const unrejected = culled.filter((_, index) => index !== 2 && index !== 5);

beforeEach(() => {
  localStorage.clear();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(cleanup);

function open(documents: readonly LibraryDocumentRef[], scopeOptions: readonly BatchExportScopeOption[]) {
  const onConfirm = vi.fn();
  render(
    <ProjectBatchExportReviewDialog documents={documents} scope={SCOPES.all} lookStates={new Map()} lookStatus="ready"
      onCancel={vi.fn()} onConfirm={onConfirm} open projectName="Catalogue" scopeOptions={scopeOptions} />,
    { wrapper: TooltipPrimitive.Provider },
  );
  return onConfirm;
}
const scopeBox = () => screen.getByRole('combobox', { name: COPY.scopeLabel });
const confirmButton = (count: number) => screen.getByRole('button', { name: name => name === COPY.zip(count) || name === COPY.confirm(count) });

it('defaults to All except rejects after a cull and exports only the photos that were not rejected', async () => {
  const onConfirm = open(culled, [{ id: 'all', documents: culled }, { id: 'edited-kept', documents: [] }]);
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES['except-rejects'], 6));
  await userEvent.setup().click(confirmButton(6));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ documents: unrejected, scope: SCOPES['except-rejects'] }));
});

it('keeps All selectable and honours an explicit All choice', async () => {
  const user = userEvent.setup();
  const onConfirm = open(culled, [{ id: 'all', documents: culled }]);
  await user.click(scopeBox());
  await user.click(await screen.findByRole('option', { name: COPY.scopeOption(SCOPES.all, 8) }));
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES.all, 8));
  await user.click(confirmButton(8));
  expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ documents: culled, scope: SCOPES.all }));
});

it('offers no extra choice when nothing, or everything, is rejected', () => {
  const plain = culled.map((_, index) => photo(index));
  open(plain, [{ id: 'all', documents: plain }]);
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES.all, 8));
  cleanup();
  const allRejected = culled.map((_, index) => photo(index, 'reject'));
  open(allRejected, [{ id: 'all', documents: allRejected }]);
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES.all, 8));
});

it('leaves a stronger suggestion alone: the changed photos from the delivery bar stay chosen', () => {
  const changed = culled.slice(0, 3);
  open(changed, [{ id: 'changed', documents: changed }, { id: 'all', documents: culled }]);
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES.changed, 3));
});

it('offers to leave the unfinished photo out on the All except rejects default', () => {
  const [a, b, r] = [photo(0), photo(1), photo(2, 'reject')];
  const all = [a, b, r];
  render(
    <ProjectBatchExportReviewDialog documents={all} scope={SCOPES.all} lookStates={new Map([[a.id, 'kept']])} lookStatus="ready"
      onCancel={vi.fn()} onConfirm={vi.fn()} open projectName="Catalogue"
      scopeOptions={[{ id: 'all', documents: all }, { id: 'edited-kept', documents: [a] }]} />,
    { wrapper: TooltipPrimitive.Provider },
  );
  expect(scopeBox().textContent).toContain(COPY.scopeOption(SCOPES['except-rejects'], 2));
  expect(screen.getByText(GAP.unfinished(1))).toBeTruthy();
  expect(screen.getByRole('button', { name: GAP.leaveOut(1) })).toBeTruthy();
});
