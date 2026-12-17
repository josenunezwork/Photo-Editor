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
  let complete!: (result: Check) => void;
  const pending = new Promise<Check>(resolve => { complete = resolve; });
  vi.mocked(checkCatalogue).mockReturnValue(pending);
  const user = userEvent.setup();
  const onSelect = vi.fn();
  const onMakeConsistent = vi.fn();
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={onSelect}
    onMakeConsistent={onMakeConsistent} /></TooltipProvider>);

  const progress = vi.mocked(checkCatalogue).mock.calls[0][2];
  const storefront = screen.getByRole('region', { name: COPY.storefront });
  expect(within(storefront).getAllByRole('listitem')).toHaveLength(project.documents.length);
  Object.assign(storefront.parentElement?.parentElement ?? {}, { scrollTo: vi.fn() });
  await user.click(screen.getByRole('radio', { name: COPY.findings }));
  expect(screen.getByText(COPY.partialFindings)).toBeTruthy();
  const partial: Check = { checked: 1, different: 1, findings: [{ kind: 'background', ids: ['a'] }] };
  act(() => progress(1, partial));
  const group = screen.getByRole('region', { name: new RegExp(COPY.groups.background) });
  expect(within(group).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.getByText(COPY.progress(1, 3))).toBeTruthy();
  expect(within(group).queryByRole('button', { name: COPY.select })).toBeNull();

  await act(async () => complete({ checked: 3, different: 2, findings: [{ kind: 'background', ids: ['a', 'b'] }] }));
  expect(within(group).getAllByRole('listitem')).toHaveLength(2);
  await user.click(within(group).getByRole('button', { name: COPY.select }));
  await user.click(within(group).getByRole('button', { name: COPY.makeConsistent }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
  expect(onMakeConsistent).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
});

it('offers Make These Consistent on corner logos but only Select These on a busy scene', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockResolvedValue({ checked: 3, different: 3, findings: [
    { kind: 'corner-logo', ids: ['a', 'b'] }, { kind: 'busy', ids: ['c'] }] });
  const onMakeConsistent = vi.fn();
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={vi.fn()}
    onMakeConsistent={onMakeConsistent} /></TooltipProvider>);
  Object.assign(screen.getByRole('region', { name: COPY.storefront }).parentElement?.parentElement ?? {}, { scrollTo: vi.fn() });
  await user.click(screen.getByRole('radio', { name: COPY.findings }));
  const logos = await screen.findByRole('region', { name: new RegExp(COPY.groups['corner-logo']) });
  const busy = screen.getByRole('region', { name: new RegExp(COPY.groups.busy) });
  expect(within(busy).getByRole('button', { name: COPY.select })).toBeTruthy();
  expect(within(busy).queryByRole('button', { name: COPY.makeConsistent })).toBeNull();
  await user.click(within(logos).getByRole('button', { name: COPY.makeConsistent }));
  expect(onMakeConsistent).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
});

it('names the dialog Find Outliers, shows counts as chips and selects everything that stands out from the footer', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockResolvedValue({ checked: 3, different: 2, findings: [
    { kind: 'background', ids: ['a', 'b'] }, { kind: 'dark', ids: ['b'] }] });
  const onSelect = vi.fn();
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={onSelect}
    onMakeConsistent={vi.fn()} /></TooltipProvider>);
  expect(screen.getByRole('dialog', { name: 'Find Outliers' })).toBeTruthy();
  expect((await screen.findByText(COPY.matchChip(1))).textContent).toBe('1 match');
  expect(screen.getByText(COPY.standOutChip(2))).toBeTruthy();
  expect(screen.getByRole('radio', { name: COPY.storefront }).getAttribute('aria-checked')).toBe('true');
  await user.click(screen.getByRole('button', { name: COPY.selectAll(2) }));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(['a', 'b']);
});

it('uses dialogParts header tile, subtitle, content sizing, non-close initial focus, and zero bg-border bars', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockResolvedValue({
    checked: 3,
    different: 1,
    findings: [{ kind: 'background', ids: ['a'] }],
  });
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={vi.fn()}
    onMakeConsistent={vi.fn()} /></TooltipProvider>);

  const dialog = screen.getByRole('dialog', { name: COPY.title });
  expect(dialog.querySelector('[data-dialog-icon-tile="tool"]')).toBeTruthy();
  expect(screen.getByText('Catalogue · 3 photos')).toBeTruthy();
  expect(dialog.className).toContain('max-h-[min(820px,calc(100vh-96px))]');
  expect(dialog.className).not.toContain(' h-[min(820px');

  // Initial focus lands on the active Storefront view radio, never on the header × close button.
  const storefrontRadio = screen.getByRole('radio', { name: COPY.storefront });
  expect(document.activeElement).toBe(storefrontRadio);
  expect(document.activeElement?.getAttribute('aria-label')).not.toMatch(/Close/i);

  // Storefront grid and sticky bar drop bg-border and bg-panel.
  const storefrontList = dialog.querySelector('[data-catalogue-storefront]');
  expect(storefrontList?.className).not.toContain('bg-border');
  expect(dialog.querySelector('.bg-panel')).toBeNull();

  // Semantic tinted status chips replace recessed bg-input chips.
  const matchChip = await screen.findByText(COPY.matchChip(2));
  const standOutChip = screen.getByText(COPY.standOutChip(1));
  expect(matchChip.className).toContain('bg-success-surface');
  expect(standOutChip.className).toContain('bg-warn-surface');
  expect(matchChip.className).not.toContain('bg-input');

  // Findings list drops bg-border and uses quiet/tinted group buttons.
  Object.assign(screen.getByRole('region', { name: COPY.storefront }).parentElement?.parentElement ?? {}, { scrollTo: vi.fn() });
  await user.click(screen.getByRole('radio', { name: COPY.findings }));
  const group = screen.getByRole('region', { name: new RegExp(COPY.groups.background) });
  expect(group.querySelector('ul')?.className).not.toContain('bg-border');
  expect(within(group).getByRole('button', { name: COPY.select }).className).not.toContain('border-control');
  expect(within(group).getByRole('button', { name: COPY.makeConsistent }).className).toContain('bg-accent-surface');
});

it('shows DialogEmptyState in Findings when no photos stand out', async () => {
  const user = userEvent.setup();
  vi.mocked(checkCatalogue).mockResolvedValue({ checked: 3, different: 0, findings: [] });
  render(<TooltipProvider><CatalogueCheckDialog project={project} onClose={vi.fn()} onSelect={vi.fn()}
    onMakeConsistent={vi.fn()} /></TooltipProvider>);

  await screen.findByText(COPY.match);
  Object.assign(screen.getByRole('region', { name: COPY.storefront }).parentElement?.parentElement ?? {}, { scrollTo: vi.fn() });
  await user.click(screen.getByRole('radio', { name: COPY.findings }));

  const findingsRegion = screen.getByRole('region', { name: COPY.findings });
  expect(within(findingsRegion).getByText(COPY.noFindings)).toBeTruthy();
  expect(findingsRegion.querySelector('.rounded-full.bg-accent-surface')).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.close }).className).toContain('bg-action');
});
