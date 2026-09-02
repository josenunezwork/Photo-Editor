// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { PlaceDocumentCompositeCopyRequest } from '@/lib/automation/agent/canvasPort';
import * as outputCoordinator from '@/automationRuntime/agentOutputCoordinator';

import { AgentOutputWorkspace } from './AgentOutputWorkspace';

function documentFixture(id: string) {
  const layer = createRasterLayer({ id: `${id}-layer`, name: id, width: 20, height: 10 });
  const document = createDocument({ id, name: id, width: 20, height: 10, layers: [layer], activeLayerId: layer.id });
  document.revision = 2;
  return document;
}

function runtime() {
  const target = documentFixture('target'); const source = documentFixture('source');
  let currentTarget = target;
  let targetGeneration = 3;
  let historyEntries = 0;
  return {
    actions: {
      snapshotComposite: vi.fn(async () => ({ blob: { arrayBuffer: async () => new TextEncoder().encode('pixels').buffer } as unknown as Blob, dataUrl: 'data:image/png;base64,cGl4ZWxz', height: 10, sourceHeight: 10, sourceRawDigest: '6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37', sourceWidth: 20, width: 20 })),
      prepareReviewedExport: vi.fn(async (request: { readonly fileName?: string }) => ({ byteLength: 6, digest: 'a'.repeat(64), fileName: request.fileName ?? 'gimpshop-1.png', format: 'png' as const, height: 10, preview: null, previewArtifactDigest: 'a'.repeat(64), previewKind: 'exact-artifact' as const, receiptStatus: 'prepared' as const, handle: 'prepared', width: 20 })),
      downloadPreparedExport: vi.fn(async (_handle: string, before?: () => Promise<void>) => { await before?.(); return { status: 'download-requested' as const, fileName: 'gimpshop-1.png', digest: 'a'.repeat(64) }; }),
      discardPreparedExport: vi.fn(),
      placeDocumentCompositeCopy: vi.fn(async (_request: PlaceDocumentCompositeCopyRequest) => { currentTarget = { ...target, revision: target.revision + 1 }; targetGeneration += 1; historyEntries += 1; return { status: 'placed' as const, historyLabel: 'Place Embedded Copy', sourceDigest: '6ec9c2b0eb14010746c8bce8939303b382344b296206612eb8a907a37b2b2f37', targetRevisionAfter: currentTarget.revision, publicationWitness: { targetAfter: currentTarget, documentId: target.id, revisionBefore: target.revision, revisionAfter: currentTarget.revision, generationBefore: targetGeneration - 1, generationAfter: targetGeneration, historyEntryId: 'history-' + currentTarget.revision } }; }),
    },
    currentTarget: () => ({ label: 'Current target', witness: { document: currentTarget, documentId: currentTarget.id, revision: currentTarget.revision, generation: targetGeneration } }),
    historyEntries: () => historyEntries,
    openTabs: () => [{ label: 'Source tab', witness: { document: source, documentId: source.id, revision: source.revision, generation: 2 } }, { label: 'Current target', witness: { document: target, documentId: target.id, revision: target.revision, generation: targetGeneration } }],
  };
}

function deferred<T>() {
  let resolvePromise: ((value: T) => void) | undefined;
  return {
    promise: new Promise<T>((resolve) => { resolvePromise = resolve; }),
    resolve: (value: T) => resolvePromise?.(value),
  };
}

afterEach(() => { vi.restoreAllMocks(); cleanup(); });

