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
import { publishAskProjectStandingNeedYou, resetAskProjectStanding } from '@/ui/projects/askProjectStanding';
import { publishAskSetGrid, type AskSetGridPublication } from './askSetGridResults';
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

it('names every photo in the project, then exactly the selected ones as the grid selection moves', () => {
  line();
  expect(trigger().textContent).toBe('All 5 photos');
  act(() => { rememberProjectPhotoSelection(project.id, ['p1', 'p3', 'p5']); });
  expect(trigger().textContent).toBe('These 3 photos');
  act(() => { rememberProjectPhotoSelection(project.id, ['p5']); });
  expect(trigger().textContent).toBe('This photo');
});

it('shows the photos behind the count', () => {
  rememberProjectPhotoSelection(project.id, ['p5', 'p1']);
  line();
  fireEvent.click(trigger());
  expect(names()).toEqual(['Birch Bench 1', 'Lamp']);
});

it('numbers photos that read alike as their drafts will be numbered, and a photo on its own not at all', () => {
  const alike = { ...project, documents: project.documents.map(ref => ({ ...ref, title: 'Birch Bench' })) } as LibraryProject;
  useLibraryStore.setState({ projects: [alike] });
  rememberProjectPhotoSelection(project.id, ['p5', 'p2']);
  line();
  fireEvent.click(trigger());
  const shown = () => within(document.querySelector<HTMLElement>('[data-ask-set-scope-photos]')!).getAllByRole('listitem').map(item => item.textContent);
  expect(shown()).toEqual(['#1Birch Bench', '#2Birch Bench']);
  act(() => { rememberProjectPhotoSelection(project.id, ['p5']); });
  expect(shown()).toEqual(['Birch Bench']);
});

it('tells the truth when the typed words name more than the selection, and offers no choice that could not hold', () => {
  rememberProjectPhotoSelection(project.id, ['p1', 'p3']);
  line({ request: read('make every photo in this project warmer') });
  expect(trigger().textContent).toBe('All 5 photos');
  fireEvent.click(trigger());
  expect(screen.queryByRole('radiogroup')).toBeNull();
  expect(screen.getByText('Your words name these photos. Change the words to choose others.')).toBeTruthy();
});

it('says when the words leave out photos without the subject they name', () => {
  line({ request: read('put every product on white') });
  expect(trigger().textContent).toContain('products only');
});

it('changes the photos to those that need the person, a product group, all, and back to the person\'s own selection', async () => {
  rememberProjectPhotoSelection(project.id, ['p1', 'p5']);
  publishAskProjectStandingNeedYou(project.id, ['p2', 'p4']);
  line();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole('radio', { name: 'The 2 photos that need you' }));
  expect(projectPhotoSelection(project.id)).toEqual(['p2', 'p4']);
  expect(names()).toEqual(['Birch Bench 2', 'Cedar Shelf 2']);
  fireEvent.click(await screen.findByRole('radio', { name: 'Cedar Shelf (2)' }, { timeout: 20_000 }));
  expect(projectPhotoSelection(project.id)).toEqual(['p3', 'p4']);
  fireEvent.click(screen.getByRole('radio', { name: 'All 5 photos' }));
  expect(projectPhotoSelection(project.id)).toEqual([]);
  fireEvent.click(screen.getByRole('radio', { name: 'The 2 selected photos' }));
  expect(projectPhotoSelection(project.id)).toEqual(['p1', 'p5']);
}, 30_000);

it('names the remembered scope a plain request would run on, and forgets it once the person chooses', () => {
  rememberProjectPhotoSelection(project.id, ['p1', 'p5']);
  const { remember, view, props } = line();
  remember({ projectId: project.id, scope: 'project', hubFocusRequest: null });
  view.rerender(<AskSetScopeLine {...props} />);
  expect(trigger().textContent).toBe('All 5 photos');
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole('radio', { name: 'The 2 selected photos' }));
  expect(props.rememberedScope()).toBeNull();
  expect(trigger().textContent).toBe('These 2 photos');
});

