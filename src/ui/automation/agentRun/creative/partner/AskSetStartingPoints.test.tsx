// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import { AskSetStartingPoints, askSetStartPhotos, isMostlyPlainBackgroundSet, isPlainBackgroundBorderRgba, suggestedStarterFirst } from './AskSetStartingPoints';
import { projectAskFixHeadKey, rememberProjectAskFixNote, resetProjectAskFixNotes } from '@/lib/library/projectAskFixNote';
import { PROJECT_METHOD_NEED_CHECK_GROUPS } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import { askHeldPhotoAnswer, askHeldPhotoReason } from './askStartingPointsCopy';
import { ASK_CLEAN_UP_TEXT_STARTER, ASK_SET_STARTERS, ASK_SHOP_SET_STARTERS, askRemovalTarget, isOpenEndedStarter } from './askCopy';
import { ASK_SET_START_COPY } from './askSetCopy';

const THUMB = 'data:image/jpeg;base64,/9j/AA==';

function project(count: number, id = 'strip-project'): LibraryProject {
  return {
    id, name: 'Catalogue', createdAt: 1, updatedAt: 1,
    documents: Array.from({ length: count }, (_, index) => ({
      id: `p${index.toString()}`, title: `Photo ${(index + 1).toString()}`, width: 4000, height: 3000, layerCount: 1,
      thumbnail: THUMB, addedAt: 1,
      source: index === count - 1 ? { kind: 'placeholder' as const } : { kind: 'snapshot' as const, tileDocumentId: `t${index.toString()}` },
    })),
  } as LibraryProject;
}

beforeEach(() => {
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: 'strip-project' });
});
afterEach(() => { cleanup(); rememberProjectPhotoSelection('strip-project', []); resetProjectAskFixNotes(); });

it('uses the remembered selection, or every photo with pixels when nothing is selected', () => {
  const p = project(4);
  expect(askSetStartPhotos(p, []).map(doc => doc.id)).toEqual(['p0', 'p1', 'p2']);
  expect(askSetStartPhotos(p, ['p2', 'p0', 'p3']).map(doc => doc.id)).toEqual(['p0', 'p2']);
  expect(askSetStartPhotos(null, ['p0'])).toEqual([]);
});

