// @vitest-environment jsdom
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
import { PANEL_DOCK_DEFAULT_WIDTH, PANEL_DOCK_MIN_WIDTH } from '@/lib/shell/panelDock';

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
    askDockExpanded: false,
  });
});

afterEach(() => {
  localStorage.clear();
});

describe('the shared row geometry', () => {
  it('pins the desktop floor, photo floor and separate Ask width', () => {
    expect(AGENT_WORKSPACE_SHARED_ROW_MIN_VIEWPORT_WIDTH).toBe(1280);
    expect(AGENT_WORKSPACE_SHARED_ROW_MIN_CANVAS_WIDTH).toBe(560);
    expect(AGENT_WORKSPACE_SHARED_MIN_WIDTH).toBe(360);
    expect(AGENT_WORKSPACE_SHARED_DEFAULT_WIDTH).toBe(360);
  });

  it.each([ESSENTIALS_RAIL, PRO_RAIL])('seats the minimum dock and Ask at 1280 with a %i px rail', toolbarWidth => {
    const geometry = { viewportWidth: 1280, toolbarWidth, dockWidth: PANEL_DOCK_MIN_WIDTH, preferredWidth: 360 };
    expect(agentWorkspaceSharedRowWidth(geometry)).toBe(360);
    expect(1280 - toolbarWidth - 8 - 360 - PANEL_DOCK_MIN_WIDTH).toBeGreaterThanOrEqual(560);
    expect(agentWorkspaceSharedRowWidth({ ...geometry, viewportWidth: 1279 })).toBeNull();
  });

  it('holds the default dock at 1280 in Essentials and 1366 in both modes', () => {
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBe(372);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: PRO_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBeNull();
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1366, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBe(458);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1366, toolbarWidth: PRO_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBe(422);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: Number.NaN, toolbarWidth: ESSENTIALS_RAIL, dockWidth: PANEL_DOCK_DEFAULT_WIDTH })).toBeNull();
  });

  it('rejects a dock that would put the photo one pixel below its floor', () => {
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: PRO_RAIL, dockWidth: 264 })).toBe(360);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: PRO_RAIL, dockWidth: 265 })).toBeNull();
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: ESSENTIALS_RAIL, dockWidth: 300 })).toBe(360);
    expect(agentWorkspaceSharedRowMaxWidth({ viewportWidth: 1280, toolbarWidth: ESSENTIALS_RAIL, dockWidth: 301 })).toBeNull();
  });

  it('caps Ask at the width that preserves the photo, and at its own maximum', () => {
    expect(agentWorkspaceSharedRowWidth({ viewportWidth: 1440, toolbarWidth: PRO_RAIL, dockWidth: 288, preferredWidth: 600 })).toBe(496);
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

  it('shares the row when the window holds Ask, the dock and a 560 px canvas', () => {
    expect(agentWorkspaceSeating(wide)).toEqual({ seating: 'shared-row', sharedRowAvailable: true });
  });

  it('keeps today\'s column when the row does not fit, the dock is hidden, or the surface is the legacy run', () => {
    expect(agentWorkspaceSeating({ ...wide, sharedRowWidth: null })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, showPanels: false })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, narrowDock: true })).toEqual({ seating: 'column', sharedRowAvailable: false });
    expect(agentWorkspaceSeating({ ...wide, surface: 'legacy' })).toEqual({ seating: 'column', sharedRowAvailable: false });
  });

  it('keeps the reachable rail even with an older hidden-dock preference', () => {
    expect(agentWorkspaceSeating({ ...wide, dockBesideAsk: false })).toEqual({ seating: 'shared-row', sharedRowAvailable: true });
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
  it('toggles the dock for this session without writing a layout preference', () => {
    useAgentWorkspaceStore.setState({ open: true, surface: 'ask', sharedRowAvailable: true });
    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, askDockExpanded: true, editorPanelsVisible: false });
    useAgentWorkspaceStore.getState().showEditorPanels();
    expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(false);
    expect(localStorage.getItem('gimpshop:agentWorkspaceDockBesideAsk')).toBeNull();
  });

  it('opens folded, respects a manual panel, and resets only after close', () => {
    useAgentWorkspaceStore.setState({ surface: 'ask' });
    const state = useAgentWorkspaceStore.getState();
    state.openWorkspace();
    expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(false);
    useAgentWorkspaceStore.setState({ sharedRowAvailable: true });
    state.showEditorPanels();
    state.openWorkspace();
    expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(true);
    state.closeWorkspace(); state.openWorkspace();
    expect(useAgentWorkspaceStore.getState().askDockExpanded).toBe(false);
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
    const base = { open: true, editorPanelsVisible: false, sharedRowAvailable: true, dockBesideAsk: true, askDockExpanded: true };
    expect(agentWorkspaceLeavesDockShown(base)).toBe(true);
    expect(agentWorkspaceLeavesDockShown({ ...base, askDockExpanded: false })).toBe(false);
    expect(agentWorkspaceLeavesDockShown({ ...base, sharedRowAvailable: false })).toBe(false);
    expect(agentWorkspaceLeavesDockShown({ ...base, sharedRowAvailable: false, editorPanelsVisible: true })).toBe(true);
    expect(agentWorkspaceLeavesDockShown({ ...base, open: false, sharedRowAvailable: false, dockBesideAsk: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base, askDockExpanded: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base, sharedRowAvailable: false })).toBe(true);
    expect(agentWorkspaceDockPresentationChanged(base, { ...base })).toBe(false);
  });
});
