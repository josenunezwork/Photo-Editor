// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { BADGE_DESIGNS } from '@/lib/badge/badgeDesigns';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useAdjustmentClipboardStore } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { closeGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { makeBadge } from '@/ui/badges/makeBadge';
import { copyAdjustments, giveEditToProject } from '@/ui/dialogs/pasteAdjustments';
import { GiveEditSeat } from '@/ui/projects/GiveEditSeat';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

const { lateToast } = vi.hoisted(() => ({ lateToast: vi.fn() }));
const { storedHeaders } = vi.hoisted(() => ({ storedHeaders: vi.fn() }));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({ ...await importOriginal<typeof import('@/lib/library/projectDocuments')>(), loadProjectDocumentSnapshotHeaders: storedHeaders }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ showToast: lateToast }) }));

const editor = useEditorStore.getState(), library = useLibraryStore.getState(), tabs = useDocumentTabsStore.getState();
const photo = (id: string, more: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({ id, title: `${id} photo`, width: 2, height: 2, layerCount: 1, addedAt: 1,
  thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `tiles-${id}`, fidelity: 'editable' }, revisionAtAdd: 0, ...more });
const lit = (): Document => {
  const document = makeSingleLayerDocument({}, { name: 'a photo' });
  return { ...document, layers: [{ ...document.layers[0]!, effects: [{ id: 'light', type: 'exposure', params: { exposure: 1 }, enabled: true, opacity: 1, blendMode: 'normal' }] }] } as unknown as Document;
};

beforeEach(() => {
  useLibraryStore.setState({ projects: [{ id: 'p', name: 'Set', createdAt: 1, updatedAt: 1,
    documents: [photo('a'), photo('b'), photo('c', { flag: 'reject' }), photo('d', { source: { kind: 'placeholder' } as unknown as LibraryDocumentRef['source'] })] }] });
});
afterEach(() => {
  cleanup(); closeGiveEdit(); clearProjectDocumentLinks();
  useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); useDocumentTabsStore.setState(tabs, true);
});

it('offers a copied edit to the other photos of the project, rejects left out', async () => {
  const document = lit();
  rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'a' });
  render(<GiveEditSeat />);
  const showToast = vi.fn();
  copyAdjustments(document, undefined, showToast);
  const action = showToast.mock.calls[0]![2] as { label: string; run: () => void };
  expect(action.label).toBe('Give to 2 Project Photos…');
  act(() => action.run());
  expect(await screen.findByRole('checkbox', { name: 'b photo' }, { timeout: 15_000 })).toHaveProperty('checked', true);
  expect(screen.getByRole('checkbox', { name: 'c photo' })).toHaveProperty('checked', false);
  expect(screen.getByRole('checkbox', { name: 'd photo' }).getAttribute('aria-disabled')).toBe('true');
  expect(screen.queryByRole('checkbox', { name: 'a photo' })).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: 'c photo' }));
  expect(screen.getByRole('button', { name: COPY.give(2) })).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Light' }));
  expect(screen.getByRole('button', { name: COPY.give(2) }).getAttribute('title')).toBe(COPY.nothingChosen);
}, 30_000);

it('says which adjustment stays behind, and has no tick for it', async () => {
  const document = lit(), [layer] = document.layers;
  const edited = { ...document, layers: [{ ...layer!, effects: [...layer!.effects, createNewAdjustmentNode('smooth-skin')] }] };
  rememberProjectDocumentLink(edited.id, { projectId: 'p', refId: 'a' });
  render(<GiveEditSeat />);
  act(() => giveEditToProject(edited, vi.fn()));
  expect(await screen.findByText(/^Smooth Skin stays behind/, {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: /Smooth Skin/ })).toBeNull();
}, 30_000);

