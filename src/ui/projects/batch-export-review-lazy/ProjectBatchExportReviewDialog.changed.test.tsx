// @vitest-environment jsdom
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef } from '@/lib/library/types';
import { PROJECT_BATCH_EXPORT_COPY as PROJECT_COPY } from '@/ui/projects/projectBatchExportCopy';

import { BATCH_EXPORT_REVIEW_COPY as COPY } from './batchExportReviewCopy';
import { ProjectBatchExportReviewDialog } from './ProjectBatchExportReviewDialog';

const photos: LibraryDocumentRef[] = Array.from({ length: 30 }, (_, index) => ({
  id: `photo-${index}`, title: `photo-${index}.png`, width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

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
