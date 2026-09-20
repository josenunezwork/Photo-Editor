// @vitest-environment jsdom
import { useEffect } from 'react';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL } from '@/lib/automation/provider/openaiSmoke';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  CanvasActionsProvider,
  useCanvasActionsRegistry,
} from '@/ui/canvas/CanvasActionsContext';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { TooltipProvider } from '@/ui/primitives';

const harness = vi.hoisted(() => ({
  executionGate: {
    getCapability: vi.fn(() => ({ available: true, mode: 'test-fifo' as const })),
    runExclusive: vi.fn(async <T,>(work: () => Promise<T> | T): Promise<T> => work()),
  },
  openAiMockSmoke: vi.fn(),
}));

vi.mock('@/lib/automation/recipe/executionGate', () => ({
  automationExecutionGate: harness.executionGate,
}));

vi.mock('@/lib/automation/provider/openaiBrowser', () => ({
  runOpenAiAutomationBrowserMockSmoke: harness.openAiMockSmoke,
}));

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectBatch: vi.fn() }),
}));

import { AutomationPanel } from './AutomationPanel';

const CANVAS_OPEN_ERROR = 'The image could not be opened into a document tab.';

function createActions(): CanvasActions {
  return {
    fitToWindow: vi.fn(),
    openImageFile: vi.fn(),
    resizeCanvas: vi.fn(),
    showToast: vi.fn(),
    snapshotComposite: vi.fn().mockResolvedValue(null),
  } as unknown as CanvasActions;
}

function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();

  useEffect(() => {
    setActions(actions);
    return () => setActions(null);
  }, [actions, setActions]);

  return null;
}

function renderPanel(actions: CanvasActions) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <InstallActions actions={actions} />
          <AutomationPanel />
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

function smokeResult() {
  return {
    imageContext: null,
    imageContextError: null,
    imageContextSource: 'none',
    result: {
      executions: [],
      imageContextIncluded: false,
      model: 'gpt-test-model',
      outputText: 'done',
      responseIds: [],
      rounds: 1,
      toolCallCount: 0,
    },
  };
}

function agentImageCommand() {
  return JSON.stringify({
    command: 'open-image-data-url',
    image: {
      dataUrl: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
      mode: 'open',
      name: 'agent-source.png',
    },
  });
}

async function runAgentImageCommand(text: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('Automation agent command'), { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Run Agent Command' }));
  });
}

beforeEach(() => {
  harness.executionGate.getCapability.mockReturnValue({ available: true, mode: 'test-fifo' });
  harness.executionGate.runExclusive.mockImplementation(async <T,>(work: () => Promise<T> | T): Promise<T> => work());
  harness.openAiMockSmoke.mockReset();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().newDocument(200, 120, 'transparent');
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useEditorStore.getState().setDocument(null);
});

describe('AutomationPanel image publication call paths', () => {
  it('stops source-image mock smoke after one canvas refusal', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockImplementation(async () => {
      showToast(CANVAS_OPEN_ERROR, 'error');
      return false;
    });

    renderPanel(actions);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Run OpenAI mock source image smoke' }));
    });

    await waitFor(() => expect(openImageFile).toHaveBeenCalledTimes(1));

    const harnessElement = document.querySelector('[data-automation-openai-harness="ready"]');
    expect(harness.openAiMockSmoke).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('AI edit harness result')).toBeNull();
    expect(harnessElement?.getAttribute('data-automation-openai-report-status')).not.toBe('succeeded');
    expect(harnessElement?.getAttribute('data-automation-openai-mock-verification')).toBe('failed');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run OpenAI mock source image smoke' }).disabled).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(CANVAS_OPEN_ERROR, 'error');
  });

  it('stops Agent Command image opening after one canvas refusal', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockImplementation(async () => {
      showToast(CANVAS_OPEN_ERROR, 'error');
      return false;
    });

    renderPanel(actions);
    await runAgentImageCommand(agentImageCommand());

    await waitFor(() => expect(openImageFile).toHaveBeenCalledTimes(1));

    expect(screen.queryByLabelText('Automation agent command result')).toBeNull();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(CANVAS_OPEN_ERROR, 'error');
    expect(showToast).not.toHaveBeenCalledWith('Opened image from Agent Command', 'success');
  });

  it('continues source-image mock smoke when the canvas publishes the image', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockResolvedValue(true);
    harness.openAiMockSmoke.mockResolvedValue(smokeResult());

    renderPanel(actions);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Run OpenAI mock source image smoke' }));
    });

    await waitFor(() => expect(harness.openAiMockSmoke).toHaveBeenCalledTimes(1));

    expect(openImageFile).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Mock image AI smoke ran 0 tool calls', 'success');
    expect(screen.getByLabelText('AI edit harness result')).toBeTruthy();
  });

  it('publishes status and success after a successful Agent Command image open', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockResolvedValue(true);

    renderPanel(actions);
    await runAgentImageCommand(agentImageCommand());

    const result = await screen.findByLabelText('Automation agent command result') as HTMLTextAreaElement;

    expect(openImageFile).toHaveBeenCalledTimes(1);
    expect(JSON.parse(result.value) as { hasDocument?: boolean }).toMatchObject({ hasDocument: true });
    expect(showToast).toHaveBeenCalledWith('Opened image from Agent Command', 'success');
  });
});
