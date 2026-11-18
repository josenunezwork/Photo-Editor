// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives';
import CatalogueCheckDialog from './CatalogueCheckDialog';
import { checkCatalogue } from './catalogueAnalysis';
import { CATALOGUE_CHECK_COPY as COPY } from './catalogueCheckCopy';

vi.mock('./catalogueAnalysis', () => ({
  checkCatalogue: vi.fn(),
  createCatalogueWorker: () => ({ close: vi.fn() }),
}));
afterEach(cleanup);

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({ id, title: id, thumbnail: null, width: 1000, height: 1000, layerCount: 1,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id } })) };

it('shows all storefront tiles before analysis and fills Findings while the check is still running', async () => {
  type Check = Awaited<ReturnType<typeof checkCatalogue>>;
  const result = Promise.withResolvers<Check>();
  const started = Promise.withResolvers<Parameters<typeof checkCatalogue>[2]>();
  vi.mocked(checkCatalogue).mockImplementation((_project, _signal, progress) => {
    started.resolve(progress);
    return result.promise;
  });
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const onMakeConsistent = vi.fn();
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={onSelect}
    onMakeConsistent={onMakeConsistent} /></TooltipProvider>);

  const progress = await started.promise;
  const storefront = screen.getByRole('region', { name: COPY.storefront });
  expect(within(storefront).getAllByRole('listitem')).toHaveLength(project.documents.length);
  await user.click(screen.getByRole('button', { name: COPY.findings }));
  expect(screen.getByText(COPY.partialFindings)).toBeTruthy();
  const partial: Check = { checked: 1, different: 1, findings: [{ kind: 'background', ids: ['a'] }] };
  act(() => progress(1, partial));
  const group = screen.getByRole('region', { name: new RegExp(COPY.groups.background) });
  expect(within(group).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText(COPY.progress(1, 3))).toBeTruthy();
  expect(within(group).queryByRole('button', { name: COPY.select })).toBeNull();

  await act(async () => result.resolve({ checked: 3, different: 2, findings: [{ kind: 'background', ids: ['a', 'b'] }] }));
  expect(within(group).getAllByRole('listitem')).toHaveLength(2);
  await user.click(within(group).getByRole('button', { name: COPY.select }));
  await user.click(within(group).getByRole('button', { name: COPY.makeConsistent }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
  expect(onMakeConsistent).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
});
