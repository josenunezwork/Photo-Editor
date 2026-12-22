// @vitest-environment jsdom
import { createRef } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { useEditorStore } from '@/state/editorStore';
import { AskEditorTools } from './AskEditorTools';
import { ASK_COPY } from './askCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadAskOpenSurfaces(), preloadEngineDoorBody()]));

const store = () => useEditorStore.getState();
afterEach(() => { cleanup(); store().setDocument(null); vi.restoreAllMocks(); });
const command = (overrides: Partial<PaletteCommand> = {}): PaletteCommand => ({
  id: 'rotate', title: 'Rotate Layer 90° CCW', group: 'Layer', enabled: true, run: vi.fn(), ...overrides,
});

describe('Ask tool handoff', () => {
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
});
