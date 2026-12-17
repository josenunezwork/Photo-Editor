// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives';
import CatalogueCheckDialog from './CatalogueCheckDialog';
import { checkCatalogue } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';
import { readCatalogueLookResults } from './catalogueLookResults';

vi.mock('./catalogueAnalysis', () => ({
  checkCatalogue: vi.fn(),
  createCatalogueWorker: () => ({ close: vi.fn() }),
}));
vi.mock('./catalogueLookResults', () => ({ readCatalogueLookResults: vi.fn() }));
beforeEach(() => { vi.mocked(readCatalogueLookResults).mockResolvedValue(new Map()); });
afterEach(() => { cleanup(); vi.mocked(checkCatalogue).mockReset(); });

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({ id, title: id, thumbnail: null, width: 1000, height: 1000, layerCount: 1,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id } })) };
const renderDialog = (onClose = vi.fn()) => render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={onClose}
  onSelect={vi.fn()} onMakeConsistent={vi.fn()} /></TooltipProvider>);

it('says the check failed, offers Try Again once per click, then shows the result', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockRejectedValueOnce(new Error('worker'));
  const { container } = renderDialog();
  expect(await screen.findByText(COPY.failed)).toBeTruthy();
  expect(screen.queryByText(COPY.stopped)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.resume })).toBeNull();
  expect(document.body.querySelector('[data-catalogue-check-failed]')).toBeTruthy();
  expect(checkCatalogue).toHaveBeenCalledTimes(1);
  vi.mocked(checkCatalogue).mockResolvedValueOnce({ checked: 3, different: 0, findings: [] });
  await user.click(screen.getByRole('button', { name: COPY.tryAgain }));
  expect(await screen.findByText(COPY.match)).toBeTruthy();
  expect(screen.queryByText(COPY.failed)).toBeNull();
  expect(checkCatalogue).toHaveBeenCalledTimes(2);
  void container;
});

it('keeps partial findings and says how many photos they come from', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockImplementationOnce(async (_p, _s, onProgress) => {
    onProgress(1, { checked: 1, different: 1, findings: [{ kind: 'background', ids: ['a'] }] });
    throw new Error('decode');
  });
  renderDialog();
  await screen.findByText(COPY.failed);
  Object.assign(screen.getByRole('region', { name: COPY.storefront }).parentElement?.parentElement ?? {}, { scrollTo: vi.fn() });
  await user.click(screen.getByRole('radio', { name: COPY.findings }));
  expect(screen.getByText(COPY.failedFindings(1, 3))).toBeTruthy();
  expect(screen.queryByText(COPY.partialFindings)).toBeNull();
  expect(screen.getByRole('region', { name: new RegExp(COPY.groups.background) })).toBeTruthy();
});

it('keeps Check paused and Resume for the person\'s own Cancel', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockImplementation((_p, signal) => new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  renderDialog();
  await user.click(screen.getByRole('button', { name: COPY.cancel }));
  expect(await screen.findByText(COPY.stopped)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.resume })).toBeTruthy();
  expect(screen.queryByText(COPY.failed)).toBeNull();
  expect(document.body.querySelector('[data-catalogue-check-failed]')).toBeNull();
});

it('shows no failure when the dialog closes mid-run', async () => {
  vi.mocked(checkCatalogue).mockImplementation((_p, signal) => new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const view = renderDialog();
  view.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(document.body.querySelector('[data-catalogue-check-failed]')).toBeNull();
  expect(screen.queryByText(COPY.failed)).toBeNull();
});

it('says so when Look results cannot be read, and still shows the originals', async () => {
  vi.mocked(checkCatalogue).mockResolvedValue({ checked: 3, different: 0, findings: [] });
  vi.mocked(readCatalogueLookResults).mockRejectedValue(new Error('db'));
  renderDialog();
  expect(await screen.findByText(COPY.lookResultsFailed)).toBeTruthy();
  expect(document.body.querySelector('[data-catalogue-look-results-failed]')).toBeTruthy();
  expect(screen.getByRole('region', { name: COPY.storefront }).querySelectorAll('li')).toHaveLength(3);
});
