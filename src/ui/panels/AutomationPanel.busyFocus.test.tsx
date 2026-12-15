// @vitest-environment jsdom
/**
 * Busy-state latches on the Automation panel. A run must be refused while one
 * is already in flight, even before React re-renders: a double-click or a
 * second Enter lands in the same frame, so the guard has to be synchronous.
 * Busy buttons stay focusable (aria-disabled) instead of dropping focus.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { AutomationMutationExecutor } from '@/ui/automation/shared/automationMutationExecutor';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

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

const projectMock = vi.hoisted(() => ({ createProject: vi.fn() }));
vi.mock('@/ui/automation/shared/automationProjectCommands', async (original) => ({
  ...(await original<typeof import('@/ui/automation/shared/automationProjectCommands')>()),
  automationCreateProject: projectMock.createProject,
}));

// The smoke chunk resolves only when the test says so, standing in for a slow
// first-use lazy load.
const smokeChunk = vi.hoisted(() => {
  let release = () => {};
  const loaded = new Promise<void>((resolve) => { release = resolve; });
  return { instruction: vi.fn(() => 'denoise the image'), loaded, release: () => release() };
});
vi.mock('@/lib/automation/provider/openaiSmoke', async () => {
  await smokeChunk.loaded;
  return {
    openAiAutomationMockSourceImagePayload: () => ({ dataUrl: 'data:image/png;base64,' }),
    openAiAutomationSmokeInstruction: smokeChunk.instruction,
  };
});
vi.mock('@/lib/automation/provider/openaiBrowser', () => ({
  runOpenAiAutomationBrowserMockSmoke: () => new Promise(() => {}),
  runOpenAiAutomationBrowserMockEdit: () => new Promise(() => {}),
}));

import { AutomationPanel } from './AutomationPanel';

function renderPanel(): void {
  render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <AutomationJobCoordinatorProvider>
            <AutomationPanel />
          </AutomationJobCoordinatorProvider>
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

function runAgentCommandButton(): HTMLButtonElement {
  return screen.getByRole('button', { name: 'Run Agent Command' }) as HTMLButtonElement;
}

async function doubleRunAgentCommand(command: unknown): Promise<void> {
  fireEvent.change(screen.getByLabelText('Automation agent command'), { target: { value: JSON.stringify(command) } });
  const button = runAgentCommandButton();
  button.focus();
  // Two clicks and an Enter in the same frame, before React can re-render.
  await act(async () => {
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.click(button);
  });
}

beforeEach(() => {
  localStorage.clear();
  inboxMock.fetchAgentCompanionInbox.mockResolvedValue({ entries: [], generatedAt: Date.now() });
  inboxMock.reportAgentCompanionInboxResult.mockResolvedValue(true);
  canvasMock.current = { showToast: vi.fn() } as unknown as CanvasActions;
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ experienceMode: 'essentials' });
  useEditorStore.getState().newDocument(200, 120, 'transparent');
  useLibraryStore.setState({ hydrated: true, hydrationStatus: 'ready', projects: [] });
});

afterEach(() => {
  canvasMock.current = null;
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe('AutomationPanel busy latches', () => {
  it('(a) a double-clicked create-project command creates one project', async () => {
    projectMock.createProject.mockImplementation(() => new Promise(() => {}));
    renderPanel();

    await doubleRunAgentCommand({ command: 'create-project', name: 'Throwaway busy test' });

    expect(projectMock.createProject).toHaveBeenCalledTimes(1);
    expect(runAgentCommandButton().getAttribute('aria-disabled')).toBe('true');
    expect(runAgentCommandButton().disabled).toBe(false);
  });

  it('(a2) releases the latch when the command settles', async () => {
    let settle = () => {};
    projectMock.createProject.mockImplementation(() => new Promise((resolve) => {
      settle = () => resolve({ id: 'p1', name: 'Throwaway busy test' });
    }));
    renderPanel();

    await doubleRunAgentCommand({ command: 'create-project', name: 'Throwaway busy test' });
    await act(async () => { settle(); });

    expect(runAgentCommandButton().getAttribute('aria-disabled')).toBe('false');
    await act(async () => { fireEvent.click(runAgentCommandButton()); });
    expect(projectMock.createProject).toHaveBeenCalledTimes(2);
  });

  it('(b) a double-clicked create-blank-document command opens one document', async () => {
    const create = vi.spyOn(AutomationMutationExecutor.prototype, 'createBlankDocument')
      .mockImplementation(() => new Promise(() => {}));
    renderPanel();

    await doubleRunAgentCommand({ command: 'create-blank-document', payload: { height: 64, width: 64 } });

    expect(create).toHaveBeenCalledTimes(1);
  });

  it('(c) the mock smoke pressed twice during the first chunk load runs once', async () => {
    const session = vi.spyOn(AutomationMutationExecutor.prototype, 'withSession')
      .mockImplementation(() => new Promise(() => {}));
    renderPanel();
    const smoke = screen.getByLabelText('Run OpenAI mock smoke') as HTMLButtonElement;

    await act(async () => {
      fireEvent.click(smoke);
      fireEvent.click(smoke);
    });
    await act(async () => {
      smokeChunk.release();
      await smokeChunk.loaded;
    });
    // Each pending import of the chunk resumes on its own (vitest hands a
    // racing importer the real module), so wait for a second run to reach the
    // editor session before asserting there was only one.
    await act(async () => {
      await vi.waitFor(() => {
        if (session.mock.calls.length < 2) throw new Error('one run so far');
      }, { interval: 10, timeout: 400 }).catch(() => {});
    });

    expect(session).toHaveBeenCalledTimes(1);
    expect(smoke.getAttribute('aria-disabled')).toBe('true');
    expect(smoke.disabled).toBe(false);
  });

  it('(d) a focused Run recipe button keeps focus and reports aria-disabled while running', async () => {
    const runRecipe = vi.spyOn(AutomationMutationExecutor.prototype, 'runRecipe')
      .mockImplementation(() => new Promise(() => {}));
    renderPanel();
    // The recipe Run button comes before the task-pack Run buttons.
    const run = screen.getAllByRole('button', { name: 'Run' })[0] as HTMLButtonElement;
    run.focus();

    await act(async () => {
      fireEvent.click(run);
      fireEvent.click(run);
    });

    expect(runRecipe).toHaveBeenCalledTimes(1);
    const running = screen.getByRole('button', { name: 'Running' }) as HTMLButtonElement;
    expect(running.getAttribute('aria-disabled')).toBe('true');
    expect(running.disabled).toBe(false);
    expect(window.document.activeElement).toBe(running);
  });

  it('(e) the panel uses the dialog language: one filled primary, no bordered input boxes, recipe steps in Details', () => {
    renderPanel();
    const run = screen.getAllByRole('button', { name: 'Run' })[0] as HTMLButtonElement;
    expect(run.className).toContain('bg-action');
    // Run is the only filled primary on the surface.
    expect(document.querySelectorAll('button[class*="bg-action "]').length).toBe(1);
    expect(document.querySelector('[class*="bg-input"]')).toBeNull();
    expect(document.querySelector('[class*="border-border"]')).toBeNull();
    expect(document.querySelector('[class*="text-[10px]"]')).toBeNull();
    const steps = screen.getByText('Review Recipe Steps').closest('details');
    expect(steps).not.toBeNull();
    expect(steps?.querySelector('ul[aria-label="Recipe steps"]')).not.toBeNull();
  });
});
