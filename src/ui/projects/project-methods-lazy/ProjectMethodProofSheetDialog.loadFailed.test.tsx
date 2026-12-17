// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { ProofSheetDataset } from './projectMethodProofSheet';
import { PROJECT_METHOD_PROOF_SHEET_COPY as COPY } from './projectMethodProofSheetCopy';

const mocks = vi.hoisted(() => ({
  loadDataset: vi.fn(),
  loadAssets: vi.fn(),
}));

vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {} }));

vi.mock('./projectMethodProofSheet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./projectMethodProofSheet')>()),
  loadProofSheetDataset: mocks.loadDataset,
  loadProofSheetPageAssets: mocks.loadAssets,
}));

const { ProjectMethodProofSheetDialog } = await import('./ProjectMethodProofSheetDialog');

const project = { id: 'p', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject;

function dataset(count: number): ProofSheetDataset {
  return {
    projectName: 'Catalogue',
    lookName: 'Look',
    settingsLine: '',
    entries: Array.from({ length: count }, (_unused, ordinal) => ({
      jobId: 'j',
      ordinal,
      documentRefId: `d-${ordinal}`,
      title: `d-${ordinal}.jpg`,
      thumbnail: null,
      bucket: 'kept' as const,
      reason: null,
    })),
    keptTotal: count,
    readyTotal: 0,
    checksTotal: 0,
  };
}

function renderDialog(onClose = vi.fn()) {
  return render(<ProjectMethodProofSheetDialog onClose={onClose} project={project} source={{ kind: 'job', jobId: 'j' }} />);
}

const emptyAssets = { pairs: new Map(), checkThumbnails: new Map() };

afterEach(() => {
  cleanup();
  mocks.loadDataset.mockReset();
  mocks.loadAssets.mockReset();
});

describe('Proof Sheet load failures', () => {
  it('says the results could not be read, retries only on click, and then shows the scopes', async () => {
    mocks.loadDataset.mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce(dataset(3));
    mocks.loadAssets.mockResolvedValue(emptyAssets);
    renderDialog();

    await screen.findByText(COPY.loadFailed);
    expect(document.querySelector('[data-project-proof-sheet-load-failed]')).not.toBeNull();
    expect(screen.queryByText(COPY.emptyScope)).toBeNull();
    expect((screen.getByRole('button', { name: COPY.save }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label') ?? '').not.toContain('Close Proof Sheet');
    expect(document.activeElement).toBe(document.querySelector('div[data-project-method-proof-sheet="true"]'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(mocks.loadDataset).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    await screen.findByText(COPY.photosKept(3));
    expect(mocks.loadDataset).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(COPY.loadFailed)).toBeNull();
  });

  it('shows a page line with Try Again when the page assets reject, and does not mark the page ready', async () => {
    mocks.loadDataset.mockResolvedValue(dataset(2));
    mocks.loadAssets.mockRejectedValueOnce(new Error('decode failed')).mockResolvedValue(emptyAssets);
    renderDialog();

    await screen.findByText(COPY.pageFailed);
    expect(document.querySelector('[data-project-proof-sheet-page-failed]')).not.toBeNull();
    expect(document.querySelector('[data-proof-sheet-preview-ready]')).toBeNull();
    expect(mocks.loadAssets).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: COPY.tryAgain }));
    await waitFor(() => expect(document.querySelector('[data-proof-sheet-preview-ready="true"]')).not.toBeNull());
    expect(mocks.loadAssets).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(COPY.pageFailed)).toBeNull();
  });

  it('shows nothing when the page load is aborted', async () => {
    mocks.loadDataset.mockResolvedValue(dataset(2));
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    mocks.loadAssets.mockRejectedValue(abort);
    renderDialog();

    await screen.findByRole('img', { name: COPY.previewLabel(1, 1) });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByText(COPY.pageFailed)).toBeNull();
    expect(document.querySelector('[data-proof-sheet-preview-ready]')).toBeNull();
  });

  it('shows nothing when the dialog closes before a failing load settles', async () => {
    let reject: (error: Error) => void = () => {};
    mocks.loadDataset.mockReturnValue(new Promise((_resolve, rejectFn) => { reject = rejectFn; }));
    const view = renderDialog();
    await screen.findByText(COPY.loadingResults);
    view.unmount();
    reject(new Error('late'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(document.querySelector('[data-project-proof-sheet-load-failed]')).toBeNull();
  });

  it('keeps the empty copy for a run that really has no photos', async () => {
    mocks.loadDataset.mockResolvedValue(dataset(0));
    renderDialog();

    await screen.findByText(COPY.emptyScope);
    expect(screen.queryByText(COPY.loadFailed)).toBeNull();
    expect(screen.queryByText(COPY.tryAgain)).toBeNull();
  });
});
