// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { AskSetStarters, AskSetStartingPoints, type AskProjectRestActions } from './AskSetStartingPoints';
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
  });

  it('offers the three shop starters in their own row by the box, sent as the box would, and none when nothing can be sent', () => {
    useLibraryStore.setState({ projects: [project(6)] });
    const onChoose = vi.fn();
    const pick = (starter: AskStarter) => <button key={starter.id} type="button" onClick={() => onChoose(starter)}>{starter.label}</button>;
    const top = render(<AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={pick} band={{ ...baseBand, photoCount: 6 }} />);
    expect(top.container.querySelector('[data-ask-set-starters]')).toBeNull();
    cleanup();
    const row = render(<AskSetStarters sendable renderChip={pick} />).container.querySelector<HTMLElement>('[data-ask-set-starters]')!;
    expect([...row.querySelectorAll('button')].map(button => button.textContent)).toEqual(['White background', 'Even out the lighting', 'Sharper']);
    fireEvent.click(within(row).getByRole('button', { name: 'Sharper' }));
    expect(onChoose).toHaveBeenCalledWith(ASK_SHOP_SET_STARTERS[2]);
    cleanup();
    expect(render(<AskSetStarters sendable={false} renderChip={pick} />).container.querySelector('[data-ask-set-starters]')).toBeNull();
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
      label: '14 new photos without a saved look',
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
});