describe('AgentOutputWorkspace', () => {
  it('requires separate accessible local reviews for encoding, browser download, and embedded copy', async () => {
    const user = userEvent.setup(); const subject = runtime();
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    expect(screen.getByText(/Provider proposals cannot select/i)).not.toBeNull();
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await user.click(await screen.findByRole('button', { name: 'Request Browser Download' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Download requested/i));
    await user.selectOptions(screen.getByLabelText('Local source tab'), 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await user.click(await screen.findByRole('button', { name: 'Place Embedded Document Copy' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Embedded Document Copy placed/i));
  });

  it('recovers its controls and clears superseded reviews when coordinator calls reject', async () => {
    const user = userEvent.setup(); const subject = runtime();
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);

    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    vi.spyOn(outputCoordinator, 'approvePendingAgentExportReview').mockRejectedValueOnce(new Error('encode rejected'));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Encoding status is uncertain/i));
    expect((screen.getByRole('button', { name: 'Prepare Local Export Review' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Approve Encoding Locally' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    vi.spyOn(outputCoordinator, 'requestApprovedAgentExportDownload').mockRejectedValueOnce(new Error('download rejected'));
    await user.click(await screen.findByRole('button', { name: 'Request Browser Download' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Browser download status is uncertain/i));
    expect((screen.getByRole('button', { name: 'Prepare Local Export Review' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Request Browser Download' })).toBeNull();

    await user.selectOptions(screen.getByLabelText('Local source tab'), 'source');
    vi.spyOn(outputCoordinator, 'createLocalCopyReview').mockRejectedValueOnce(new Error('preview rejected'));
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/No copy was placed/i));
    expect((screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }) as HTMLButtonElement).disabled).toBe(false);

    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    vi.spyOn(outputCoordinator, 'approveLocalCopyReview').mockRejectedValueOnce(new Error('copy rejected'));
    await user.click(await screen.findByRole('button', { name: 'Place Embedded Document Copy' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/may have changed the target/i));
    expect((screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'Place Embedded Document Copy' })).toBeNull();
  });

  it('declares a count and renders an exact prepared preview card for every approved artifact', async () => {
    const user = userEvent.setup(); const subject = runtime();
    let handle = 0;
    subject.actions.prepareReviewedExport.mockImplementation(async (request: { fileName?: string }) => { const digest = `${String(++handle).padStart(2, '0')}${'a'.repeat(62)}`; return { byteLength: 6, digest, fileName: request.fileName ?? 'file', format: 'png' as const, height: 10, preview: null, previewArtifactDigest: digest, previewKind: 'exact-artifact' as const, receiptStatus: 'prepared' as const, handle: `prepared-${handle}`, width: 20 }; });
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    await user.clear(screen.getByLabelText('Approved file count'));
    await user.type(screen.getByLabelText('Approved file count'), '2');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    expect(await screen.findByText(/Review current target.*2 PNG files/i)).not.toBeNull();
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    expect(await screen.findByText(/Prepared 2 exact PNG artifacts/i)).not.toBeNull();
    expect(await screen.findByRole('button', { name: 'Request 2 Browser Downloads' })).not.toBeNull();
  });

  it('releases a late prepared artifact instead of publishing it after unmount', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const deferredState: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    const deferred = new Promise<unknown>((resolve) => { deferredState.resolve = resolve; });
    vi.spyOn(outputCoordinator, 'approvePendingAgentExportReview').mockReturnValue(deferred as ReturnType<typeof outputCoordinator.approvePendingAgentExportReview>);
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" />);
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    view.unmount();
    deferredState.resolve?.({ code: 'prepared', review: { prepared: [{ handle: 'late', byteLength: 1, digest: 'a'.repeat(64), previewArtifactDigest: 'a'.repeat(64), previewKind: 'exact-artifact', fileName: 'late.png', format: 'png', height: 1, width: 1, preview: null, receiptStatus: 'prepared' }] } });
    await Promise.resolve(); await Promise.resolve();
    expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('late');
  });

  it('opens the export route directly at its first declaration control and keeps copy controls out of the flow', async () => {
    render(<AgentOutputWorkspace runtime={runtime()} runId="output-run" task="export" />);
    const pattern = screen.getByLabelText('Filename pattern');
    await waitFor(() => expect(document.activeElement).toBe(pattern));
    expect(screen.getByRole('status').textContent).toMatch(/Output Assembly opened for local export/i);
    expect(screen.queryByLabelText('Local source tab')).toBeNull();
    expect(pattern.className).toContain('min-h-11');
    expect(screen.getByText('Advanced limits').className).toContain('min-h-11');
  });

  it('opens the copy route directly at source selection without making the user traverse export fields', async () => {
    render(<AgentOutputWorkspace runtime={runtime()} runId="output-run" task="embedded-copy" />);
    const source = screen.getByLabelText('Local source tab');
    await waitFor(() => expect(document.activeElement).toBe(source));
    expect(screen.getByRole('status').textContent).toMatch(/Output Assembly opened for embedded document copy/i);
    expect(screen.queryByLabelText('Filename pattern')).toBeNull();
  });

  it('offers reversible export escapes, releases prepared handles, and restores declaration focus', async () => {
    const user = userEvent.setup(); const subject = runtime();
    render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    const pattern = screen.getByLabelText('Filename pattern');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Revise Declaration' }));
    expect(screen.queryByRole('button', { name: 'Approve Encoding Locally' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pattern));
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await user.click(await screen.findByRole('button', { name: 'Discard Prepared Export' }));
    await waitFor(() => expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared'));
    expect(screen.queryByRole('button', { name: 'Request Browser Download' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(pattern));
  });

  it('clears a copy review and restores source choice when choosing a different source', async () => {
    const user = userEvent.setup();
    render(<AgentOutputWorkspace runtime={runtime()} runId="output-run" task="embedded-copy" />);
    const source = screen.getByLabelText('Local source tab');
    await user.selectOptions(source, 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await user.click(await screen.findByRole('button', { name: 'Choose Different Source' }));
    expect(screen.queryByRole('button', { name: 'Place Embedded Document Copy' })).toBeNull();
    expect((source as HTMLSelectElement).value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(source));
  });

  it('revokes hidden review authority when a route changes between export and embedded copy', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    expect(await screen.findByRole('button', { name: 'Request Browser Download' })).not.toBeNull();
    view.rerender(<AgentOutputWorkspace runtime={subject} runId="output-run" task="embedded-copy" />);
    await waitFor(() => expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared'));
    expect(screen.queryByRole('button', { name: 'Request Browser Download' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Approve Encoding Locally' })).toBeNull();
    const source = screen.getByLabelText('Local source tab') as HTMLSelectElement;
    await user.selectOptions(source, 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    expect(await screen.findByRole('button', { name: 'Place Embedded Document Copy' })).not.toBeNull();
    view.rerender(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Place Embedded Document Copy' })).toBeNull());
    expect(screen.queryByLabelText('Local source tab')).toBeNull();
    expect(screen.getByLabelText('Filename pattern')).not.toBeNull();
  });

  it('revokes a deferred final browser download on route change before its browser-I/O fence and suppresses late publication', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const browserGate = deferred<void>();
    subject.actions.downloadPreparedExport.mockImplementation(async (_handle, before) => {
      await browserGate.promise;
      await before?.();
      return { status: 'download-requested' as const, fileName: 'gimpshop-1.png', digest: 'a'.repeat(64) };
    });
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await user.click(await screen.findByRole('button', { name: 'Request Browser Download' }));
    await waitFor(() => expect(subject.actions.downloadPreparedExport).toHaveBeenCalledOnce());
    view.rerender(<AgentOutputWorkspace runtime={subject} runId="output-run" task="embedded-copy" />);
    browserGate.resolve();
    await waitFor(() => expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared'));
    expect(screen.queryByRole('status')?.textContent ?? '').not.toMatch(/Download requested|Browser download status is uncertain/i);
    await waitFor(() => expect(screen.getByRole('region', { name: 'Output Assembly' }).getAttribute('aria-busy')).toBe('false'));
  });

  it('does not publish a deferred final browser download after unmount', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const browserGate = deferred<void>();
    subject.actions.downloadPreparedExport.mockImplementation(async (_handle, before) => {
      await browserGate.promise;
      await before?.();
      return { status: 'download-requested' as const, fileName: 'gimpshop-1.png', digest: 'a'.repeat(64) };
    });
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await user.click(await screen.findByRole('button', { name: 'Request Browser Download' }));
    await waitFor(() => expect(subject.actions.downloadPreparedExport).toHaveBeenCalledOnce());
    view.unmount();
    browserGate.resolve();
    await waitFor(() => expect(subject.actions.discardPreparedExport).toHaveBeenCalledWith('prepared'));
  });

  it('suppresses deferred final embedded-copy publication after a route change', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const canvasGate = deferred<void>();
    const originalPlace = subject.actions.placeDocumentCompositeCopy.getMockImplementation();
    if (!originalPlace) throw new Error('fixture place action missing');
    const revisionBefore = subject.currentTarget().witness.revision;
    const historyBefore = subject.historyEntries();
    subject.actions.placeDocumentCompositeCopy.mockImplementation(async (request) => {
      await canvasGate.promise;
      if (!request.assertCurrent?.()) throw new Error('copy-revoked-before-install');
      return originalPlace(request);
    });
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="embedded-copy" />);
    await user.selectOptions(screen.getByLabelText('Local source tab'), 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await user.click(await screen.findByRole('button', { name: 'Place Embedded Document Copy' }));
    await waitFor(() => expect(subject.actions.placeDocumentCompositeCopy).toHaveBeenCalledOnce());
    view.rerender(<AgentOutputWorkspace runtime={subject} runId="output-run" task="export" />);
    canvasGate.resolve();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Output Assembly' }).getAttribute('aria-busy')).toBe('false'));
    expect(subject.currentTarget().witness.revision).toBe(revisionBefore);
    expect(subject.historyEntries()).toBe(historyBefore);
    expect(screen.queryByRole('status')?.textContent ?? '').not.toMatch(/Embedded Document Copy placed|may have changed the target/i);
  });

  it('does not publish a deferred final embedded-copy result after unmount', async () => {
    const user = userEvent.setup(); const subject = runtime();
    const canvasGate = deferred<void>();
    const originalPlace = subject.actions.placeDocumentCompositeCopy.getMockImplementation();
    if (!originalPlace) throw new Error('fixture place action missing');
    const revisionBefore = subject.currentTarget().witness.revision;
    const historyBefore = subject.historyEntries();
    subject.actions.placeDocumentCompositeCopy.mockImplementation(async (request) => {
      await canvasGate.promise;
      if (!request.assertCurrent?.()) throw new Error('copy-revoked-before-install');
      return originalPlace(request);
    });
    const view = render(<AgentOutputWorkspace runtime={subject} runId="output-run" task="embedded-copy" />);
    await user.selectOptions(screen.getByLabelText('Local source tab'), 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await user.click(await screen.findByRole('button', { name: 'Place Embedded Document Copy' }));
    await waitFor(() => expect(subject.actions.placeDocumentCompositeCopy).toHaveBeenCalledOnce());
    view.unmount();
    canvasGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(subject.currentTarget().witness.revision).toBe(revisionBefore);
    expect(subject.historyEntries()).toBe(historyBefore);
  });

  it('revokes a deferred browser-download handoff when the Canvas runtime is replaced', async () => {
    const user = userEvent.setup(); const oldRuntime = runtime(); const newRuntime = runtime();
    const browserGate = deferred<void>(); let browserIoEntered = false;
    oldRuntime.actions.downloadPreparedExport.mockImplementation(async (_handle, before) => {
      await browserGate.promise;
      await before?.();
      browserIoEntered = true;
      return { status: 'download-requested' as const, fileName: 'gimpshop-1.png', digest: 'a'.repeat(64) };
    });
    const view = render(<AgentOutputWorkspace runtime={oldRuntime} runId="output-run" task="export" />);
    await user.click(screen.getByRole('button', { name: 'Prepare Local Export Review' }));
    await user.click(await screen.findByRole('button', { name: 'Approve Encoding Locally' }));
    await user.click(await screen.findByRole('button', { name: 'Request Browser Download' }));
    await waitFor(() => expect(oldRuntime.actions.downloadPreparedExport).toHaveBeenCalledOnce());
    view.rerender(<AgentOutputWorkspace runtime={newRuntime} runId="output-run" task="export" />);
    browserGate.resolve();
    await waitFor(() => expect(oldRuntime.actions.discardPreparedExport).toHaveBeenCalledWith('prepared'));
    expect(browserIoEntered).toBe(false);
    expect(screen.queryByRole('status')?.textContent ?? '').not.toMatch(/Download requested|Browser download status is uncertain/i);
  });

  it('suppresses a deferred embedded-copy result when the Canvas runtime is replaced', async () => {
    const user = userEvent.setup(); const oldRuntime = runtime(); const newRuntime = runtime();
    const canvasGate = deferred<void>();
    const originalPlace = oldRuntime.actions.placeDocumentCompositeCopy.getMockImplementation();
    if (!originalPlace) throw new Error('fixture place action missing');
    const revisionBefore = oldRuntime.currentTarget().witness.revision;
    const historyBefore = oldRuntime.historyEntries();
    oldRuntime.actions.placeDocumentCompositeCopy.mockImplementation(async (request) => {
      await canvasGate.promise;
      if (!request.assertCurrent?.()) throw new Error('copy-revoked-before-install');
      return originalPlace(request);
    });
    const view = render(<AgentOutputWorkspace runtime={oldRuntime} runId="output-run" task="embedded-copy" />);
    await user.selectOptions(screen.getByLabelText('Local source tab'), 'source');
    await user.click(screen.getByRole('button', { name: 'Prepare Local Embedded Document Copy Review' }));
    await user.click(await screen.findByRole('button', { name: 'Place Embedded Document Copy' }));
    await waitFor(() => expect(oldRuntime.actions.placeDocumentCompositeCopy).toHaveBeenCalledOnce());
    view.rerender(<AgentOutputWorkspace runtime={newRuntime} runId="output-run" task="embedded-copy" />);
    canvasGate.resolve();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Output Assembly' }).getAttribute('aria-busy')).toBe('false'));
    expect(oldRuntime.currentTarget().witness.revision).toBe(revisionBefore);
    expect(oldRuntime.historyEntries()).toBe(historyBefore);
    expect(newRuntime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
    expect(screen.queryByRole('status')?.textContent ?? '').not.toMatch(/Embedded Document Copy placed|may have changed the target/i);
  });
});
