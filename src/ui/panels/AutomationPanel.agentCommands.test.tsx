// @vitest-environment jsdom
/**
 * Visible Agent Commands are the no-script fallback for external automation.
 * Exercise the read-only verbs through the panel so their result/error state,
 * live registry reads, and editor-store observations cannot drift apart.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { automationCreativeBriefExample } from '@/lib/automation/recipe/briefs';
import type { EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import {
  EditorCommandRegistryProvider,
  useEditorCommandRegistry,
} from '@/ui/automation/shared/EditorCommandRegistry';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { customRecipeStorageFailure, editorCommandFeedback } from './automationPanelCopy';

const canvasMock = vi.hoisted(() => ({ current: null as CanvasActions | null }));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => ({
  ...(await original<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => canvasMock.current,
}));
vi.mock('@/lib/automation/recipe/executionGate', async (original) => {
  const module = await original<typeof import('@/lib/automation/recipe/executionGate')>();
  return {
    ...module,
    automationExecutionGate: new module.AutomationExecutionGate({
      lockManager: { request: async (_name, _options, work) => work() },
    }),
  };
});

const inboxMock = vi.hoisted(() => ({
  fetchAgentCompanionInbox: vi.fn(),
  reportAgentCompanionInboxResult: vi.fn(),
}));

vi.mock('@/lib/automation/agent/mcp/mcpInboxClient', () => inboxMock);

import { AutomationPanel } from './AutomationPanel';

const inspectCommandRun = vi.fn();
const TEST_EDITOR_COMMANDS: readonly EditorCommandSource[] = [{
  automation: {
    id: 'editor.test.inspect',
    requiresConfirmation: false,
    requiresInput: false,
    sideEffect: 'read',
    sideEffectSource: 'declared',
  },
  enabled: true,
  group: 'View',
  id: 'editor.test.inspect',
  keywords: 'status inspect',
  run: inspectCommandRun,
  title: 'Inspect Test State',
}, {
  disabledReason: "Rotated layers can't be cropped; reset the rotation first",
  enabled: false,
  group: 'View',
  id: 'refused',
  run: () => { throw new Error('A disabled command ran'); },
  title: 'Refused',
}, {
  enabled: true,
  group: 'View',
  id: 'broken',
  run: () => { throw new Error('GL_INTERNAL_DETAIL'); },
  title: 'Broken',
}];

function RegisteredAutomationPanel() {
  const registry = useEditorCommandRegistry();

  useEffect(() => registry.registerCommands(TEST_EDITOR_COMMANDS).release, [registry]);

  return <AutomationPanel />;
}

function renderPanel(): void {
  render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <AutomationJobCoordinatorProvider>
            <RegisteredAutomationPanel />
          </AutomationJobCoordinatorProvider>
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

function commandTextarea(): HTMLTextAreaElement {
  return screen.getByLabelText('Automation agent command') as HTMLTextAreaElement;
}

async function submitCommandText(text: string): Promise<void> {
  fireEvent.change(commandTextarea(), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Run Agent Command' }));
  });
}

async function runCommand(command: unknown): Promise<string> {
  await submitCommandText(JSON.stringify(command));

  const result = await screen.findByLabelText('Automation agent command result');
  return (result as HTMLTextAreaElement).value;
}

async function runCommandForError(command: unknown): Promise<string> {
  await submitCommandText(typeof command === 'string' ? command : JSON.stringify(command));

  await waitFor(() => {
    expect(screen.queryByRole('alert')).not.toBeNull();
  });

  expect(screen.queryByLabelText('Automation agent command result')).toBeNull();
  return screen.getByRole('alert').textContent ?? '';
}

function parsedResult(text: string): unknown {
  return JSON.parse(text) as unknown;
}

function readOnlyStateWitness(): string {
  const editor = useEditorStore.getState();
  const storage = Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index) ?? '';
    return [key, localStorage.getItem(key)] as const;
  }).sort(([left], [right]) => left.localeCompare(right));

  return JSON.stringify({
    document: editor.document,
    editor: {
      activeLayerId: editor.activeLayerId,
      dirty: editor.dirty,
      experienceMode: editor.experienceMode,
      redoLabels: editor.history.redoStack.map((entry) => entry.label),
      selectedEffectId: editor.selectedEffectId,
      undoLabels: editor.history.undoStack.map((entry) => entry.label),
    },
    libraryProjects: useLibraryStore.getState().projects,
    storage,
  });
}

beforeEach(() => {
  localStorage.clear();
  inboxMock.fetchAgentCompanionInbox.mockResolvedValue({ entries: [], generatedAt: Date.now() });
  inboxMock.reportAgentCompanionInboxResult.mockResolvedValue(true);
  inspectCommandRun.mockClear();
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ experienceMode: 'essentials' });
  useEditorStore.getState().newDocument(200, 120, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer('vibrance');
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [] });
});

afterEach(() => {
  canvasMock.current = null;
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
  localStorage.clear();
});

describe('AutomationPanel read-only Agent Commands', () => {
  it('lets the result field confirm a command instead of a toast', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    for (const command of ['list-recipes', 'get-manifest', 'get-status', 'list-projects']) {
      expect((await runCommand({ command })).length, command).toBeGreaterThan(0);
    }
    expect(showToast).not.toHaveBeenCalled();
  });

  it('shows an unverified command result with informational feedback', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    expect(parsedResult(await runCommand({ command: 'run-editor-command', payload: { id: 'editor.test.inspect' } }))).toMatchObject({ outcome: 'unverified' });
    const feedback = editorCommandFeedback('unverified', 'Inspect Test State');
    expect(showToast).toHaveBeenCalledWith(feedback.message, 'info');
    expect(showToast).not.toHaveBeenCalledWith(expect.any(String), 'success');
    expect(inspectCommandRun).toHaveBeenCalledTimes(1);
  });

  it('says why a command was refused, and keeps an unexpected failure generic', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    const reason = "Rotated layers can't be cropped; reset the rotation first";
    const refused = await runCommandForError({ command: 'run-editor-command', payload: { id: 'editor.refused' } });
    expect(refused).toContain(reason);
    expect(refused).not.toContain('command-disabled');
    expect(showToast).toHaveBeenLastCalledWith(reason, 'error');
    const broken = await runCommandForError({ command: 'run-editor-command', payload: { id: 'editor.broken' } });
    expect(broken).not.toContain('GL_INTERNAL_DETAIL');
    expect(broken).not.toContain(reason);
  });

  it('sweeps catalog, prompt, status, brief, task-pack, and recipe-validation results', async () => {
    renderPanel();
    const stateBefore = readOnlyStateWitness();

    expect(parsedResult(await runCommand({ command: 'list-recipes' }))).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'social-pack-starter' })]),
    );
    expect(parsedResult(await runCommand({ command: 'list-task-packs' }))).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'social-launch-variant-pack' })]),
    );
    expect(parsedResult(await runCommand({ command: 'get-manifest' }))).toMatchObject({
      tools: expect.arrayContaining([expect.objectContaining({ name: 'gimpshop.get_status' })]),
    });
    expect(await runCommand({ command: 'get-prompt' })).toContain(
      'Run get-status as a preflight before editing',
    );
    expect(parsedResult(await runCommand({ command: 'get-status' }))).toMatchObject({
      activeLayer: { effectCount: 1, type: 'raster' },
      experienceMode: 'essentials',
      hasDocument: true,
    });
    expect(parsedResult(await runCommand({ command: 'get-creative-brief-example' }))).toMatchObject({
      title: 'Northstar launch creative queue',
    });
    expect(parsedResult(await runCommand({
      command: 'get-task-pack-command',
      payload: { id: 'social-launch-variant-pack' },
    }))).toMatchObject({ ok: true, taskPack: { id: 'social-launch-variant-pack' } });
    expect(parsedResult(await runCommand({
      command: 'validate-recipe',
      payload: BUILT_IN_AUTOMATION_RECIPES[0],
    }))).toMatchObject({ ok: true, recipe: { id: 'social-pack-starter' } });

    expect(readOnlyStateWitness()).toBe(stateBefore);
    expect(inspectCommandRun).not.toHaveBeenCalled();
  });

  it('lists and previews a live editor command without invoking it', async () => {
    renderPanel();
    const stateBefore = readOnlyStateWitness();

    expect(parsedResult(await runCommand({
      command: 'list-editor-commands',
      payload: { includeDisabled: true, query: 'Inspect Test State' },
    }))).toMatchObject({
      commands: [expect.objectContaining({ id: 'editor.test.inspect', sideEffect: 'read' })],
      returned: 1,
    });
    expect(parsedResult(await runCommand({
      command: 'preview-editor-command',
      payload: { id: 'editor.test.inspect' },
    }))).toMatchObject({
      command: { id: 'editor.test.inspect', requiresConfirmation: false },
      status: { hasDocument: true },
    });
    expect(inspectCommandRun).not.toHaveBeenCalled();

    expect(await runCommandForError({
      command: 'preview-editor-command',
      payload: { id: 'editor.test.missing' },
    })).toContain('Editor command "editor.test.missing" was not found.');
    expect(readOnlyStateWitness()).toBe(stateBefore);
  });

  it('plans a creative brief into visible panel state without changing the document', async () => {
    renderPanel();
    const stateBefore = readOnlyStateWitness();
    const brief = automationCreativeBriefExample();
    const result = parsedResult(await runCommand({ command: 'plan-creative-brief', payload: brief }));

    expect(result).toMatchObject({ brief: { title: brief.title }, summary: { jobCount: 4 } });
    expect((screen.getByLabelText('Automation creative brief') as HTMLTextAreaElement).value).toBe(
      JSON.stringify(brief, null, 2),
    );
    expect((screen.getByLabelText('Automation planned job sheet') as HTMLTextAreaElement).value).toContain(
      '"title": "Northstar launch creative queue"',
    );
    expect(screen.getByText(/4 runs \/ 4 bundles/)).toBeTruthy();
    expect(readOnlyStateWitness()).toBe(stateBefore);
  });

  it('shows parse, retired-provider, missing-pack, and invalid-recipe failures', async () => {
    renderPanel();
    const stateBefore = readOnlyStateWitness();

    expect((await runCommandForError('{ not-json')).length).toBeGreaterThan(0);
    expect(await runCommandForError({ command: 'get-openai-edit-status' })).toContain(
      'Browser provider commands were removed.',
    );
    expect(await runCommandForError({
      command: 'get-task-pack-command',
      payload: { id: 'missing-pack' },
    })).toContain('Automation task pack "missing-pack" was not found.');
    expect(await runCommandForError({ command: 'validate-recipe', payload: { id: 'invalid' } })).toContain(
      'name must be a non-empty string',
    );
    expect(readOnlyStateWitness()).toBe(stateBefore);
    expect(inspectCommandRun).not.toHaveBeenCalled();
  });
});

describe('AutomationPanel custom recipe storage', () => {
  const recipeJson = JSON.stringify({ ...BUILT_IN_AUTOMATION_RECIPES[0], id: 'client-square', name: 'Client Square' });
  const refuseStorage = () => vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  });
  const refusal = customRecipeStorageFailure('save', 'Client Square');

  afterEach(() => { vi.restoreAllMocks(); });

  it('reports a refused Agent Command import instead of claiming it was saved', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    refuseStorage();
    expect(await runCommandForError({ command: 'import-recipe-json', json: recipeJson })).toContain(refusal);
    expect(showToast).toHaveBeenLastCalledWith(refusal, 'error');
    expect(showToast).not.toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it('keeps the pasted recipe and says why when Validate and Save is refused', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    fireEvent.change(screen.getByLabelText('Import recipe JSON'), { target: { value: recipeJson } });
    refuseStorage();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Validate and Save' })); });
    expect(showToast).toHaveBeenLastCalledWith(refusal, 'error');
    expect(showToast).not.toHaveBeenCalledWith('Saved Client Square', 'success');
    expect((screen.getByLabelText('Import recipe JSON') as HTMLTextAreaElement).value).toBe(recipeJson);
    expect(screen.getByText(refusal)).toBeTruthy();
  });

  it('still says Saved when the browser stores the recipe', async () => {
    const showToast = vi.fn();
    canvasMock.current = { showToast } as unknown as CanvasActions;
    renderPanel();
    fireEvent.change(screen.getByLabelText('Import recipe JSON'), { target: { value: recipeJson } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Validate and Save' })); });
    expect(showToast).toHaveBeenLastCalledWith('Saved Client Square', 'success');
  });
});

/**
 * WCAG 2.5.3 Label in Name: a Voice Control user says the words printed on the
 * control, so the accessible name has to start with them.
 *
 * Asserted at the source level, following `AutomationPanel.test.ts`: the report
 * block renders only when `aiHarnessReportText` is non-empty, which `renderPanel`
 * cannot reach without running the AI harness, and contorting the harness to
 * reach it would test the fixture rather than the control.
 */
describe('AI report action names carry the words on the control', () => {
  const source = readFileSync(resolve(import.meta.dirname, 'AutomationPanel.tsx'), 'utf8');

  it('starts each name with the label the button prints', () => {
    expect(source).toContain('aria-label="Copy Report, the AI edit report"');
    expect(source).toContain('aria-label="Download Report, the AI edit report"');
    expect(source).toContain('<span className="truncate">Copy Report</span>');
    expect(source).toContain('<span className="truncate">Download Report</span>');
  });

  it('no longer inserts words that break the contiguous visible span', () => {
    expect(source).not.toContain('aria-label="Copy AI edit report"');
    expect(source).not.toContain('aria-label="Download AI edit report"');
  });
});
