// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProject, saveProject } from '@/lib/library/libraryDb';
import { projectAskFixHeadKey, rememberProjectAskFixNote, resetProjectAskFixNotes } from '@/lib/library/projectAskFixNote';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { PROJECT_METHODS_LAUNCH } from '@/ui/projects/projectMethodsRequest';
import type { HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { ASK_CLEAN_UP_TEXT_STARTER, ASK_SET_STARTERS, ASK_SHOP_SET_STARTERS, type AskStarter } from './askCopy';
import { ASK_SET_START_COPY } from './askSetCopy';
import { AskSetStartingPoints, askSetStartPhotos, type AskProjectRestActions } from './AskSetStartingPoints';
import { askHeldPhotoAnswer, askHeldPhotoReason } from './askStartingPointsCopy';

const THUMB = 'data:image/jpeg;base64,/9j/AA==';

const baseBand: CatalogueStageInputs = {
  photoCount: 200,
  importing: null,
  importResult: null,
  exportRun: null,
  waiting: null,
  secondaryWaiting: null,
  cullWaiting: null,
  withLook: 0,
  delivery: null,
  canChooseLook: true,
  canKeepReady: true,
};

const defaultSettings: HandBuiltMethodSettings = {
  name: '',
  request: '',
  margin: 0.25,
  background: '#ffffff',
  shadow: 'keep',
  size: { width: 1600, height: 1600 },
};

const samplePixels = {
  before: { width: 2, height: 2, rgba: new Uint8Array(16) },
  after: { width: 2, height: 2, rgba: new Uint8Array(16) },
};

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

const chip = (starter: { id: string; label: string }) => <button key={starter.id} type="button">{starter.label}</button>;
const holdNote = (p: LibraryProject, kind: ProjectMethodNeedCheckGroupKind, documentRefId = 'p1') => rememberProjectAskFixNote({
  projectId: p.id, documentRefId, kind, head: projectAskFixHeadKey(p.documents.find(doc => doc.id === documentRefId)!),
});

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: 'strip-project' });
});
afterEach(() => { vi.restoreAllMocks(); cleanup(); rememberProjectPhotoSelection('strip-project', []); resetProjectAskFixNotes(); });