it('shows the selected photos in a strip and previews each starting point on at most four of them', () => {
  useLibraryStore.setState({ projects: [project(12)] });
  rememberProjectPhotoSelection('strip-project', ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
  const onChoose = vi.fn();
  const onMakeConsistent = vi.fn();
  const view = render(<AskSetStartingPoints label="Ready" sendable onChoose={onChoose} onMakeConsistent={onMakeConsistent}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  expect(within(strip).getAllByRole('img').map(image => image.getAttribute('alt')))
    .toEqual(['Photo 1', 'Photo 2', 'Photo 3', 'Photo 4', 'Photo 5', 'Photo 6', 'Photo 7', 'Photo 8']);
  expect(within(strip).getByLabelText(ASK_SET_START_COPY.morePhotosLabel(2))).toBeTruthy();
  const tiles = [...view.container.querySelectorAll('[data-ask-set-tile]')];
  expect(tiles.map(tile => tile.getAttribute('data-ask-set-tile'))).toEqual(['consistent', 'white', 'warmer', 'brighter']);
  for (const tile of tiles) expect(tile.querySelectorAll('img')).toHaveLength(4);
  fireEvent.click(view.getByRole('button', { name: 'Brighter' }));
  expect(onChoose).toHaveBeenCalledWith(ASK_SET_STARTERS.find(starter => starter.id === 'brighter'));
  fireEvent.click(view.getByRole('button', { name: PROJECT_METHODS_LAUNCH }));
  expect(onMakeConsistent).toHaveBeenCalledTimes(1);
});

it('keeps the project tile but offers no drafting starting points while a request cannot be sent', () => {
  useLibraryStore.setState({ projects: [project(4)] });
  const view = render(<AskSetStartingPoints label={null} sendable={false} onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  expect(view.getAllByRole('button').map(button => button.textContent)).toEqual([PROJECT_METHODS_LAUNCH]);
});

it('uses the project thumbnail placeholder surface before decoding every preview', () => {
  useLibraryStore.setState({ projects: [project(4)] });
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={() => null} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  for (const item of within(strip).getAllByRole('listitem')) {
    expect(item.classList.contains('bg-inset')).toBe(true);
    expect(item.classList.contains('h-11')).toBe(true);
  }
  const previews = view.container.querySelectorAll('[data-ask-set-tile-preview]');
  expect(previews).toHaveLength(4);
  for (const preview of previews) {
    expect(preview.classList.contains('bg-inset')).toBe(true);
    expect(preview.classList.contains('h-10')).toBe(true);
  }
  const whiteImage = view.container.querySelector('[data-ask-set-tile="white"] img')!;
  expect(whiteImage.classList.contains('bg-white')).toBe(false);
  fireEvent.load(whiteImage);
  expect(whiteImage.classList.contains('bg-white')).toBe(true);
});

it('requires three selected photos for Make These Consistent, including photos without thumbnails', () => {
  const p = project(6);
  useLibraryStore.setState({ projects: [{ ...p, documents: p.documents.map((doc, index) => index === 2 ? { ...doc, thumbnail: null } : doc) }] });
  rememberProjectPhotoSelection(p.id, ['p0', 'p1']);
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} onMakeConsistent={vi.fn()}
    renderChip={() => null} />);
  expect(view.queryByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
  expect(view.getByText(ASK_SET_START_COPY.consistentMinimum)).toBeTruthy();
  act(() => rememberProjectPhotoSelection(p.id, ['p0', 'p1', 'p2']));
  expect(view.getByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeTruthy();
  expect(view.queryByText(ASK_SET_START_COPY.consistentMinimum)).toBeNull();
});

it('shows photos whose stored thumbnails a project read names by reference', async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  const stored = { ...project(4), documents: project(4).documents.map(doc => ({ ...doc, thumbnail: 'data:image/png;base64,AAAA',
    ...(doc.source.kind === 'placeholder' ? { source: { kind: 'placeholder' as const, reason: 'remote-handle' as const } } : {}) })) };
  await saveProject(stored);
  const read = (await loadProject(stored.id))!;
  expect(read.documents[0]!.thumbnail).not.toBe('data:image/png;base64,AAAA');
  useLibraryStore.setState({ projects: [read] });
  const view = render(<AskSetStartingPoints label="Ready" sendable onChoose={vi.fn()}
    renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
  const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
  await waitFor(() => expect(within(strip).getAllByRole('img').map(image => image.getAttribute('alt'))).toEqual(['Photo 1', 'Photo 2', 'Photo 3']));
  await waitFor(() => {
    for (const tile of view.container.querySelectorAll('[data-ask-set-tile]')) expect(tile.querySelectorAll('img')).toHaveLength(3);
  });
  vi.unstubAllGlobals();
});

it('shows shop-relevant starters for mostly plain-background product sets and keeps default starters for scene sets', () => {
  const withMethod = (method: 'plain-background' | 'local-segmentation') => {
    const base = project(6);
    return {
      ...base,
      documents: base.documents.map((doc, index) => ({
        ...doc,
        source: { kind: 'snapshot' as const, tileDocumentId: `t${index.toString()}` },
        photoMeasurements: {
          sourceKey: doc.id,
          fileKey: doc.id,
          evidence: {
            version: 1 as const, width: 100, height: 100, sharpness: 100, sharpnessRegion: 'subject' as const,
            exposure: { mean: 0.5, median: 0.5, shadowsClipped: 0, highlightsClipped: 0 },
            noise: 1, colourCast: { red: 0, green: 0, blue: 0, strength: 0 }, hash: '0'.repeat(16),
            subject: { area: 0.4, x: 0.5, y: 0.5, method },
          },
        },
      })),
    };
  };

  const renderStarters = (shown: LibraryProject) => {
    useLibraryStore.setState({ projects: [shown] });
    const onChoose = vi.fn();
    const view = render(<AskSetStartingPoints label="Ready" sendable onChoose={onChoose} onMakeConsistent={vi.fn()}
      renderChip={starter => <button key={starter.id} type="button">{starter.label}</button>} />);
    return { view, onChoose };
  };

  const shop = renderStarters(withMethod('plain-background'));
  expect(shop.view.container.querySelector('[data-ask-set-starters]')?.getAttribute('data-ask-set-kind')).toBe('shop-plain');
  expect(shop.view.getAllByRole('button').map(button => button.textContent))
    .toEqual([PROJECT_METHODS_LAUNCH, ...ASK_SHOP_SET_STARTERS.map(starter => starter.label)]);
  expect(shop.view.queryByRole('button', { name: 'Golden hour' })).toBeNull();
  expect(shop.view.queryByRole('button', { name: 'Cinematic' })).toBeNull();
  expect(shop.view.queryByRole('button', { name: 'Noir' })).toBeNull();
  expect(shop.view.queryByRole('button', { name: 'Straighten' })).toBeNull();
  fireEvent.click(shop.view.getByRole('button', { name: 'Even out the lighting' }));
  expect(shop.onChoose).toHaveBeenCalledWith(ASK_SHOP_SET_STARTERS.find(starter => starter.id === 'set-even-lighting'));
  shop.view.unmount();

  const room = renderStarters(withMethod('local-segmentation'));
  expect(room.view.container.querySelector('[data-ask-set-starters]')?.getAttribute('data-ask-set-kind')).toBe('default');
  expect(room.view.getAllByRole('button').map(button => button.textContent))
    .toEqual([PROJECT_METHODS_LAUNCH, ...ASK_SET_STARTERS.map(starter => starter.label)]);
});

it('detects uniform borders with corner marks while rejecting busy room-scene borders', () => {
  const width = 32, height = 32;
  const plain = new Uint8ClampedArray(width * height * 4);
  const busy = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const inLogo = x >= 24 && y >= 28;
      plain[p] = inLogo ? 20 : 250;
      plain[p + 1] = inLogo ? 60 : 250;
      plain[p + 2] = inLogo ? 160 : 250;
      plain[p + 3] = 255;

      busy[p] = ((x * 23 + y * 41) % 240) + 10;
      busy[p + 1] = ((x * 53 + y * 19) % 240) + 10;
      busy[p + 2] = ((x * 11 + y * 67) % 240) + 10;
      busy[p + 3] = 255;
    }
  }
  expect(isPlainBackgroundBorderRgba(plain, width, height)).toBe(true);
  expect(isPlainBackgroundBorderRgba(busy, width, height)).toBe(false);
  const docs = project(6).documents;
  const mostlyPlain = new Map(docs.map((doc, i) => [`${doc.id}\n${doc.thumbnail ?? ''}`, i < 4]));
  const mostlyBusy = new Map(docs.map((doc, i) => [`${doc.id}\n${doc.thumbnail ?? ''}`, i < 2]));
  expect(isMostlyPlainBackgroundSet(docs, mostlyPlain)).toBe(true);
  expect(isMostlyPlainBackgroundSet(docs, mostlyBusy)).toBe(false);
});

const chip = (starter: { id: string; label: string }) => <button key={starter.id} type="button">{starter.label}</button>;
const holdNote = (p: LibraryProject, kind: ProjectMethodNeedCheckGroupKind, documentRefId = 'p1') => rememberProjectAskFixNote({
  projectId: p.id, documentRefId, kind, head: projectAskFixHeadKey(p.documents.find(doc => doc.id === documentRefId)!),
});
const tileOrder = (container: HTMLElement) => [...container.querySelectorAll('[data-ask-set-tile]')].map(tile => tile.getAttribute('data-ask-set-tile'));

it('names why a held photo came to Ask and offers the starter that answers it first', () => {
  const p = project(4);
  useLibraryStore.setState({ projects: [p] });
  holdNote(p, 'busy-background');
  rememberProjectPhotoSelection(p.id, ['p1']);
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  expect(view.container.querySelector('[data-ask-held-reason]')?.textContent).toBe(askHeldPhotoReason('background is too busy'));
  expect(view.getByText('The look held this photo: background is too busy.')).toBeTruthy();
  const suggested = view.container.querySelector('[data-ask-set-suggested]')!;
  expect(suggested.getAttribute('data-ask-set-tile')).toBe('white');
  expect(tileOrder(view.container)[0]).toBe('white');
  // Selecting other photos ends the note, and the panel reads as it does today.
  act(() => rememberProjectPhotoSelection(p.id, ['p0']));
  expect(view.container.querySelector('[data-ask-held-reason]')).toBeNull();
  expect(view.container.querySelector('[data-ask-set-suggested]')).toBeNull();
});

it('gives a held photo with no matching starter a line instead, and offers no new starter', () => {
  const p = project(4);
  useLibraryStore.setState({ projects: [p] });
  holdNote(p, 'multiple-products');
  rememberProjectPhotoSelection(p.id, ['p1']);
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  const held = view.container.querySelector('[data-ask-held-reason]')!;
  expect(held.textContent).toContain(askHeldPhotoReason('more than one product in the photo'));
  expect(held.textContent).toContain(askHeldPhotoAnswer('multiple-products').line!);
  expect(view.container.querySelector('[data-ask-set-suggested]')).toBeNull();
  expect(view.getAllByRole('button').map(button => button.textContent)).toEqual(ASK_SET_STARTERS.map(starter => starter.label));
});

it('renders as today for two photos, or for one photo with no note', () => {
  const p = project(4);
  useLibraryStore.setState({ projects: [p] });
  holdNote(p, 'busy-background');
  rememberProjectPhotoSelection(p.id, ['p1', 'p2']);
  const two = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  expect(two.container.querySelector('[data-ask-held-reason]')).toBeNull();
  expect(two.container.querySelector('[data-ask-set-suggested]')).toBeNull();
  const twoHtml = two.container.innerHTML;
  two.unmount();
  resetProjectAskFixNotes();
  const plain = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  expect(plain.container.innerHTML).toBe(twoHtml);
  plain.unmount();
  rememberProjectPhotoSelection(p.id, ['p1']);
  const one = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  expect(one.container.querySelector('[data-ask-held-reason]')).toBeNull();
  expect(one.container.querySelector('[data-ask-set-suggested]')).toBeNull();
  expect(tileOrder(one.container)).toEqual(['white', 'warmer', 'brighter']);
});

it('moves an answering starter to the front only when the starters on offer have it', () => {
  expect(suggestedStarterFirst(ASK_SET_STARTERS, 'brighter').starters.map(s => s.id).slice(0, 3)).toEqual(['brighter', 'set-white-background', 'warmer']);
  expect(suggestedStarterFirst(ASK_SET_STARTERS, 'not-a-starter')).toEqual({ starters: ASK_SET_STARTERS, suggested: null });
  expect(suggestedStarterFirst(ASK_SET_STARTERS, undefined).suggested).toBeNull();
});

it('words every need-a-check reason as the strip does and names only starters Ask has', () => {
  const kinds = [...Object.keys(PROJECT_METHOD_NEED_CHECK_GROUPS), 'storage-full'] as ProjectMethodNeedCheckGroupKind[];
  const offered = new Set([...ASK_SET_STARTERS, ...ASK_SHOP_SET_STARTERS, ASK_CLEAN_UP_TEXT_STARTER].map(starter => starter.id));
  for (const kind of kinds) {
    const answer = askHeldPhotoAnswer(kind);
    expect(answer.reason.length, kind).toBeGreaterThan(0);
    if (answer.starterId) expect(offered.has(answer.starterId), kind).toBe(true);
    if (kind !== 'storage-full') {
      const title = PROJECT_METHOD_NEED_CHECK_GROUPS[kind as keyof typeof PROJECT_METHOD_NEED_CHECK_GROUPS].title;
      expect(answer.reason, kind).toBe(title.charAt(0).toLowerCase() + title.slice(1));
    }
  }
  expect(askHeldPhotoAnswer('busy-background').starterId).toBe('set-white-background');
  expect(askHeldPhotoAnswer('outline-uncertain').line).toBeTruthy();
  expect(askHeldPhotoAnswer('no-product-found').line).toBeTruthy();
});

const TEXT_KINDS = ['overlay-text', 'possible-overlay-text', 'margin-text', 'edge-text-or-marks', 'adjacent-text-or-marks'] as const;

it('answers every text or marks hold with Clean up text, which is a paid removal request written into the box', () => {
  for (const kind of TEXT_KINDS) expect(askHeldPhotoAnswer(kind).starterId, kind).toBe(ASK_CLEAN_UP_TEXT_STARTER.id);
  expect(ASK_CLEAN_UP_TEXT_STARTER.paid).toBe(true);
  expect(isOpenEndedStarter(ASK_CLEAN_UP_TEXT_STARTER.text)).toBe(true);
  expect(askRemovalTarget(ASK_CLEAN_UP_TEXT_STARTER.text)).toBe('text or marks');
});

it('offers Clean up text first, with the paid flag, for a held text photo when the image route is open', () => {
  const p = project(4);
  useLibraryStore.setState({ projects: [p] });
  holdNote(p, 'overlay-text');
  rememberProjectPhotoSelection(p.id, ['p1']);
  const seen: { id: string; paid?: true }[] = [];
  const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} imageRouteAvailable
    renderChip={starter => { seen.push(starter); return chip(starter); }} />);
  const offer = view.container.querySelector('[data-ask-clean-up-text]')!;
  expect(offer.textContent).toBe('Clean up text');
  expect(seen[0]).toMatchObject({ id: 'clean-up-text', paid: true });
  expect(view.container.querySelector('[data-ask-set-starters]')!.compareDocumentPosition(offer) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
});

it('does not offer Clean up text when the image route is closed, for a set, or for a non-text hold', () => {
  const p = project(4);
  useLibraryStore.setState({ projects: [p] });
  holdNote(p, 'margin-text');
  rememberProjectPhotoSelection(p.id, ['p1']);
  const closed = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
  expect(closed.container.querySelector('[data-ask-clean-up-text]')).toBeNull();
  expect(closed.container.querySelector('[data-ask-held-reason]')).not.toBeNull();
  closed.unmount();
  rememberProjectPhotoSelection(p.id, ['p1', 'p2']);
  const set = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} imageRouteAvailable renderChip={chip} />);
  expect(set.container.querySelector('[data-ask-clean-up-text]')).toBeNull();
  set.unmount();
  resetProjectAskFixNotes();
  holdNote(p, 'low-contrast');
  rememberProjectPhotoSelection(p.id, ['p1']);
  const other = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} imageRouteAvailable renderChip={chip} />);
  expect(other.container.querySelector('[data-ask-clean-up-text]')).toBeNull();
});
