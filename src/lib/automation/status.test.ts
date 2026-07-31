import { describe, expect, it } from 'vitest';

import { createHistoryState, pushCommand } from '@/state/history';
import { createBlankDocument } from '@/model/Document';

import { automationEditorStatus } from './status';

describe('automation editor status', () => {
  it('summarizes no-document readiness for agents', () => {
    const status = automationEditorStatus({
      activeTool: 'move',
      automationExecution: { available: false, reason: 'web-locks-missing' },
      backgroundColor: '#000000',
      builtInRecipeCount: 5,
      customRecipeCount: 2,
      compareEffectsEnabled: false,
      compareEffectsPeek: false,
      compareEffectsSplit: 0.5,
      dirty: false,
      document: null,
      experienceMode: 'essentials',
      foregroundColor: '#ffffff',
      history: createHistoryState(),
      savedProjectName: null,
      viewport: { panX: 0, panY: 0, zoom: 1 },
    });

    expect(status.hasDocument).toBe(false);
    expect(status.experienceMode).toBe('essentials');
    expect(status.canRunRecipes).toBe(false);
    expect(status.automationExecution).toEqual({ available: false, reason: 'web-locks-missing' });
    expect(status.document).toBeNull();
    expect(status.guides).toEqual({ count: 0, snapping: true, visible: true });
    expect(status.effectComparison).toEqual({ active: false, enabled: false, peek: false, split: 0.5 });
    expect(status.structure.statusText).toBe('No document');
    expect(status.recipes).toEqual({ builtIn: 5, custom: 2, total: 7 });
  });

  it('summarizes document, layer, memory, and history state', () => {
    const document = {
      ...createBlankDocument(320, 240, 'Agent proof'),
      guides: [{ id: 'guide-1', orientation: 'vertical' as const, position: 160 }],
    };
    const history = pushCommand(createHistoryState(), {
      do: () => undefined,
      label: 'Test edit',
      undo: () => undefined,
    });
    const status = automationEditorStatus({
      activeTool: 'brush',
      automationExecution: { available: true, mode: 'web-locks' },
      backgroundColor: '#111111',
      builtInRecipeCount: 5,
      customRecipeCount: 1,
      compareEffectsEnabled: true,
      compareEffectsPeek: true,
      compareEffectsSplit: 0.375,
      dirty: true,
      document,
      experienceMode: 'pro',
      foregroundColor: '#eeeeee',
      history,
      savedProjectName: 'agent-proof.gimpshop',
      showGuides: false,
      snapToGuides: false,
      viewport: { panX: 12, panY: 24, zoom: 0.5 },
    });

    expect(status.hasDocument).toBe(true);
    expect(status.experienceMode).toBe('pro');
    expect(status.canRunRecipes).toBe(true);
    expect(status.automationExecution).toEqual({ available: true, mode: 'web-locks' });
    expect(status.document).toMatchObject({
      height: 240,
      name: 'Agent proof',
      revision: document.revision,
      width: 320,
    });
    expect(status.activeLayer).toMatchObject({
      blendMode: 'normal',
      name: 'Background',
      type: 'raster',
      visible: true,
    });
    expect(status.history.undoCount).toBe(1);
    expect(status.guides).toEqual({ count: 1, snapping: false, visible: false });
    expect(status.effectComparison).toEqual({ active: true, enabled: true, peek: true, split: 0.375 });
    expect(status.memory.bytes).toBeGreaterThan(0);
    expect(status.saveStatus).toBe('Unsaved changes');
    expect(status.structure.layerCount).toBe(1);
    expect(status.viewport.zoom).toBe(0.5);
  });
});
