import { describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';

import { PANEL_DOCK_DEFAULT_WIDTH, type PanelDockPanelId } from './panelDock';
import {
  editorHandoffDownloadFilename,
  editorHandoffFallbackMeta,
  editorHandoffLauncherMeta,
  editorHandoffPayload,
  type EditorHandoffPayloadInput,
} from './editorHandoff';

const collapsedPanels: Record<PanelDockPanelId, boolean> = {
  layers: false,
  properties: false,
  history: false,
  color: false,
  scopes: true,
  navigator: true,
  channels: true,
  project: true,
};

function makeInput(overrides: Partial<EditorHandoffPayloadInput> = {}): EditorHandoffPayloadInput {
  return {
    canvasSize: { width: 1280, height: 720 },
    dirty: false,
    document: null,
    history: createHistoryState(12, 4096),
    savedProjectName: null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    workspace: {
      activeEssentialPanel: 'layers',
      collapsedPanels,
      experienceMode: 'essentials',
      panelWidth: PANEL_DOCK_DEFAULT_WIDTH,
      showPanels: true,
      showPixelGrid: false,
      showRulers: true,
      showPerfHud: false,
    },
    ...overrides,
  };
}

describe('editorHandoffPayload', () => {
  it('labels the top-bar launcher for document and empty-workspace states', () => {
    expect(editorHandoffLauncherMeta(false)).toEqual({
      ariaLabel: 'Copy editor handoff pack with current workspace state',
      tooltip: 'Copy editor handoff pack with current workspace state',
    });
    expect(editorHandoffLauncherMeta(true)).toEqual({
      ariaLabel: 'Copy editor handoff pack',
      tooltip: 'Copy workspace, document, Navigator, layer, selection, and history context',
    });
  });

  it('summarizes fallback dialog copy size', () => {
    expect(editorHandoffFallbackMeta('One\nTwo')).toEqual({
      description: 'Clipboard access was blocked. The generated handoff pack is shown below so it can still be selected and copied manually.',
      statsLabel: '2 lines · 7 characters',
    });
    expect(editorHandoffFallbackMeta('')).toEqual({
      description: 'Clipboard access was blocked. The generated handoff pack is shown below so it can still be selected and copied manually.',
      statsLabel: '0 lines · 0 characters',
    });
  });

  it('builds safe text-file names for handoff downloads', () => {
    expect(editorHandoffDownloadFilename()).toBe('gimpshop-editor-handoff.txt');
    expect(editorHandoffDownloadFilename('Campaign Poster.gimpshop')).toBe('campaign-poster-handoff.txt');
    expect(editorHandoffDownloadFilename('  Q2 / Launch: Final!.png  ')).toBe('q2-launch-final-handoff.txt');
  });

  it('exports workspace and explicit empty document state without requiring an open file', () => {
    const payload = editorHandoffPayload(makeInput());

    expect(payload.successMessage).toBe('Copied editor handoff pack.');
    expect(payload.sectionCount).toBe(7);
    expect(payload.text).toContain('Editor handoff pack');
    expect(payload.text).toContain('Sections: Workspace, Document status, Navigator view, Layer stack, Active layer, Selection, History');
    expect(payload.text).toContain('Workspace summary');
    expect(payload.text).toContain('Focus Dock panel: Layers');
    expect(payload.text).toContain('Reset drift: None');
    expect(payload.text).toContain('Document status\nNo document open');
    expect(payload.text).toContain('Navigator view summary\nNo document open');
    expect(payload.text).toContain('Layer stack summary\nNo document open');
    expect(payload.text).toContain('Active layer status\nNo active layer');
    expect(payload.text).toContain('Selection status\nNo active selection');
    expect(payload.text).toContain('History summary');
  });

  it('combines document, Navigator, layer, selection, history, and workspace sections', () => {
    const document = createBlankDocument(640, 360, 'Campaign poster');
    const payload = editorHandoffPayload(makeInput({
      document,
      dirty: true,
      savedProjectName: 'campaign.gimpshop',
      viewport: { zoom: 2, panX: -64, panY: -32 },
      workspace: {
        collapsedPanels: {
          ...collapsedPanels,
          navigator: false,
        },
        experienceMode: 'pro',
        panelWidth: 352,
        showPanels: true,
        showPixelGrid: true,
        showRulers: false,
        showPerfHud: true,
      },
    }));

    expect(payload.sectionCount).toBe(7);
    expect(payload.text).toContain('Sections: Workspace, Document status, Navigator view, Layer stack, Active layer, Selection, History');
    expect(payload.text).toContain('Document status\nDocument: Campaign poster');
    expect(payload.text).toContain('Status: Unsaved changes');
    expect(payload.text).toContain('Navigator view summary\nDocument: Campaign poster');
    expect(payload.text).toContain('Layer stack summary\nDocument: Campaign poster');
    expect(payload.text).toContain('Active layer status\nLayer: Background');
    expect(payload.text).toContain('Selection status\nNo active selection');
    expect(payload.text).toContain('History summary\nDocument: Campaign poster');
    expect(payload.text).toContain('Panel width: 352 px (default 288 px)');
    expect(payload.text).toContain('Reset drift: restore width; collapse Navigator; show rulers; hide pixel grid; hide performance HUD');
    expect(payload.text).toContain('Pixel grid: On');
    expect(payload.text).toContain('Performance HUD: Shown');
  });
});
