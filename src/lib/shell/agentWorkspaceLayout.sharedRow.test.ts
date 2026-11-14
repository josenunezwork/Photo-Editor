// @vitest-environment jsdom
/*
 * MAGIC2 W — Ask beside the panels (`.codex/magic2-20261113-ask-everywhere.md`, W1–W3).
 * From 1440 px Ask and the dock share the row while the canvas keeps 640 px; below that,
 * or when the canvas would be narrower, today's layout stays exactly.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_WORKSPACE_DEFAULT_WIDTH,
  AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH,
  AGENT_WORKSPACE_SHARED_MIN_WIDTH,
  AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH,
  AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH,
  agentWorkspaceDockPresentationChanged,
  agentWorkspaceLeavesDockShown,
  agentWorkspaceSeating,
  agentWorkspaceSharedRowMaxWidth,
  agentWorkspaceSharedRowWidth,
  clampAgentWorkspaceSharedWidth,
  loadAgentWorkspaceDockBesideAsk,
  loadAgentWorkspaceSharedWidth,
  useAgentWorkspaceStore,
  type AgentWorkspaceSeatingInput,
} from '@/lib/shell/agentWorkspaceLayout';
import { PANEL_DOCK_DEFAULT_WIDTH } from '@/lib/shell/panelDock';

const ESSENTIALS_RAIL = 52;
const PRO_RAIL = 88;

beforeEach(() => {
  localStorage.clear();
  useAgentWorkspaceStore.setState({
    open: false,
    surface: 'legacy',
    editorPanelsVisible: false,
    width: AGENT_WORKSPACE_DEFAULT_WIDTH,
    sharedWidth: AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH,
    dockBesideAsk: true,
    sharedRowAvailable: false,
  });
});

afterEach(() => {
  localStorage.clear();
});

describe('the shared row geometry', () => {
  it('pins the contracted numbers: 1440 px window, 640 px canvas, a 360 px Ask', () => {
    expect(AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH).toBe(1440);
    expect(AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH).toBe(640);
    expect(AGENT_WORKSPACE_SHARED_MIN_WIDTH).toBe(360);
    expect(AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH).toBe(360);
  });

  it('holds both at exactly 1440 in Essentials and Pro, with the canvas arithmetic stated', () => {
    // Essentials: 1440 − 52 − 8 − 288 − 640 = 452 px of room for Ask; at 360 the canvas gets 732.
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBe(452);
    // Pro's two-column rail: 1440 − 88 − 8 − 288 − 640 = 416; at 360 the canvas gets 696.
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBe(416);
    expect(agentWorkspaceSharedRowWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH, preferredWidth: 360 })).toBe(360);
  });

  it('keeps today\'s layout one pixel under the window threshold', () => {
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1439, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBeNull();
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: Number.NaN, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBeNull();
  });

  it('keeps today\'s layout when a wide dock would leave the canvas under 640 px', () => {
    // Pro at 1440: a 344 px dock leaves exactly 360 for Ask and 640 for the canvas; 345 does not.
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: 344 })).toBe(360);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: 345 })).toBeNull();
    // Essentials at 1440: the dock's own 420 px ceiling still fits (1440 − 52 − 8 − 420 − 640 = 320 < 360: no).
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: ESSENTIALS_RAIL, dockWidth: 420 })).toBeNull();
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1440, toolbarWidth: ESSENTIALS_RAIL, dockWidth: 380 })).toBe(360);
  });

  it('lets Ask widen only while the canvas keeps its 640 px, and never past the 640 px column ceiling', () => {
    expect(agentWorkspaceSharedRowWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: 288, preferredWidth: 600 })).toBe(416);
    expect(agentWorkspaceSharedRowWidth({ viewportWidth: 2560, toolbarWidth: PRO_RAIL, dockWidth: 288, preferredWidth: 900 })).toBe(640);
    expect(agentWorkspaceSharedRowWidth({ viewportWidth: 1680, toolbarWidth: PRO_RAIL, dockWidth: 288, preferredWidth: 200 })).toBe(360);
    expect(clampAgentWorkspaceSharedWidth(Number.NaN)).toBe(360);
    expect(clampAgentWorkspaceSharedWidth(9000)).toBe(640);
  });

  it('remembers its own width without touching the 460 px column preference', () => {
    useAgentWorkspaceStore.getState().setSharedWidth(401.6);
    expect(localStorage.getItem('gimpshop:agentWorkspaceSharedWidth')).toBe('402');
    expect(localStorage.getItem('gimpshop:agentWorkspaceWidth')).toBeNull();
    expect(loadAgentWorkspaceSharedWidth()).toBe(402);
    expect(useAgentWorkspaceStore.getState().width).toBe(AGENT_WORKSPACE_DEFAULT_WIDTH);
  });
});

describe('where the workspace sits', () => {
  const wide: AgentWorkspaceSeatingInput = {
    active: true,
    surface: 'ask',
    editorPanelsVisible: false,
    presentation: 'column',
    narrowDock: false,
    showPanels: true,
    sharedRowWidth: 360,
    dockBesideAsk: true,
  };

  it('shares the row when the window holds Ask, the dock and a 640 px canvas', () => {
    expect(agentWorkspaceSeating(wide)).toEqual({ seating: 'shared-row', sharedRowAvailable: true });
  });

  it('keeps today\'s column when the row does not fit, the dock is hidden, or the surface is the legacy run', () => {
    expect(agentWorkspaceSeating({ ...wide, sharedRowWidth: null })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, showPanels: false })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, narrowDock: true })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, surface: 'legacy' })).toEqual({ seating: 'column', sharedRowAvailable: false });
  });

  it('honours the remembered choice to put the dock away beside Ask', () => {
    expect(agentWorkspaceSeating({ ...wide, dockBesideAsk: false })).toEqual({ seating: 'column', sharedRowAvailable: true });
  });

  it('never seats the canvas card in the shared row: the card belongs to the hidden-Ask presentation only', () => {
    expect(agentWorkspaceSeating(wide).seating).not.toBe('editor-panels');
    expect(agentWorkspaceSeating({ ...wide, editorPanelsVisible: true })).toEqual({ seating: 'editor-panels', sharedRowAvailable: false });
  });

  it('leaves the sheet and a closed workspace exactly as they were', () => {
    expect(agentWorkspaceSeating({ ...wide, presentation: 'sheet' })).toEqual({ seating: 'sheet', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, active: false })).toEqual({ seating: 'closed', sharedRowAvailable: false });
  });
});

describe('Show Editor Panels', () => {
  it('toggles the dock beside Ask and leaves Ask open where the row holds both, and remembers it', () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    useAgentWorkspaceStore.getState().setSharedRowAvailable(true);
    const focus = useAgentWorkspaceStore.getState().focusRequest;

    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', editorPanelsVisible: false, dockBesideAsk: false, focusRequest: focus });
    expect(localStorage.getItem('gimpshop:agentWorkspaceDockBesideAsk')).toBe('false');
    expect(loadAgentWorkspaceDockBesideAsk()).toBe(false);

    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, editorPanelsVisible: false, dockBesideAsk: true });
    expect(loadAgentWorkspaceDockBesideAsk()).toBe(true);
  });

  it('hides Ask behind the dock, as always, where the row cannot hold both', () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask' });
    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, editorPanelsVisible: true, dockBesideAsk: true });
    expect(localStorage.getItem('gimpshop:agentWorkspaceDockBesideAsk')).toBeNull();
  });

  it('keeps the dock beside Ask by default', () => {
    expect(loadAgentWorkspaceDockBesideAsk()).toBe(true);
  });

  it('answers whether the dock is drawn for the readers that gate on it', () => {
    const base = { open: true, editorPanelsVisible: false, sharedRowAvailable: true, dockBesideAsk: true };
    expect(agentWorkspaceLeavesDockShown(base)).toBe(true);
    expect(agentWorkspaceLeavesDockShown({ ...base, dockBesideAsk: false })).toBe(false);
    expect(agentWorkspaceLeavesDockShown({ ...base, sharedRowAvailable: false })).toBe(false);
    expect(agentWorkspaceLeavesDockShown({ ...base, sharedRowAvailable: false, editorPanelsVisible: true })).toBe(true);
    expect(agentWorkspaceLeavesDockShown({ ...base, open: false, sharedRowAvailable: false, dockBesideAsk: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base, dockBesideAsk: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base, sharedRowAvailable: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base })).toBe(false);
  });
});
