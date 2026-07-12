import { describe, expect, it } from 'vitest';

import { OPENAI_AUTOMATION_DEFAULT_MODEL } from './openaiHarness';
import { openAiAutomationReadiness } from './openaiReadiness';
import type { AutomationEditorStatus } from './status';

function editorStatus(hasDocument: boolean): AutomationEditorStatus {
  return {
    activeLayer: null,
    activeTool: 'move',
    canRunRecipes: hasDocument,
    colors: {
      background: '#000000',
      foreground: '#ffffff',
    },
    effectComparison: {
      active: false,
      enabled: false,
      peek: false,
      split: 0.5,
    },
    document: hasDocument
      ? {
          dpi: 72,
          height: 480,
          id: 'doc-test',
          name: 'Readiness test',
          revision: 1,
          width: 640,
        }
      : null,
    experienceMode: 'essentials',
    hasDocument,
    history: {
      redoCount: 0,
      undoCount: 0,
    },
    guides: {
      count: 0,
      snapping: true,
      visible: true,
    },
    memory: {
      bytes: 0,
      label: '0 B',
    },
    recipes: {
      builtIn: 5,
      custom: 0,
      total: 5,
    },
    saveStatus: 'Unsaved',
    selection: null,
    structure: {
      effectCount: 0,
      groupCount: 0,
      hiddenLayerCount: 0,
      layerCount: hasDocument ? 1 : 0,
      lockedLayerCount: 0,
      maskCount: 0,
      statusText: hasDocument ? '1 layer' : 'No document',
      styleCount: 0,
      visibleLayerCount: hasDocument ? 1 : 0,
    },
    viewport: {
      panX: 0,
      panY: 0,
      zoom: 1,
    },
  };
}

describe('OpenAI automation readiness', () => {
  it('reports missing session key without exposing secret material', () => {
    const readiness = openAiAutomationReadiness({
      apiKeyPresent: false,
      hasCanvasActions: false,
      model: '',
      snapshotCompositeAvailable: false,
      status: editorStatus(false),
    });

    expect(readiness).toMatchObject({
      apiKeyPresent: false,
      canCallOpenAi: false,
      capabilities: {
        canAttachCurrentImageContext: false,
        canRunCurrentImageEdit: false,
        canRunLiveSmoke: false,
        canRunMockSmoke: true,
        canRunMockSourceImageSmoke: false,
        canRunSourceImageEdit: false,
      },
      hasDocument: false,
      imageContext: { status: 'no-document' },
      model: OPENAI_AUTOMATION_DEFAULT_MODEL,
      provider: 'openai',
      recommendedNextAction: 'set-session-key',
      sourceImage: { status: 'canvas-actions-unavailable' },
      status: 'key-needed',
    });
    expect(JSON.stringify(readiness)).not.toContain('sk-');
    expect(readiness.warnings).toContain('OpenAI API key is not set for this browser session.');
  });

  it('reports ready current-image editing when key, document, and snapshot are available', () => {
    const readiness = openAiAutomationReadiness({
      apiKeyPresent: true,
      hasCanvasActions: true,
      model: 'gpt-5-mini',
      snapshotCompositeAvailable: true,
      status: editorStatus(true),
    });

    expect(readiness).toMatchObject({
      canCallOpenAi: true,
      canEditCurrentImage: true,
      capabilities: {
        canAttachCurrentImageContext: true,
        canRunCurrentImageEdit: true,
        canRunLiveSmoke: true,
        canRunMockSmoke: true,
        canRunMockSourceImageSmoke: true,
        canRunSourceImageEdit: true,
      },
      imageContext: { status: 'available' },
      recommendedNextAction: 'run-openai-edit',
      sourceImage: { status: 'available' },
      status: 'ready',
    });
    expect(readiness.maxRounds).toEqual({ default: 4, maximum: 8, minimum: 1 });
    expect(readiness.warnings).toEqual([]);
  });

  it('allows callers to preflight with image context disabled', () => {
    const readiness = openAiAutomationReadiness({
      apiKeyPresent: true,
      hasCanvasActions: true,
      includeImageContext: false,
      snapshotCompositeAvailable: false,
      status: editorStatus(false),
    });

    expect(readiness.imageContext).toMatchObject({
      enabled: false,
      status: 'disabled',
    });
    expect(readiness).toMatchObject({
      capabilities: {
        canAttachCurrentImageContext: false,
        canRunSourceImageEdit: true,
      },
      recommendedNextAction: 'open-source-image-or-create-document',
    });
    expect(readiness.warnings).not.toContain('No document is open for current-image context.');
  });

  it('waits for canvas actions before recommending a live source-image run', () => {
    const readiness = openAiAutomationReadiness({
      apiKeyPresent: true,
      hasCanvasActions: false,
      snapshotCompositeAvailable: false,
      status: editorStatus(true),
    });

    expect(readiness).toMatchObject({
      capabilities: {
        canRunCurrentImageEdit: true,
        canRunMockSourceImageSmoke: false,
        canRunSourceImageEdit: false,
      },
      recommendedNextAction: 'wait-for-canvas-actions',
      sourceImage: { status: 'canvas-actions-unavailable' },
      status: 'ready',
    });
  });
});
