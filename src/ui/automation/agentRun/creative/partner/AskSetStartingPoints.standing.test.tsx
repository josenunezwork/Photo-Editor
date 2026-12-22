// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { publishAskProjectStandingLook, publishAskProjectStandingPage, resetAskProjectStanding } from '@/ui/projects/askProjectStanding';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { AskSetStartingPoints } from './AskSetStartingPoints';

// Project Ask is given no band by its panel: where the project stands comes from the project's own page.
const band: CatalogueStageInputs = { photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true, canKeepReady: true };
const ready: CatalogueStageInputs = { ...band, waiting: { label: '6 ready to keep', readyCount: 6, destination: { kind: 'review', jobId: 'run', section: 'ready' } } };
const project = { id: 'standing', name: 'Sample', createdAt: 1, updatedAt: 1, documents: Array.from({ length: 6 }, (_, index) => ({
  id: `p${index.toString()}`, title: `Photo ${index.toString()}`, width: 40, height: 30, layerCount: 1, addedAt: 1,
  source: { kind: 'snapshot' as const, tileDocumentId: `t${index.toString()}` } })) } as unknown as LibraryProject;
const rest = (pinned = false) => <AskSetStartingPoints label={null} sendable onChoose={vi.fn()} renderChip={() => null} pinned={pinned} />;
const status = (root: HTMLElement) => root.querySelector('[data-ask-project-rest-status]')?.textContent ?? null;
const steps = (root: HTMLElement) => [...root.querySelectorAll('[data-ask-project-rest-steps] button')].map(button => button.textContent);

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useEditorStore.setState({ document: null, hubOpen: false });
  useAgentWorkspaceStore.setState({ hubAskProjectId: null, projectScopeId: 'standing' });
  useLibraryStore.setState({ projects: [project] });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); resetAskProjectStanding(); });

describe('Project Ask: where the project stands, read from its page', () => {

  it('pinned above a thread it keeps only the standing line and the next steps', () => {
    publishAskProjectStandingPage('standing', { key: 'ready', band: ready, actions: {} });
    const view = render(rest(true));
    const row = view.container.querySelector('[data-ask-set-start="pinned"]') as HTMLElement;
    expect(status(row)).toBe('6 ready');
    expect(steps(row)).toEqual(['Keep 6', 'Looks…']);
    expect(view.container.querySelector('[data-ask-project-look-row], [data-ask-project-look-changes]')).toBeNull();
    // With a look on the page the pinned row offers the strip's primary as its one step.
    const apply = vi.fn();
    act(() => {
      publishAskProjectStandingPage('standing', { key: 'no-look', band: { ...band, proposal: 'showing' }, actions: {} });
      publishAskProjectStandingLook('standing', { summary: 'White · Square', photoCount: 6, ready: true, apply,
        settings: { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep' } });
    });
    expect(steps(view.container)).toEqual(['Use This Look on All 6']);
    fireEvent.click(view.getByRole('button', { name: 'Use This Look on All 6' }));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('[data-ask-project-look-row]')).toBeNull();
  });

  it('with no page showing the project it still counts the photos, as before', () => {
    const view = render(rest());
    expect(status(view.container)).toBe('6 photos · no look yet');
  });
});
