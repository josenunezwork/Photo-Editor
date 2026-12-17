// @vitest-environment jsdom
// Run stays focusable while a result opens, and refuses to start another run.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { COPY } from './marketplaceBatchCopy';
import { runMarketplaceBatchInBrowser, type MarketplaceRunResult } from './marketplaceRun';
import { MarketplaceBatchDialog } from './MarketplaceBatchDialog';

vi.mock('@/state/libraryStore', () => ({ useLibraryStore: (selector: (state: { projects: never[] }) => unknown) => selector({ projects: [] }) }));
vi.mock('@/ui/primitives/Dialog', () => ({ Dialog: ({ children, footer, title }: { children: React.ReactNode; footer?: React.ReactNode; title: string }) => <div role="dialog" aria-label={title}><div>{children}</div><div>{footer}</div></div> }));
vi.mock('./marketplaceRun', async importOriginal => ({ ...await importOriginal<typeof import('./marketplaceRun')>(), runMarketplaceBatchInBrowser: vi.fn() }));

beforeEach(() => { URL.createObjectURL = vi.fn(() => 'blob:marketplace-test'); URL.revokeObjectURL = vi.fn(); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function openPhotoResult(source: ReturnType<typeof createDocument>): MarketplaceRunResult {
  const sourcePath = `open-document/${source.id}/${source.name}`, path = 'images/amazon-main/good.png';
  return {
    report: { images: [{ stem: 'good', source: { path: sourcePath }, error: null, outputs: [{ profileId: 'amazon-main', path, verdict: { overall: 'pass', driftOverride: false, rules: [] } }] }],
      summary: { checked: 1, passed: 1, warned: 0, failed: 0 }, set: {} },
    files: new Map([[path, new Blob(['png'], { type: 'image/png' })]]), skipped: [], stopped: false,
    completion: { state: 'complete', planned: 1, completed: 1, skipped: 0, unfinished: 0 },
  } as unknown as MarketplaceRunResult;
}

describe('marketplace busy controls', () => {
  it('keeps Run focusable while a result opens; a click or Enter does not start another run', async () => {
    const source = createDocument({ name: 'Current', width: 10, height: 10 });
    vi.mocked(runMarketplaceBatchInBrowser).mockResolvedValue(openPhotoResult(source));
    let finishOpen = null as ((value: { opened: boolean }) => void) | null;
    const open = vi.fn(() => new Promise<{ opened: boolean }>(resolve => { finishOpen = resolve; }));
    const user = userEvent.setup();
    render(<MarketplaceBatchDialog onClose={() => {}} sourceDocument={source} canvasActions={{ readExportPreviewPixels: vi.fn(), canAddDocumentTab: true, openFileByMode: open }} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.run(1) }));
    const openButton = await screen.findByRole('button', { name: COPY.openResult });
    expect(runMarketplaceBatchInBrowser).toHaveBeenCalledTimes(1);
    fireEvent.click(openButton);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));

    const run = screen.getByRole('button', { name: COPY.run(1) });
    run.focus();
    expect((run as HTMLButtonElement).disabled).toBe(false);
    expect(run.getAttribute('aria-disabled')).toBe('true');
    await user.click(run);
    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(run);
    expect(runMarketplaceBatchInBrowser).toHaveBeenCalledTimes(1);

    await act(async () => { finishOpen!({ opened: false }); });
    await screen.findByText(COPY.openFailed);
    expect(run.getAttribute('aria-disabled')).toBeNull();
  });
});
