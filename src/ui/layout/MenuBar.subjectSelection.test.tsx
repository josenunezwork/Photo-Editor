// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

const fixture = vi.hoisted(() => ({ commands: [] as readonly EditorCommandSource[], select: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ openLocalSegmentationSelection: fixture.select }) }));
vi.mock('@/ui/automation/shared/EditorCommandRegistry', () => ({
  useEditorCommandRegistry: () => ({ clearCommands: vi.fn(), registerCommands: (commands: readonly EditorCommandSource[]) => { fixture.commands = commands; return { release: vi.fn() }; } }),
}));
vi.mock('@/ui/layout/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('@/ui/hosted/HostedAccessGate', () => ({ HostedAccountButton: () => null }));
import { MenuBar } from './MenuBar';
import { TooltipProvider } from '@/ui/primitives';

afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); fixture.select.mockReset(); });

it.each(['subject', 'background'] as const)('runs the existing %s command without UI and awaits selection completion', async target => {
  useEditorStore.setState({ document: createBlankDocument(24, 16, 'white'), hubOpen: false, experienceMode: 'pro' });
  render(<TooltipProvider><MenuBar /></TooltipProvider>);
  const prepared = prepareEditorCommandExecution(fixture.commands, { id: `editor.select.${target}` });
  expect(prepared.errors).toEqual([]);
  expect(prepared.descriptor).toMatchObject({ requiresInput: false, sideEffect: 'reversible-edit' });
  let finish!: () => void;
  fixture.select.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  let completed = false;
  const pending = executePreparedEditorCommand(prepared).then(result => { completed = true; return result; });
  if (target === 'subject') expect(fixture.select).toHaveBeenCalledWith(target, undefined, false);
  else expect(fixture.select).toHaveBeenCalledWith(target);
  await Promise.resolve(); expect(completed).toBe(false);
  await act(async () => { finish(); });
  expect((await pending).awaited).toBe(true);
});
