// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { forgetPressedCommands, lastCommand } from '@/lib/command/commandFollowUp';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { publishProjectExportTwin, resetProjectExportTwin } from '@/lib/command/projectCommandTwins';
import { useEditorStore } from '@/state/editorStore';
import { runSelectRectangle } from '@/ui/layout/menuBar/selectRectangleCommand';
import { AskEditorTools } from './AskEditorTools';
import { ASK_COPY } from './askCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const store = () => useEditorStore.getState();
afterEach(() => { cleanup(); forgetPressedCommands(); store().setDocument(null); vi.restoreAllMocks(); });
const command = (overrides: Partial<PaletteCommand> = {}): PaletteCommand => ({
  id: 'rotate', title: 'Rotate Layer 90° CCW', group: 'Layer', enabled: true, run: vi.fn(), ...overrides,
});

describe('Ask tool handoff', () => {
  it('opens a project’s Export with the photos asked for, and no window at all with others', () => {
    const run = vi.fn(), openExport = vi.fn(), id = 'editor.file.export-as';
    let changedCount = 0;
    store().setHubOpen(true);
    publishProjectExportTwin({ projectId: 'p', get changedCount() { return changedCount; }, selectedCount: 2, totalCount: 3, openExport });
    const tool = command({ id, title: 'Export Photos', group: 'File', run });
    const ask = (words: string) => {
      cleanup();
      render(<AskEditorTools commands={[tool]} commandWords={new Map([[id, words]])} getCommands={() => [tool]} composerRef={createRef<HTMLTextAreaElement>()} alternative={false} />);
      fireEvent.click(screen.getByRole('button', { name: /^Export Photos/u }));
    };
    ask('download the photos');
    ask('export only the photos I changed');
    ask('download the selected photos');
    expect(openExport.mock.calls).toEqual([['all']]);
    changedCount = 1;
    ask('export only the photos I changed');
    expect(openExport.mock.calls).toEqual([['all'], ['changed']]);
    // The command found in the menu exports the photo behind the project.
    expect(run).not.toHaveBeenCalled();
    resetProjectExportTwin(); store().setHubOpen(false);
  });

  it('offers Undo only for the exact newest mutation, and never revives it after Redo', () => {
    store().newDocument(40, 30, 'white'); store().clearHistory();
    const tool = command({ run: () => store().rotateLayerByDegrees(undefined, -90) });
    const composerRef = createRef<HTMLTextAreaElement>();
    render(<><textarea ref={composerRef} /><AskEditorTools commands={[tool]} getCommands={() => [tool]} composerRef={composerRef} alternative={false} /></>);
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(store().history.undoStack).toHaveLength(1);
    expect(screen.getByText(ASK_COPY.editorToolApplied(tool.title))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
    expect(store().history.undoStack).toHaveLength(0);
    act(() => store().redo());
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: tool.title }));
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
    act(() => store().addEffectToActiveLayer('exposure'));
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('opens the window of Replace Background when the app cannot tell what stands before it', async () => {
    store().newDocument(40, 30, 'white');
    const id = 'editor.select.replace-background', run = vi.fn((values?: EditorCommandParameters) => (values ? Promise.reject(new Error('The app cannot tell what the subject is.')) : undefined));
    const tool = command({ id, title: 'Replace Background', group: 'Select', automation: { id, requiresInput: true, requiresConfirmation: false, sideEffect: 'reversible-edit', sideEffectSource: 'declared' }, run: run as PaletteCommand['run'] });
    render(<AskEditorTools commands={[tool]} commandWords={new Map([[id, 'change the backdrop to white']])} getCommands={() => [tool]} composerRef={createRef<HTMLTextAreaElement>()} alternative={false} areFree />);
    expect(screen.getByText(ASK_COPY.freeTools(1))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Replace Background/u }));
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls.map(([values]) => values !== undefined)).toEqual([true, false]);
    expect(screen.queryByText(ASK_COPY.failedAction)).toBeNull();
  });

  it('says that the selection beside an edit needs an Undo of its own, and offers it next', () => {
    store().newDocument(40, 30, 'white'); store().clearHistory();
    const automation = (id: string) => ({ id, requiresInput: true, requiresConfirmation: false, sideEffect: 'reversible-edit', sideEffectSource: 'declared' }) as const;
    const select = command({ id: 'editor.select.rectangle', automation: automation('editor.select.rectangle'), title: 'Select Rectangle', group: 'Select', run: ((values: EditorCommandParameters) => runSelectRectangle(values)) as PaletteCommand['run'] });
    const blur = command({ id: 'editor.filter.gaussian-blur', automation: automation('editor.filter.gaussian-blur'), title: 'Gaussian Blur', group: 'Filter', run: () => store().addEffectToActiveLayer('exposure') });
    const composerRef = createRef<HTMLTextAreaElement>(), wish = 'blur the top third by 4 px';
    render(<><textarea ref={composerRef} /><AskEditorTools commands={[blur]} commandWords={new Map([[blur.id, wish]])} getCommands={() => [select, blur]} composerRef={composerRef} alternative={false} /></>);
    fireEvent.click(screen.getByRole('button', { name: /^Select the top third/u }));
    expect(lastCommand()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Gaussian Blur/u }));
    expect(store().history.undoStack).toHaveLength(2);
    expect(screen.getByText(ASK_COPY.selectionNeedsOneMoreUndo, { exact: false })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
    expect(store().document?.selection?.bounds).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep }));
    expect(store().history.undoStack).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.undoKeep })).toBeNull();
  });

  it('hides the redundant already-satisfied note right under a button that was just applied', () => {
    store().newDocument(40, 30, 'white'); store().clearHistory();
    const layerId = store().document!.activeLayerId!;
    const title = 'Make “Route 2410” black';
    const base = command({ id: 'editor.layer.change-text', title: 'Change Text', run: () => store().rotateLayerByDegrees(undefined, -90) });
    const enabled = { ...base, id: `editor.layer.change-text@layer:${layerId}`, title };
    const satisfied = { ...enabled, enabled: false, alreadySatisfied: true, disabledReason: 'It is black already.' };
    const composerRef = createRef<HTMLTextAreaElement>();
    const words = new Map([[enabled.id, 'make the text black']]);
    const view = render(<><textarea ref={composerRef} /><AskEditorTools commands={[enabled]} commandWords={words} getCommands={() => [base]} composerRef={composerRef} alternative={false} /></>);
    fireEvent.click(screen.getByRole('button', { name: title }));
    view.rerender(<><textarea ref={composerRef} /><AskEditorTools commands={[satisfied]} commandWords={words} getCommands={() => [base]} composerRef={composerRef} alternative={false} /></>);
    expect(screen.getByText(ASK_COPY.editorToolApplied(title))).toBeTruthy();
    expect(screen.queryByText('It is black already.')).toBeNull();
  });
});
