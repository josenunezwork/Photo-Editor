// @vitest-environment jsdom
import { useEffect } from 'react';

import { cleanup, render } from '@testing-library/react';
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
}));

vi.mock('@/lib/automation/recipe/executionGate', () => ({
  automationExecutionGate: harness.executionGate,
}));

vi.mock('@/automationRuntime/AutomationJobCoordinatorProvider', () => ({
  useAutomationJobCoordinator: () => ({ submitProjectBatch: vi.fn() }),
}));

import { AutomationBridge } from './AutomationBridge';

const CANVAS_OPEN_ERROR = 'The image could not be opened into a document tab.';

function createActions(): CanvasActions {
  return {
    exportComposite: vi.fn(),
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

function renderBridge(actions: CanvasActions) {
  return render(
    <TooltipProvider>
      <CanvasActionsProvider>
        <EditorCommandRegistryProvider>
          <InstallActions actions={actions} />
          <AutomationBridge />
        </EditorCommandRegistryProvider>
      </CanvasActionsProvider>
    </TooltipProvider>,
  );
}

function imagePayload() {
  return {
    dataUrl: OPENAI_AUTOMATION_MOCK_SOURCE_IMAGE_DATA_URL,
    mode: 'open' as const,
    name: 'bridge-source.png',
  };
}

beforeEach(() => {
  harness.executionGate.getCapability.mockReturnValue({ available: true, mode: 'test-fifo' });
  harness.executionGate.runExclusive.mockImplementation(async <T,>(work: () => Promise<T> | T): Promise<T> => work());
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().newDocument(200, 120, 'transparent');
});

afterEach(() => {
  cleanup();
  delete window.gimpshopAutomation;
  useEditorStore.getState().setDocument(null);
  vi.clearAllMocks();
});

describe('AutomationBridge image publication call path', () => {
  it('rejects a refused source image after the canvas has published one error', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockImplementation(async () => {
      showToast(CANVAS_OPEN_ERROR, 'error');
      return false;
    });

    renderBridge(actions);

    await expect(window.gimpshopAutomation?.openImageDataUrl(imagePayload())).rejects.toThrow('The image was not published.');

    expect(openImageFile).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(CANVAS_OPEN_ERROR, 'error');
  });

  it('returns the published status after a successful source image open', async () => {
    const actions = createActions();
    const showToast = actions.showToast as unknown as ReturnType<typeof vi.fn>;
    const openImageFile = actions.openImageFile as unknown as ReturnType<typeof vi.fn>;

    openImageFile.mockResolvedValue(true);

    renderBridge(actions);

    const status = await window.gimpshopAutomation?.openImageDataUrl(imagePayload());

    expect(openImageFile).toHaveBeenCalledTimes(1);
    expect(status).toMatchObject({ hasDocument: true });
    expect(showToast).not.toHaveBeenCalledWith(expect.any(String), 'error');
  });
});