describe('AskSetStartingPoints', () => {
  it('uses the remembered selection, or every photo with pixels when nothing is selected', () => {
    const p = project(4);
    expect(askSetStartPhotos(p, []).map(doc => doc.id)).toEqual(['p0', 'p1', 'p2']);
    expect(askSetStartPhotos(p, ['p2', 'p0', 'p3']).map(doc => doc.id)).toEqual(['p0', 'p2']);
    expect(askSetStartPhotos(null, ['p0'])).toEqual([]);
  });

  it('never renders the Make These Consistent tile or the four generic starter cards', () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        onMakeConsistent={vi.fn()}
        renderChip={chip}
        band={{ ...baseBand, photoCount: 5, proposal: 'showing' }}
        lookOnPage={{ summary: 'White · Square · Roomy framing', settings: defaultSettings, photoCount: 5, previewPixels: samplePixels }}
      />,
    );
    expect(view.queryByRole('button', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
    expect(view.container.querySelector('[data-ask-project-methods]')).toBeNull();
    expect(view.container.querySelector('[data-ask-set-tile]')).toBeNull();
    // The three shop starters are the column's one row of next steps; the generic set starters stay behind Ideas.
    const shopIds = new Set(ASK_SHOP_SET_STARTERS.map(starter => starter.id));
    for (const starter of ASK_SET_STARTERS.filter(starter => !shopIds.has(starter.id))) {
      expect(view.queryByRole('button', { name: starter.label })).toBeNull();
    }
    expect(view.container.querySelector('[data-ask-set-strip]')).toBeNull();
  });

  it('ends the empty column with one row of the three shop starters, sent as the box would, and none with a held note or unsendable', () => {
    const p = project(6);
    useLibraryStore.setState({ projects: [p] });
    const onChoose = vi.fn();
    const pick = (starter: AskStarter) => <button key={starter.id} type="button" onClick={() => onChoose(starter)}>{starter.label}</button>;
    const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={pick} band={{ ...baseBand, photoCount: 6 }} />);
    const start = view.container.querySelector('[data-ask-set-start="true"]')!;
    const row = start.lastElementChild as HTMLElement;
    expect(row.getAttribute('data-ask-set-starters')).toBe('true');
    expect(row.className).toBe('flex flex-wrap gap-1.5');
    expect([...row.querySelectorAll('button')].map(button => button.textContent)).toEqual(['White background', 'Even out the lighting', 'Sharper']);
    fireEvent.click(within(row).getByRole('button', { name: 'Sharper' }));
    expect(onChoose).toHaveBeenCalledWith(ASK_SHOP_SET_STARTERS[2]);
    cleanup();
    expect(render(<AskSetStartingPoints label={null} sendable={false} onChoose={vi.fn()} renderChip={pick} />).container
      .querySelector('[data-ask-set-starters]')).toBeNull();
  });

  it('no-look stage renders the look row with 48 px LookPreview, plain summary, primary button, and look-change chips', async () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const actions: AskProjectRestActions = {
      onApplyLook: vi.fn(),
      onReviseLook: vi.fn(),
    };
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        renderChip={chip}
        band={{ ...baseBand, photoCount: 200, proposal: 'showing' }}
        lookOnPage={{
          summary: 'White · Square · Roomy framing',
          settings: defaultSettings,
          photoCount: 200,
          previewPixels: samplePixels,
        }}
        actions={actions}
      />,
    );
    // The wipe loads on demand (it lives with the project screens' methods chunk); its photo placeholder holds the seat.
    const preview = await waitFor(() => {
      const found = view.container.querySelector('[data-catalogue-look-preview]');
      expect(found).not.toBeNull();
      return found;
    });
    expect(preview?.classList.contains('h-12')).toBe(true);
    expect(preview?.classList.contains('w-12')).toBe(true);
    expect(view.container.querySelector('[data-ask-project-look-summary]')?.textContent).toBe('White · Square · Roomy framing');
    // Inside Ask the row says what it is, and that using it only makes drafts.
    expect(view.getByRole('group', { name: 'Suggested look' })).toBeTruthy();
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('Suggested look for 200 photos. Nothing changes until you Keep.');

    fireEvent.click(view.getByRole('button', { name: 'Use This Look on All 200' }));
    expect(actions.onApplyLook).toHaveBeenCalledTimes(1);

    const changeGroup = view.container.querySelector('[data-ask-project-look-changes]') as HTMLElement;
    expect(within(changeGroup).getAllByRole('button').map(btn => btn.textContent)).toEqual([
      'Light Grey',
      'More Room',
      'Soft Shadow',
      'Square 2000',
    ]);
    // One 11 px secondary caption leads the same wrapping row.
    const caption = changeGroup.firstElementChild as HTMLElement;
    expect(caption.tagName).toBe('SPAN');
    expect(caption.textContent).toBe('Change it first:');
    expect(caption.className).toContain('text-[11px]');
    expect(caption.className).toContain('text-secondary');
    fireEvent.click(within(changeGroup).getByRole('button', { name: 'Light Grey' }));
    expect(actions.onReviseLook).toHaveBeenCalledWith('Light grey instead');
  });

  it('running stage shows progress and held count so far and wires Show the N to the band action', () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const onShowHeld = vi.fn();
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        renderChip={chip}
        band={{
          ...baseBand,
          waiting: { label: 'Preparing 37 of 200…', progress: 37 / 200, destination: { kind: 'review', jobId: 'job-run', section: 'progress' } },
        }}
        runCounts={{ held: 3 }}
        actions={{ onShowHeld }}
      />,
    );
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('37 of 200 done, 3 need you so far');
    expect(view.container.querySelector('[data-ask-set-strip]')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Show the 3' }));
    expect(onShowHeld).toHaveBeenCalledWith('job-run');
  });

  it('results-waiting stage shows ready and need-you counts and wires Keep, Show, and Looks…', () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const actions: AskProjectRestActions = {
      onKeepReady: vi.fn(),
      onShowHeld: vi.fn(),
      onChangeLook: vi.fn(),
    };
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        renderChip={chip}
        band={{
          ...baseBand,
          waiting: { label: '192 ready to keep', readyCount: 192, destination: { kind: 'review', jobId: 'job-ready', section: 'ready' } },
          secondaryWaiting: { label: '8 need a check', destination: { kind: 'review', jobId: 'job-ready', section: 'checks' } },
        }}
        actions={actions}
      />,
    );
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('192 ready · 8 need you');
    const buttons = within(view.container.querySelector('[data-ask-project-rest-steps]') as HTMLElement).getAllByRole('button');
    expect(buttons.map(btn => btn.textContent)).toEqual(['Keep 192', 'Show the 8', 'Looks…']);
    fireEvent.click(buttons[0]!);
    expect(actions.onKeepReady).toHaveBeenCalledWith('job-ready', 192);
    fireEvent.click(buttons[1]!);
    expect(actions.onShowHeld).toHaveBeenCalledWith('job-ready');
    fireEvent.click(buttons[2]!);
    expect(actions.onChangeLook).toHaveBeenCalledTimes(1);
  });

  it('kept stage shows Export, Looks…, and Use the look on N new for newly added photos', () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const newWaiting: ProjectWaiting = {
      label: '14 new photos without a saved Look',
      destination: {
        kind: 'new-photos',
        methodId: 'm1',
        photoIds: Array.from({ length: 14 }, (_, i) => `n${i.toString()}`),
        signature: 's',
        arrivals: true,
      },
    };
    const actions: AskProjectRestActions = {
      onExport: vi.fn(),
      onChangeLook: vi.fn(),
      onOpenWaiting: vi.fn(),
    };
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        renderChip={chip}
        band={{ ...baseBand, photoCount: 214, withLook: 200, waiting: newWaiting }}
        actions={actions}
      />,
    );
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('200 photos have this look');
    const buttons = within(view.container.querySelector('[data-ask-project-rest-steps]') as HTMLElement).getAllByRole('button');
    expect(buttons.map(btn => btn.textContent)).toEqual(['Export 200', 'Looks…', 'Use the look on 14 new']);
    fireEvent.click(buttons[0]!);
    expect(actions.onExport).toHaveBeenCalledTimes(1);
    fireEvent.click(buttons[1]!);
    expect(actions.onChangeLook).toHaveBeenCalledTimes(1);
    fireEvent.click(buttons[2]!);
    expect(actions.onOpenWaiting).toHaveBeenCalledWith(newWaiting);
  });

  it('shows the thumbnail strip only when a selection narrows the scope, and hides Keep 192 then', () => {
    useLibraryStore.setState({ projects: [project(12)] });
    const readyBand: CatalogueStageInputs = {
      ...baseBand,
      waiting: { label: '192 ready to keep', readyCount: 192, destination: { kind: 'review', jobId: 'job-ready', section: 'ready' } },
      secondaryWaiting: { label: '8 need a check', destination: { kind: 'review', jobId: 'job-ready', section: 'checks' } },
    };
    const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} band={readyBand} />);
    expect(view.container.querySelector('[data-ask-set-strip]')).toBeNull();
    expect(view.getByRole('button', { name: 'Keep 192' })).toBeTruthy();

    act(() => rememberProjectPhotoSelection('strip-project', ['p0', 'p1', 'p2', 'p3', 'p4']));
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('5 selected photos');
    const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
    expect(within(strip).getAllByRole('img').map(img => img.getAttribute('alt'))).toEqual([
      'Photo 1', 'Photo 2', 'Photo 3', 'Photo 4', 'Photo 5',
    ]);
    expect(view.queryByRole('button', { name: 'Keep 192' })).toBeNull();
  });

  it('caps the selection thumbnail strip at eight photos with a +N overflow count and resolves stored references', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const stored = {
      ...project(12),
      documents: project(12).documents.map(doc => ({
        ...doc,
        thumbnail: 'data:image/png;base64,AAAA',
        ...(doc.source.kind === 'placeholder' ? { source: { kind: 'placeholder' as const, reason: 'remote-handle' as const } } : {}),
      })),
    };
    await saveProject(stored);
    const read = (await loadProject(stored.id))!;
    useLibraryStore.setState({ projects: [read] });
    rememberProjectPhotoSelection('strip-project', ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9']);
    const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
    const strip = view.getByRole('list', { name: ASK_SET_START_COPY.photos });
    await waitFor(() => expect(within(strip).getAllByRole('img').map(img => img.getAttribute('alt'))).toEqual([
      'Photo 1', 'Photo 2', 'Photo 3', 'Photo 4', 'Photo 5', 'Photo 6', 'Photo 7', 'Photo 8',
    ]));
    expect(within(strip).getByLabelText(ASK_SET_START_COPY.morePhotosLabel(2))).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it('preserves the held-photo reason and paid Clean up text offer for a single held photo', () => {
    const p = project(4);
    useLibraryStore.setState({ projects: [p] });
    holdNote(p, 'overlay-text');
    rememberProjectPhotoSelection(p.id, ['p1']);
    const seen: { id: string; paid?: true }[] = [];
    const view = render(
      <AskSetStartingPoints
        label={null}
        sendable
        onChoose={vi.fn()}
        imageRouteAvailable
        renderChip={starter => { seen.push(starter); return chip(starter); }}
      />,
    );
    expect(view.container.querySelector('[data-ask-held-reason]')?.textContent).toContain(
      askHeldPhotoReason(askHeldPhotoAnswer('overlay-text').reason),
    );
    expect(askHeldPhotoReason('background is too busy')).toBe('This photo needs you: background is too busy.');
    expect(view.container.querySelector('[data-ask-clean-up-text]')?.textContent).toBe(ASK_CLEAN_UP_TEXT_STARTER.label);
    expect(seen[0]).toMatchObject({ id: 'clean-up-text', paid: true });
  });

  it('shows the held-group scope line in place of "1 selected photo" for a multi-photo need-you group, and reverts when selection changes or group size is 1', () => {
    const p = project(8);
    useLibraryStore.setState({ projects: [p] });
    rememberProjectAskFixNote({
      projectId: p.id,
      documentRefId: 'p0',
      kind: 'would-enlarge',
      head: projectAskFixHeadKey(p.documents[0]!),
      jobId: 'job-1',
      groupCount: 6,
      groupReasonLabel: 'Too small',
    });
    rememberProjectPhotoSelection(p.id, ['p0']);
    const view = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={chip} />);
    const status = view.container.querySelector('[data-ask-project-rest-status]')!;
    expect(status.textContent).toBe('1 of 6 need you: too small. Fix this one, then Ask offers the rest.');
    expect(status.className).toBe('text-[12px] leading-4 text-primary');

    act(() => rememberProjectPhotoSelection(p.id, ['p0', 'p1']));
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('2 selected photos');

    act(() => {
      holdNote(p, 'would-enlarge', 'p1');
      rememberProjectPhotoSelection(p.id, ['p1']);
    });
    expect(view.container.querySelector('[data-ask-project-rest-status]')?.textContent).toBe('1 selected photo');
  });
});