it('offers one photo first only for a request that treats each photo alone on this device', () => {
  const tryOne = () => screen.queryByRole('button', { name: 'Try One First' });
  const { view, props } = line({ request: read('make it warmer') });
  fireEvent.click(tryOne()!);
  expect(props.onTryOne).toHaveBeenCalledTimes(1);
  for (const words of ['match the brightness', 'put every product on white', 'replace the sky with a sunset']) {
    const request = read(words);
    expect(request, words).not.toBeNull();
    view.rerender(<AskSetScopeLine {...props} request={request} />);
    expect(tryOne(), words).toBeNull();
  }
  view.rerender(<AskSetScopeLine {...props} request={null} />);
  expect(tryOne()).toBeNull();
  act(() => { rememberProjectPhotoSelection(project.id, ['p1']); });
  view.rerender(<AskSetScopeLine {...props} request={read('make it warmer')} />);
  expect(tryOne()).toBeNull();
});

it('counts the drafts its words can still change, not the photos already kept', () => {
  const tile = (n: number, status: string) => ({ id: `t${n}`, ordinal: n, name: `Photo ${n}`, projectRefId: `p${n}`, status, afterUrl: null,
    checked: false, skipped: false, isReferenceSource: false, busyAction: null, matteConfidence: 'none' });
  const publish = (statuses: readonly string[]) => publishAskSetGrid({ projectId: project.id, label: 'warmer', preparing: false, preparedCount: 3,
    keepingAll: false, keepProgress: null, onToggle: vi.fn(), onKeepAll: vi.fn(), onDiscard: vi.fn(), onStop: vi.fn(),
    tiles: statuses.map((status, i) => tile(i + 1, status)) } as unknown as AskSetGridPublication);
  try {
    publish(['ready', 'ready', 'ready']);
    line({ changesDrafts: true });
    const said = () => document.querySelector('[data-ask-set-scope="drafts"]')?.textContent ?? null;
    expect(said()).toBe('These 3 drafts');
    act(() => publish(['kept', 'ready', 'kept']));
    expect(said()).toBe('This draft');
    act(() => publish(['kept', 'kept', 'kept']));
    expect(said()).toBeNull();
  } finally { publishAskSetGrid(null); }
});

it('names the photo that Try One First drafts, in the order the request takes them', () => {
  const hint = () => screen.getByRole('button', { name: 'Try One First' }).title;
  line({ request: read('make it warmer') });
  expect(hint()).toBe('Drafts Birch Bench 1 only. Then you can do the other 4.');
  act(() => { rememberProjectPhotoSelection(project.id, ['p5', 'p3']); });
  expect(hint()).toBe('Drafts Cedar Shelf 1 only. Then you can do the other 1.');
});

it('hands keyboard focus to the box as the pressed button leaves', () => {
  const { view, props } = line({ request: read('make it warmer') });
  const box = document.createElement('textarea');
  box.dataset.askComposer = 'true';
  view.container.setAttribute('data-ask-experience', 'true');
  view.container.append(box);
  const tryOne = screen.getByRole('button', { name: 'Try One First' });
  tryOne.focus();
  fireEvent.click(tryOne);
  expect(document.activeElement).toBe(box);
  view.rerender(<AskSetScopeLine {...props} sample={{ name: 'Lamp', total: 5, ready: true, keepFirst: false }} />);
  const rest = screen.getByRole('button', { name: 'Do the Other 4' });
  rest.focus();
  fireEvent.click(rest);
  expect(document.activeElement).toBe(box);
});

it('goes from one good sample to the rest in one press, and waits while the sample is not ready or would lose a hand pick', () => {
  const sample = { name: 'Lamp', total: 5, ready: false, keepFirst: false };
  const { view, props } = line({ sample, preparing: true });
  const rest = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Do the Other 4' });
  expect(screen.getByRole('status').textContent).toBe('Trying 1 of 5…');
  expect(rest().disabled).toBe(true);
  view.rerender(<AskSetScopeLine {...props} preparing={false} sample={{ ...sample, ready: true, keepFirst: true }} />);
  expect(rest().disabled).toBe(true);
  expect(screen.getByText(/Keep this photo first/u)).toBeTruthy();
  view.rerender(<AskSetScopeLine {...props} preparing={false} sample={{ ...sample, ready: true }} />);
  expect(screen.getByRole('status').textContent).toBe('Tried on 1 of 5: Lamp');
  fireEvent.click(rest());
  expect(props.onFinishSample).toHaveBeenCalledTimes(1);
});
