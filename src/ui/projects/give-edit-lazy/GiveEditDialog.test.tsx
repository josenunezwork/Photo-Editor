// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { Document } from '@/model/Document';
import { useAdjustmentClipboardStore } from '@/state/adjustmentClipboardStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { closeGiveEdit, useGiveEditStore } from '@/state/giveEditStore';
import { useLibraryStore } from '@/state/libraryStore';
import { makeSingleLayerDocument } from '@/test/factories';
import { copyAdjustments, giveEditToProject } from '@/ui/dialogs/pasteAdjustments';
import { GiveEditSeat } from '@/ui/projects/GiveEditSeat';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { GIVE_EDIT_COPY as COPY } from './giveEditCopy';

const { lateToast } = vi.hoisted(() => ({ lateToast: vi.fn() }));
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
