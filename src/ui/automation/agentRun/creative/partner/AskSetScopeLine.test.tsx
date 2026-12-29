// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { projectPhotoSelection, rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { createBlankDocument } from '@/model/Document';
import { rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { publishShownGridPhotos } from '@/ui/projects/askSetGridBridge';
import { resetAskProjectStanding } from '@/ui/projects/askProjectStanding';
import { AskSetScopeLine, type AskSetScopeLineProps } from './AskSetScopeLine';
import type { AskSetRememberedScope } from './askSetTargets';
import { renderStrict } from './testing/renderStrict';

const titles = ['Birch Bench 1', 'Birch Bench 2', 'Cedar Shelf 1', 'Cedar Shelf 2', 'Lamp'];
const project = {
  id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1,
  documents: titles.map((title, i) => ({ id: `p${i + 1}`, title, width: 40, height: 30, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${i + 1}` } })),
} as LibraryProject;
const read = (words: string) => readAskSetRequest(words, { hasOpenDocument: false, availableSetCount: 5 });

beforeEach(() => {
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: null });
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, []);
});
afterEach(() => { cleanup(); resetAskProjectStanding(); rememberProjectPhotoSelection(project.id, []); });

function line(overrides: Partial<AskSetScopeLineProps> = {}) {
  let remembered: AskSetRememberedScope | null = null;
  const props: AskSetScopeLineProps = { request: null, changesDrafts: false, sample: null, preparing: false,
    rememberedScope: () => remembered, forgetScope: () => { remembered = null; }, onTryOne: vi.fn(), onFinishSample: vi.fn(), ...overrides };
  return { props, view: renderStrict(<AskSetScopeLine {...props} />), remember: (scope: AskSetRememberedScope) => { remembered = scope; } };
}
const trigger = () => document.querySelector<HTMLButtonElement>('[data-ask-set-scope] button')!;
const names = () => within(document.querySelector<HTMLElement>('[data-ask-set-scope-photos]')!).getAllByRole('listitem').map(item => item.getAttribute('title'));

it('names the photos image engine words would run on, and the drafts they would replace', () => {
  line({ request: read('remove the logo'), replacesDrafts: 5 });
  expect(trigger().textContent).toBe('All 5 photos · replaces 5 drafts');
});

it('says how many photos a filter leaves on the grid, and offers exactly those', () => {
  publishShownGridPhotos(project.id, ['p4', 'p2']);
  try {
    line();
    expect(trigger().textContent).toBe('All 5 photos · 2 shown');
    fireEvent.click(trigger());
    // Numbered as the grid shows them; the hidden ones follow.
    expect(names()).toEqual(['Cedar Shelf 2', 'Birch Bench 2', 'Birch Bench 1', 'Cedar Shelf 1', 'Lamp']);
    fireEvent.click(screen.getByRole('radio', { name: 'The 2 photos shown' }));
    expect(projectPhotoSelection(project.id)).toEqual(['p4', 'p2']);
    expect(trigger().textContent).toBe('These 2 photos');
  } finally { act(() => publishShownGridPhotos(project.id, null)); }
});

it('takes the photos Ask’s own review lists, until another choice puts the review away', () => {
  const list = (ids: readonly string[]) => useProjectTriageStore.setState({ view: { projectId: project.id, createdAt: project.createdAt, token: {}, phase: 'ready', done: 5, total: 5,
    offer: null, undo: null, message: null, busy: false, result: { request: { kind: 'dark' }, flag: 'reject', measured: 5, unavailable: 0, missed: [], summary: '', photos: ids.map(id => ({ id, score: 1, reason: '' })) } } });
  publishShownGridPhotos(project.id, ['p2', 'p5']);
  try {
    list(['p5', 'p2']);
    line({ request: read('brighten these') });
    expect(trigger().textContent).toBe('These 2 photos');
    fireEvent.click(trigger());
    expect(names()).toEqual(['Birch Bench 2', 'Lamp']);
    fireEvent.click(screen.getByRole('radio', { name: 'All 5 photos' }));
    expect(useProjectTriageStore.getState().view).toBeNull();
    expect(trigger().textContent).toContain('All 5 photos');
  } finally { act(() => { publishShownGridPhotos(project.id, null); useProjectTriageStore.setState({ view: null }); }); }
});

it('names the other photos for "now the others too", all photos for "make all of them brighter", and other open tabs for tabsReuse="others"', () => {
  const openDoc = createBlankDocument(40, 30, 'Birch Bench 1');
  rememberProjectDocumentLink(openDoc.id, { projectId: project.id, refId: 'p1', projectCreatedAt: project.createdAt });
  useEditorStore.setState({ document: openDoc, hubOpen: false });
  line({ request: readAskSetRequest('now the others too', { hasOpenDocument: true, availableSetCount: 5 }) });
  expect(trigger().textContent).toBe('The other 4 photos');
  cleanup();
  line({ request: readAskSetRequest('make all of them brighter', { hasOpenDocument: true, availableSetCount: 5 }) });
  expect(trigger().textContent).toBe('All 5 photos');
  cleanup();
  useDocumentTabsStore.setState({
    activeTabId: 't1',
    tabs: ['t1', 't2', 't3'].map(id => ({ id, kind: 'document' as const, title: id, dirty: false, memoryBytes: 0, session: null })),
  });
  line({ tabsReuse: 'others' });
  expect(document.querySelector('[data-ask-set-scope="tabs"]')?.textContent).toBe('The other 2 open photos');
});
