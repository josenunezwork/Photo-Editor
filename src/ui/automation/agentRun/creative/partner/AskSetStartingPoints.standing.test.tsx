// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { publishAskProjectStandingLook, publishAskProjectStandingPage, resetAskProjectStanding } from '@/ui/projects/askProjectStanding';
import type { CatalogueStageInputs } from '@/ui/projects/catalogue-flow/catalogueStage';
import { hostAskSetGrid } from '@/ui/projects/askSetGridBridge';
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
  it('says the band\'s own stage and runs the band\'s own next step, and follows the band as it moves on', () => {
    const onKeepReady = vi.fn();
    const onExport = vi.fn();
    publishAskProjectStandingPage('standing', { key: 'ready', band: ready, actions: { onKeepReady, onExport } });
    const view = render(rest());
    expect(status(view.container)).toBe('6 ready');
    expect(steps(view.container)).toEqual(['Keep 6', 'Looks…']);
    fireEvent.click(view.getByRole('button', { name: 'Keep 6' }));
    expect(onKeepReady).toHaveBeenCalledWith('run', 6);
    // Kept: the page's band moves on, and so does Ask, without being reopened.
    act(() => publishAskProjectStandingPage('standing', { key: 'kept', band: { ...band, withLook: 6 }, actions: { onKeepReady, onExport } }));
    expect(status(view.container)).toBe('6 photos have this look');
    fireEvent.click(view.getByRole('button', { name: 'Export 6' }));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('shows the look on the page as its row with the strip\'s own primary, in place of a Looks… chip that had nothing to open', () => {
    const apply = vi.fn();
    publishAskProjectStandingPage('standing', { key: 'no-look', band: { ...band, proposal: 'showing' }, actions: {} });
    publishAskProjectStandingLook('standing', { summary: 'White · Square · Roomy framing', photoCount: 6, ready: true, apply,
      settings: { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep' } });
    const view = render(rest());
    expect(view.container.querySelector('[data-ask-project-look-summary]')?.textContent).toBe('White · Square · Roomy framing');
    expect(view.queryByRole('button', { name: 'Looks…' })).toBeNull();
    expect(within(view.container.querySelector('[data-ask-project-look-changes]') as HTMLElement).getAllByRole('button').length).toBeGreaterThanOrEqual(3);
    fireEvent.click(view.getByRole('button', { name: 'Use This Look on All 6' }));
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('says the strip\'s own words for the look: All only when the strip\'s two counts are equal', () => {
    const look = { summary: 'White · Square', ready: true, apply: vi.fn(), settings: { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep' as const } };
    publishAskProjectStandingPage('standing', { key: 'no-look', band: { ...band, proposal: 'showing' }, actions: {} });
    // Four of the six photos can take a look and none is left alone: the strip says All 4, and so does Ask.
    publishAskProjectStandingLook('standing', { ...look, photoCount: 4, photoTotal: 4 });
    const view = render(rest(true));
    expect(steps(view.container)).toEqual(['Use This Look on All 4']);
    // Two left alone: the total stays, the count drops, and All goes.
    act(() => publishAskProjectStandingLook('standing', { ...look, photoCount: 2, photoTotal: 4 }));
    expect(steps(view.container)).toEqual(['Use This Look on 2']);
    // The same count against a new total is a new look to Ask, not an equal one.
    act(() => publishAskProjectStandingLook('standing', { ...look, photoCount: 2, photoTotal: 2 }));
    expect(steps(view.container)).toEqual(['Use This Look on All 2']);
  });

  it('pinned above a thread it keeps only the standing line and the next steps', () => {
    publishAskProjectStandingPage('standing', { key: 'ready', band: ready, actions: {} });
    const view = render(rest(true));
    const row = view.container.querySelector('[data-ask-set-start="pinned"]') as HTMLElement;
    expect(status(row)).toBe('6 ready');
    expect(steps(row)).toEqual(['Keep 6', 'Looks…']);
    expect(view.container.querySelector('[data-ask-project-look-row], [data-ask-project-look-changes], [data-ask-set-strip]')).toBeNull();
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

  it('beside the project page it echoes none of the band: no sentence, no steps, no look row, no changes', () => {
    publishAskProjectStandingPage('standing', { key: 'no-look', band: { ...band, proposal: 'showing' }, actions: {} });
    publishAskProjectStandingLook('standing', { summary: 'White · Square', photoCount: 6, ready: true, apply: vi.fn(),
      settings: { name: '', request: '', margin: 0.25, background: '#ffffff', shadow: 'keep' } });
    const release = hostAskSetGrid('standing');
    try {
      const view = render(rest());
      expect(view.container.querySelector('[data-ask-set-start="true"]')).not.toBeNull();
      expect(view.container.querySelector('[data-ask-project-rest-status], [data-ask-project-rest-steps], [data-ask-project-look-row], [data-ask-project-look-changes]')).toBeNull();
      cleanup();
      expect(render(rest(true)).container.innerHTML).toBe('');
      cleanup();
      act(() => publishAskProjectStandingPage('standing', { key: 'ready', band: ready, actions: {} }));
      const page = render(rest());
      expect(status(page.container)).toBeNull();
      expect(page.queryByRole('button', { name: 'Keep 6' })).toBeNull();
    } finally {
      act(release);
    }
  });

  it('with no page showing the project it still counts the photos, as before', () => {
    const view = render(rest());
    expect(status(view.container)).toBe('6 photos · no look yet');
  });
});