/** The photo with a price of these words in its corner. */
const priced = (words: string): Document => {
  const document = makeSingleLayerDocument({}, { name: 'a photo', width: 1000, height: 1000 }) as unknown as Document;
  const { group, shape, text } = makeBadge(document, { design: BADGE_DESIGNS.find(({ id }) => id === 'pill')!, place: { corner: 'top-right' }, colors: { fill: '#335533', ink: '#ffffff' }, under: null, words, fontFamily: 'Inter' }, 8192)!;
  return { ...document, layers: [...document.layers, group, shape, text] };
};
const openWithPrice = (documents: LibraryDocumentRef[]) => {
  Object.assign(document, { fonts: { load: async () => [] } });
  useLibraryStore.setState({ projects: [{ id: 'p', name: 'Set', createdAt: 1, updatedAt: 1, documents: [photo('a'), ...documents] }] });
  const given = priced('$29');
  rememberProjectDocumentLink(given.id, { projectId: 'p', refId: 'a' });
  render(<GiveEditSeat />);
  act(() => giveEditToProject(given, vi.fn()));
};

it('names every own price that goes, the ones past the first two lines after one press', async () => {
  const own = ['b', 'c', 'd', 'e', 'f', 'g', 'h'].map((id, at) => ({ id, price: `$${Math.max(31, 28 + at).toString()}` }));
  storedHeaders.mockResolvedValue(new Map(own.map(({ id, price }) => [`tiles-${id}`, { document: priced(price) }])));
  openWithPrice(own.map(({ id }) => photo(id)));
  fireEvent.click(await screen.findByRole('button', { name: COPY.showAll(7) }, { timeout: 15_000 }));
  // Four photos lose the same price: one line, with all four names.
  for (const [photos, price] of [['b photo, c photo, d photo, e photo', '$31'], ['f photo', '$32'], ['g photo', '$33'], ['h photo', '$34']] as const) {
    expect(screen.getByText(`${photos}: ${COPY.putOnWill.goes(price)}.`)).toBeTruthy();
  }
}, 30_000);

it('says which photos it could not look at, and that a linked file with layers may hold an old price', async () => {
  storedHeaders.mockRejectedValue(new Error('no store'));
  const linked = (id: string, layerCount: number) => photo(id, { layerCount, source: { kind: 'folder', grantId: 'f'.repeat(32), path: `${id}.psd` } as LibraryDocumentRef['source'] });
  openWithPrice([photo('b'), linked('c', 3), linked('d', 2), linked('e', 1)]);
  expect(await screen.findByText(`b photo: ${COPY.notLookedAt.unread}.`, {}, { timeout: 15_000 })).toBeTruthy();
  expect(screen.getByText(`c photo, d photo: ${COPY.notLookedAt['linked-price']}.`)).toBeTruthy();
}, 30_000);

it('offers nothing for a photo that is in no project', () => {
  render(<GiveEditSeat />);
  const showToast = vi.fn();
  copyAdjustments(lit(), undefined, showToast);
  expect(showToast.mock.calls[0]).toHaveLength(2);
  expect(useGiveEditStore.getState().request).toBeNull();
  giveEditToProject(lit(), showToast);
  expect(showToast.mock.lastCall![1]).toBe('refused');
});

it('falls back to other open photo tabs when the photo is not in a project', () => {
  const first = lit();
  const second = makeSingleLayerDocument({}, { name: 'b photo' }) as unknown as Document;
  useAdjustmentClipboardStore.setState({ copied: null, request: null });
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [
      { id: 'tab-1', title: 'a photo', session: { document: first } },
      { id: 'tab-2', title: 'b photo', session: { document: second } },
    ] as unknown as ReturnType<typeof useDocumentTabsStore.getState>['tabs'],
  });
  const showToast = vi.fn();
  giveEditToProject(first, showToast);
  expect(showToast).not.toHaveBeenCalled();
  expect(useAdjustmentClipboardStore.getState().request).toMatchObject({ into: 'others' });
  useAdjustmentClipboardStore.setState({ copied: null, request: null });
});
