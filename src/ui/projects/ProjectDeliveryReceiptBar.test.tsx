// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { captureDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { recordProjectExportReceipt, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { ProjectDeliveryReceiptBar } from './ProjectDeliveryReceiptBar';
import { PROJECT_DELIVERY_LEDGER_COPY as COPY } from './projectDeliveryLedgerCopy';

const project = { id: 'library-project-cat', createdAt: 7 };
const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function deliver(documents: readonly LibraryDocumentRef[], receipt: Partial<ProjectExportReceipt>, delivered = documents.map(ref => ref.id)) {
  const full: ProjectExportReceipt = { id: 'receipt-1', projectId: project.id, projectCreatedAt: project.createdAt, at: Date.now() - 2 * 3_600_000,
    delivery: 'folder', total: documents.length, requested: documents.length, failed: 0, unrequested: 0, outcome: 'completed', ...receipt };
  expect(recordProjectExportReceipt(full)).toBe(true);
  if (delivered.length) {
    recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId: full.id, at: full.at,
      heads: captureDeliveryHeads(documents), delivered });
  }
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('renders nothing for a project never exported on this device', () => {
  const { container } = render(<ProjectDeliveryReceiptBar project={project} documents={refs(3)} onExportChanged={vi.fn()} />);
  expect(container.textContent).toBe('');
});

it('shows a complete delivery with the changed count and exports exactly the changed photos', () => {
  const documents = refs(300);
  deliver(documents, {});
  const later = documents.map((ref, index) => [3, 40, 77, 150].includes(index) ? { ...ref, revisionAtAdd: 9 } : ref);
  later.push(...refs(301).slice(300));
  const onExportChanged = vi.fn();
  render(<ProjectDeliveryReceiptBar project={project} documents={later} onExportChanged={onExportChanged} />);
  const region = screen.getByRole('region', { name: COPY.region });
  expect(region.textContent).toContain('2 hours ago');
  expect(region.textContent).toContain('Saved to folder · 300 photos');
  expect(region.textContent).toContain('5 photos changed or new since');
  expect(region.getAttribute('data-delivery-status')).toBe('complete');
  fireEvent.click(screen.getByRole('button', { name: COPY.exportChangedLabel(5) }));
  expect(onExportChanged).toHaveBeenCalledTimes(1);
  expect((onExportChanged.mock.calls[0]![0] as LibraryDocumentRef[]).map(ref => ref.id))
    .toEqual(['photo-3', 'photo-40', 'photo-77', 'photo-150', 'photo-300']);
});

it('names a stopped export as stopped, never as delivered, and counts unsaved photos as changed', () => {
  const documents = refs(300);
  deliver(documents, { delivery: 'zip', requested: 41, unrequested: 259, outcome: 'stopped' }, documents.slice(0, 41).map(ref => ref.id));
  render(<ProjectDeliveryReceiptBar project={project} documents={documents} onExportChanged={vi.fn()} />);
  const region = screen.getByRole('region', { name: COPY.region });
  expect(region.textContent).toContain('Export stopped · 41 of 300 photos');
  expect(region.textContent).not.toContain('ZIP requested · 300 photos');
  expect(region.getAttribute('data-delivery-status')).toBe('stopped');
  expect(region.className).not.toMatch(/success|green/);
  expect(screen.getByRole('button', { name: COPY.exportChangedLabel(259) })).toBeTruthy();
});

it('says nothing changed and offers no export when every photo matches, and updates when a later export lands', () => {
  const documents = refs(2);
  render(<ProjectDeliveryReceiptBar project={project} documents={documents} onExportChanged={vi.fn()} />);
  act(() => deliver(documents, {}));
  expect(screen.getByRole('region', { name: COPY.region }).textContent).toContain(COPY.noneChanged);
  expect(screen.queryByRole('button')).toBeNull();
});

it('ignores receipts from an earlier project with the same id', () => {
  deliver(refs(2), { projectCreatedAt: 1 } as Partial<ProjectExportReceipt>, []);
  const { container } = render(<ProjectDeliveryReceiptBar project={project} documents={refs(2)} onExportChanged={vi.fn()} />);
  expect(container.textContent).toBe('');
});

it('never counts held or need-a-check photos as changed after a complete export', () => {
  const documents = refs(33);
  const lookStates = new Map<string, ProjectPhotoLookState>();
  documents.forEach((ref, index) => lookStates.set(ref.id, index < 20 ? 'kept' : index < 23 ? 'ready' : 'needs-check'));
  deliver(documents, {}, documents.slice(0, 20).map(ref => ref.id));
  const { container, rerender } = render(<ProjectDeliveryReceiptBar project={project} documents={documents}
    lookStates={lookStates} onExportChanged={vi.fn()} />);
  const region = screen.getByRole('region', { name: COPY.region });
  expect(region.textContent).toContain(COPY.noneChanged);
  expect(screen.queryByRole('button')).toBeNull();
  const edited = documents.map((ref, index) => index === 4 ? { ...ref, revisionAtAdd: 9 } : ref);
  rerender(<ProjectDeliveryReceiptBar project={project} documents={edited} lookStates={lookStates} onExportChanged={vi.fn()} />);
  expect(container.textContent).toContain(COPY.changedSince(1));
  expect(screen.getByRole('button', { name: COPY.exportChangedLabel(1) })).toBeTruthy();
});
