import { DEFAULT_EFFECT_COMPARISON_SPLIT, effectComparisonSplitOnScreen, effectComparisonSummary, normalizeEffectComparisonSplit } from '@/lib/effect/effectComparison';
import { effectSoloTargetAvailable, type EffectSoloTarget } from '@/lib/effect/effectSoloPreview';
import { applyAppearance, loadAppearance, resolveThemeMode, saveAppearance, type AppearanceState, type ThemeMode } from '@/lib/platform/appearance';
import { applyExperienceMode, loadExperienceMode, saveExperienceMode, toggleExperienceMode as nextExperienceMode, type ExperienceMode } from '@/lib/shell/experienceMode';
import { loadRecentColors, MAX_RECENT_COLORS, registerRecentColorBridge } from '@/lib/recent/recentColors';
import { loadSavedColors, persistSavedColors, savedColorsMoved, savedColorsWith, savedColorsWithMany, savedColorsWithout, sortSavedColorsByHue } from '@/lib/shell/savedColors';
import { DEFAULT_ACTIVE_ESSENTIAL_PANEL, DEFAULT_PANEL_DOCK_LAYOUT, PANEL_DOCK_DEFAULT_WIDTH, clampPanelDockWidth, isEssentialPanelDockPanelId, loadPanelDockLayoutPrefs, loadPanelDockWidth, movedPanelOrder, persistPanelDockLayoutPrefs, persistPanelDockWidth, resetPanelDockAuxiliaryPrefs, visiblePanelDockPanelIds, type EssentialPanelDockPanelId, type InspectorDisclosureId, type PanelColumnId, type PanelDockLayoutPrefs, type PanelDockPanelId } from '@/lib/shell/panelDock';
import { DEFAULT_SHOW_RULERS } from '@/lib/shell/canvasViewDefaults';
import { DEFAULT_GRADIENT_STOPS } from '@/tools/paint/gradient';
import { DEFAULT_TEXT_FONT_FAMILY } from '@/lib/text/textOptions';
import { startingTextFontSize } from '@/model/Layer';
import { normalizeHexColor, hexToRgba, lumaSrgb } from '@/lib/color/color';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { CanvasSize, ToolId, ToolOptionsState, Viewport } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';
import type { CloneSource } from '@/lib/shell/cloneSource';
import { DEFAULT_BACKGROUND_COLOR, DEFAULT_FOREGROUND_COLOR } from '@/state/editorStateHelpers';

type SetState<State> = (partial: Partial<WorkspaceSliceState> | ((state: State) => Partial<WorkspaceSliceState>)) => void;

export interface WorkspaceSliceState {
  document: Document | null;
  viewport?: Viewport;
  canvasSize?: CanvasSize;
  selectedEffectId: string | null;
  activeTool: ToolId;
  appearance: AppearanceState;
  experienceMode: ExperienceMode;
  activeEditTarget?: { kind: 'layer' | 'mask'; layerId: string } | null;
  maskForegroundWhite: boolean;
  maskGrays: MaskGrays;
  quickMaskActive?: boolean;
  foregroundColor: string;
  backgroundColor: string;
  recentColors: string[];
  savedColors: string[];
  /** The immediately preceding persisted palette, retained for a user-visible reversal. */
  savedPaletteUndo: string[] | null;
  toolOptions: ToolOptionsState;
  cloneSource: CloneSource | null;
  brushSizeAutomatic: boolean;
  textFontSizeAutomatic: boolean;
  activeEssentialPanel: EssentialPanelDockPanelId;
  collapsedPanels: Record<PanelDockPanelId, boolean>;
  /** See `PanelDockLayoutPrefs`; both belong to the Pro column. */
  panelOrder: readonly PanelColumnId[];
  hiddenPanels: readonly PanelColumnId[];
  /** Runtime-only DOM-focus handoff; it is deliberately absent from dock preferences. */
  panelDockFocusRequest: PanelDockFocusRequest | null;
  /** Monotonic only for this tab lifetime, so stale consumers cannot acknowledge a newer request. */
  panelDockFocusGeneration: number;
  panelWidth: number;
  showRulers: boolean;
  showGuides: boolean;
  showAnnotations: boolean;
  snapToGuides: boolean;
  showPixelGrid: boolean;
  showPanels: boolean;
  showPerfHud: boolean;
  zenMode: boolean;
  hubOpen: boolean;
  compareEffectsEnabled: boolean;
  compareEffectsSplit: number;
  compareEffectsPeek: boolean;
  effectSoloTarget: EffectSoloTarget | null;
}

export interface SavedPaletteMutationReceipt {
  added: string[];
  evicted: string[];
  retained: string[];
}

export interface WorkspaceSliceActions {
  setActiveTool(tool: ToolId): void;
  setAppearanceTheme(theme: ThemeMode): void;
  toggleAppearanceTheme(): void;
  setExperienceMode(mode: ExperienceMode): void;
  toggleExperienceMode(): void;
  setForegroundColor(color: string, publishRecent?: boolean, scope?: 'preference'): void;
  setBackgroundColor(color: string, publishRecent?: boolean, scope?: 'preference'): void;
  publishRecentColor(color: string): void;
  clearRecentColors(): void;
  addSavedColor(color: string): SavedPaletteMutationReceipt;
  addSavedColors(colors: readonly string[]): SavedPaletteMutationReceipt;
  clearSavedColors(): SavedPaletteMutationReceipt;
  deleteSavedColor(color: string): SavedPaletteMutationReceipt;
  moveSavedColor(color: string, index: number): SavedPaletteMutationReceipt;
  sortSavedColorsByHue(): SavedPaletteMutationReceipt;
  undoSavedPaletteChange(): boolean;
  swapColors(): void;
  resetColors(scope?: 'preference'): void;
  updateToolOptions(options: Partial<ToolOptionsState>, meta?: { automaticBrushSize?: boolean }): void;
  setCloneSource(source: CloneSource | null): void;
  workspacePatchForDocument(
    document: Pick<Document, 'id' | 'width' | 'height'> | null | undefined,
    state?: Pick<WorkspaceSliceState, 'activeTool' | 'brushSizeAutomatic' | 'cloneSource' | 'toolOptions'>,
  ): Partial<Pick<WorkspaceSliceState, 'cloneSource' | 'toolOptions'>>;
  setActiveEssentialPanel(panel: EssentialPanelDockPanelId): void;
  setAllPanelsCollapsed(collapsed: boolean): void;
  focusPanel(panel: PanelDockPanelId): void;
  requestPanelDockFocus(panel: PanelDockPanelId, target?: PanelDockFocusTarget): void;
  acknowledgePanelDockFocus(generation: number): void;
  setPanelWidth(width: number): void;
  togglePanel(panel: PanelDockPanelId): void;
  movePanel(panel: PanelColumnId, beside: PanelColumnId, side: 'before' | 'after'): void;
  /** Automation keeps its own open state, so its caller folds it as well. */
  hidePanel(panel: PanelColumnId): void;
  /** Brings a hidden panel back to its place, open; Automation's caller opens it. */
  showPanel(panel: PanelColumnId): void;
  resetPanels(): void;
  toggleRulers(): void;
  toggleGuides(): void;
  toggleAnnotations(): void;
  toggleGuideSnapping(): void;
  togglePixelGrid(): void;
  togglePanels(): void;
  togglePerfHud(): void;
  toggleZenMode(): void;
  setZenMode(zenMode: boolean): void;
  setHubOpen(open: boolean): void;
  leaveHubForAsk(): void;
  setCompareEffectsEnabled(enabled: boolean): void;
  toggleCompareEffects(): void;
  setCompareEffectsSplit(split: number): void;
  setCompareEffectsPeek(peek: boolean): void;
  setEffectSoloTarget(target: EffectSoloTarget | null): void;
  resetWorkspace(): void;
}

export type PanelDockFocusTarget = { documentId: string; layerId: string } & (
  /** `firstControl`: a just-added adjustment is ready to use, so focus skips its region and lands on its first control. */
  | { kind: 'effect'; nodeId: string; firstControl?: true }
  | { kind: 'disclosure'; id: InspectorDisclosureId }
);

export interface PanelDockFocusRequest {
  generation: number;
  panel: PanelDockPanelId;
  target?: PanelDockFocusTarget;
}

export type WorkspaceSlice = Omit<WorkspaceSliceState, 'document' | 'selectedEffectId' | 'activeEditTarget' | 'quickMaskActive'> & WorkspaceSliceActions;

export interface WorkspaceSlicePorts<State extends WorkspaceSliceState> {
  set: SetState<State>;
  get: () => State;
  assertWorkspaceMutationAllowed(): void;
}

/** Greys picked for a mask, over the black and white pair `maskForegroundWhite` names; null where the pair stands. */
export interface MaskGrays { readonly foreground: string | null; readonly background: string | null }
export const NO_MASK_GRAYS: MaskGrays = Object.freeze({ foreground: null, background: null });

/** What a picked color paints on a mask: its grey. Null when the color cannot be read. */
export function maskInkColor(color: string): string | null {
  const normalized = normalizeHexColor(color);
  if (!normalized) return null;
  const level = Math.round(Math.min(1, Math.max(0, lumaSrgb(hexToRgba(normalized)))) * 255).toString(16).padStart(2, '0');
  return `#${level}${level}${level}`;
}

/** A layer mask or the Quick Mask is painted in black, white and greys: a tool palette, so the painting colors are never overwritten. */
export function maskPaintActive(state: Pick<WorkspaceSliceState, 'document' | 'activeEditTarget' | 'quickMaskActive'>): boolean {
  return Boolean(state.document && (state.quickMaskActive || state.activeEditTarget?.kind === 'mask'
    && state.activeEditTarget.layerId === state.document.activeLayerId && activeLayerOf(state.document)?.hasMask));
}

export function paintForegroundColor(state: Pick<WorkspaceSliceState, 'document' | 'activeEditTarget' | 'quickMaskActive' | 'maskForegroundWhite' | 'maskGrays' | 'foregroundColor'>): string {
  return maskPaintActive(state) ? state.maskGrays.foreground ?? (state.maskForegroundWhite ? '#ffffff' : '#000000') : state.foregroundColor;
}

export function paintBackgroundColor(state: Pick<WorkspaceSliceState, 'document' | 'activeEditTarget' | 'quickMaskActive' | 'maskForegroundWhite' | 'maskGrays' | 'backgroundColor'>): string {
  return maskPaintActive(state) ? state.maskGrays.background ?? (state.maskForegroundWhite ? '#000000' : '#ffffff') : state.backgroundColor;
}

type WorkspaceColors = Pick<WorkspaceSliceState, 'foregroundColor' | 'backgroundColor'>;

const DEFAULT_COLORS: WorkspaceColors = {
  foregroundColor: DEFAULT_FOREGROUND_COLOR,
  backgroundColor: DEFAULT_BACKGROUND_COLOR,
};
const COLOR_PREFERENCES_KEY = 'gimpshop:colorPreferences:v1';
const DEFAULT_COLLAPSED_PANELS: Record<PanelDockPanelId, boolean> = { ...DEFAULT_PANEL_DOCK_LAYOUT.collapsedPanels };
const CANVAS_VIEW_PREFERENCES_KEY = 'gimpshop:canvasViewPreferences:v1';

function parseColorPreferences(raw: string | null): WorkspaceColors {
  if (!raw) return DEFAULT_COLORS;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_COLORS;
    const { foregroundColor, backgroundColor } = parsed as Partial<Record<keyof WorkspaceColors, unknown>>;
    return {
      foregroundColor: (typeof foregroundColor === 'string' && normalizeHexColor(foregroundColor)) || DEFAULT_FOREGROUND_COLOR,
      backgroundColor: (typeof backgroundColor === 'string' && normalizeHexColor(backgroundColor)) || DEFAULT_BACKGROUND_COLOR,
    };
  } catch {
    return DEFAULT_COLORS;
  }
}

function loadColorPreferences(): WorkspaceColors {
  if (typeof window === 'undefined') return DEFAULT_COLORS;
  try {
    return parseColorPreferences(window.localStorage.getItem(COLOR_PREFERENCES_KEY));
  } catch {
    return DEFAULT_COLORS;
  }
}

function persistColorPreferences(changes: Partial<WorkspaceColors>): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    // Preserve the saved counterpart when the working pair includes a sampled color or a preview.
    const preferences = parseColorPreferences(storage.getItem(COLOR_PREFERENCES_KEY));
    storage.setItem(COLOR_PREFERENCES_KEY, JSON.stringify({ ...preferences, ...changes }));
  } catch {
    // Color changes still take effect for the current session.
  }
}

interface CanvasViewPreferences {
  showPixelGrid: boolean;
  showRulers: boolean;
}

function loadCanvasViewPreferences(): CanvasViewPreferences {
  if (typeof window === 'undefined') return { showRulers: DEFAULT_SHOW_RULERS, showPixelGrid: false };

  try {
    const raw = window.localStorage.getItem(CANVAS_VIEW_PREFERENCES_KEY);
    if (!raw) return { showRulers: DEFAULT_SHOW_RULERS, showPixelGrid: false };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return { showRulers: DEFAULT_SHOW_RULERS, showPixelGrid: false };
    const preferences = parsed as Partial<CanvasViewPreferences>;
    return {
      showRulers: typeof preferences.showRulers === 'boolean' ? preferences.showRulers : DEFAULT_SHOW_RULERS,
      showPixelGrid: typeof preferences.showPixelGrid === 'boolean' ? preferences.showPixelGrid : false,
    };
  } catch {
    return { showRulers: DEFAULT_SHOW_RULERS, showPixelGrid: false };
  }
}

function persistCanvasViewPreferences(preferences: CanvasViewPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CANVAS_VIEW_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Canvas preferences remain usable for this session when storage is unavailable.
  }
}

const DEFAULT_TOOL_OPTIONS: ToolOptionsState = {
  moveAutoSelect: 'layer', selectionMode: 'replace', marqueeShape: 'rectangle', marqueeAspectRatio: 'free', marqueeStyle: 'normal', marqueeFixedWidth: 200, marqueeFixedHeight: 200, lassoMode: 'freehand', magneticContrast: 50, magneticSampleMerged: true, featherRadius: 0, wandThreshold: 15, wandCriterion: 'composite', wandContiguous: true, wandDiagonal: false, wandSampleMerged: false, wandAntialias: true, wandFeather: 0, wandPreview: true, quickSelectSize: 60, quickSelectMode: 'add', quickSelectSampleMerged: true, brushSize: 48, brushHardness: 80, healHardness: 80, brushOpacity: 100, brushFlow: 100, brushSpacing: 10, brushSmoothing: 0, brushTipId: null, brushTipAngle: 0, brushTipFollowDirection: false, eraserTipId: null, eraserTipAngle: 0, eraserTipFollowDirection: false, symmetryMode: 'off', symmetrySegments: 6, symmetryMirror: false, cloneAligned: false, cloneSampleMerged: false, cloneSourceArmed: false, healAutomatic: true, dodgeBurnMode: 'dodge', dodgeBurnRange: 'midtones', dodgeBurnExposure: 50, spongeMode: 'saturate', spongeRate: 50, blurSharpenMode: 'blur', blurSharpenRate: 50, smudgeRate: 50, liquifyMode: 'push', liquifySize: 120, liquifyStrength: 50, paintBlendMode: 'normal', bucketThreshold: 15, bucketCriterion: 'composite', bucketContiguous: true, bucketDiagonal: false, bucketSampleMerged: false, bucketAntialias: true, fillOpacity: 100, gradientShape: 'linear', gradientColorMode: 'fg-transparent', gradientBlendSpace: 'perceptual', gradientDither: true, gradientReverse: false, gradientStops: DEFAULT_GRADIENT_STOPS.map((stop) => ({ ...stop })), pickerTarget: 'foreground', pickerSampleMerged: true, pickerSampleSize: 1, textAlign: 'left', textBold: true, textContent: 'New text', textFontFamily: DEFAULT_TEXT_FONT_FAMILY, textFontSize: 48, textItalic: false, textLetterSpacing: 0, textLineHeight: 1.25, shapeKind: 'rect', shapeSides: 5, shapeCornerRadius: 0, shapeLineHeads: 'none', vectorFillEnabled: true, vectorFillColor: null, vectorStrokeEnabled: false, vectorStrokeColor: null, vectorStrokeWidth: 4, cropAspectRatio: 'free',
};

/** Object-valued options (gradient stops) compare by identity: a fresh array is always a change. */
function toolOptionsChange(current: ToolOptionsState, options: Partial<ToolOptionsState>): boolean {
  return (Object.keys(options) as (keyof ToolOptionsState)[]).some((key) => !Object.is(current[key], options[key]));
}

function recentColorsWith(colors: string[], color: string): string[] {
  const normalized = normalizeHexColor(color);
  return normalized ? [normalized, ...colors.filter((entry) => entry !== normalized)].slice(0, MAX_RECENT_COLORS) : colors;
}

function stringListsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function savedPaletteReceipt(current: readonly string[], next: readonly string[]): SavedPaletteMutationReceipt {
  return { added: next.filter((color) => !current.includes(color)), evicted: current.filter((color) => !next.includes(color)), retained: [...next] };
}

function savedPaletteChange(current: readonly string[], next: string[]): Partial<WorkspaceSliceState> {
  if (stringListsEqual(next, current)) return {};
  persistSavedColors(next);
  return { savedColors: next, savedPaletteUndo: [...current] };
}

/** Saves the dock's layout with these changes and returns them for `set`. An open panel is never a hidden one. */
function panelLayoutChange(state: PanelDockLayoutPrefs, changes: Partial<PanelDockLayoutPrefs>): Partial<PanelDockLayoutPrefs> {
  const { collapsedPanels } = changes;
  const hidden = changes.hiddenPanels ?? state.hiddenPanels ?? [];
  const stillHidden = collapsedPanels ? hidden.filter((panel) => panel === 'automation' || collapsedPanels[panel]) : hidden;
  const next = stillHidden.length === hidden.length ? changes : { ...changes, hiddenPanels: stillHidden };
  const { activeEssentialPanel, showPanels, panelOrder, hiddenPanels } = state;
  persistPanelDockLayoutPrefs({ activeEssentialPanel, collapsedPanels: state.collapsedPanels, showPanels, panelOrder, hiddenPanels, ...next });
  return next;
}

/** Useful starting brush size for a photo before the person picks their own: about 3% of the shorter edge. */
export function startingBrushSize(width: number, height: number): number {
  return Math.max(24, Math.min(160, Math.round(Math.min(width, height) * 0.03)));
}

function automaticBrushPatch(
  state: Pick<WorkspaceSliceState, 'activeTool' | 'brushSizeAutomatic' | 'toolOptions'>,
  document: Pick<Document, 'width' | 'height'> | null | undefined,
  activeTool: ToolId = state.activeTool,
): Partial<Pick<WorkspaceSliceState, 'toolOptions'>> {
  if (!document || !state.brushSizeAutomatic || !toolHasFamily(activeTool, 'paint-dab')) return {};
  const brushSize = startingBrushSize(document.width, document.height);
  return brushSize === state.toolOptions.brushSize ? {} : { toolOptions: { ...state.toolOptions, brushSize } };
}

const MAX_REMEMBERED_CLONE_SOURCES = 24;

export function createWorkspaceSlice<State extends WorkspaceSliceState>(ports: WorkspaceSlicePorts<State>): WorkspaceSlice {
  const { set, assertWorkspaceMutationAllowed } = ports;
  const cloneSourcesByDocument = new Map<string, CloneSource>();
  const panelDockLayout = loadPanelDockLayoutPrefs();
  const canvasViewPreferences = loadCanvasViewPreferences();
  const panelsCollapsedState = (mode: ExperienceMode, collapsed: boolean): Partial<Record<PanelDockPanelId, boolean>> => Object.fromEntries(visiblePanelDockPanelIds(mode).map((panel) => [panel, collapsed]));

  function setColor(target: keyof WorkspaceColors, color: string, publishRecent: boolean, scope?: 'preference'): void {
    assertWorkspaceMutationAllowed();
    set((state) => {
      const normalized = normalizeHexColor(color);
      if (!normalized) return {};
      if (scope !== 'preference' && maskPaintActive(state)) {
        const ink = maskInkColor(normalized)!;
        const key = target === 'foregroundColor' ? 'foreground' : 'background';
        // Black or white keeps the pair opposite, so X still swaps hide and reveal; a grey replaces only its own swatch.
        if (ink !== '#000000' && ink !== '#ffffff') return { maskGrays: { ...state.maskGrays, [key]: ink } };
        return { maskForegroundWhite: (key === 'foreground') === (ink === '#ffffff'), maskGrays: { ...state.maskGrays, [key]: null } };
      }
      const changes = { [target]: normalized };
      if (scope === 'preference') persistColorPreferences(changes);
      return publishRecent ? { ...changes, recentColors: recentColorsWith(state.recentColors, normalized) } : changes;
    });
  }

  // A storage failure throws out of `set` before publication, so the caller sees the throw and the
  // palette is unchanged; the receipt is only returned for a change that was published.
  function changeSavedPalette(change: (before: string[]) => string[]): SavedPaletteMutationReceipt {
    const before = ports.get().savedColors;
    const next = change(before);
    set(() => savedPaletteChange(before, next));
    return savedPaletteReceipt(before, next);
  }

  /** Before and After opens with its divider in the middle of what is on screen, wherever it stood the last time. */
  const comparisonTurned = ({ canvasSize, document, viewport }: WorkspaceSliceState, compareEffectsEnabled: boolean) => ({ compareEffectsEnabled,
    compareEffectsSplit: compareEffectsEnabled && viewport && canvasSize ? effectComparisonSplitOnScreen(document, viewport, canvasSize) : DEFAULT_EFFECT_COMPARISON_SPLIT });

  const slice: WorkspaceSlice = {
    cloneSource: null,
    setCloneSource: (cloneSource) => {
      if (cloneSource) {
        cloneSourcesByDocument.delete(cloneSource.documentId);
        cloneSourcesByDocument.set(cloneSource.documentId, cloneSource);
        if (cloneSourcesByDocument.size > MAX_REMEMBERED_CLONE_SOURCES) {
          const oldest = cloneSourcesByDocument.keys().next().value;
          if (oldest !== undefined) cloneSourcesByDocument.delete(oldest);
        }
      } else {
        const currentId = ports.get().cloneSource?.documentId;
        if (currentId) cloneSourcesByDocument.delete(currentId);
      }
      set({ cloneSource });
    },
    workspacePatchForDocument: (document, state = ports.get()) => {
      const remembered = document?.id ? cloneSourcesByDocument.get(document.id) ?? null : null;
      return {
        ...(state.cloneSource !== remembered ? { cloneSource: remembered } : {}),
        ...automaticBrushPatch(state, document),
      };
    },
    ...loadColorPreferences(),
    activeTool: 'move', appearance: loadAppearance(), experienceMode: loadExperienceMode(), maskForegroundWhite: false, maskGrays: NO_MASK_GRAYS, recentColors: loadRecentColors(), savedColors: loadSavedColors(), savedPaletteUndo: null, toolOptions: DEFAULT_TOOL_OPTIONS, brushSizeAutomatic: true, textFontSizeAutomatic: true, activeEssentialPanel: panelDockLayout.activeEssentialPanel, collapsedPanels: { ...panelDockLayout.collapsedPanels }, panelOrder: panelDockLayout.panelOrder, hiddenPanels: panelDockLayout.hiddenPanels, panelDockFocusRequest: null, panelDockFocusGeneration: 0, panelWidth: loadPanelDockWidth(), showRulers: canvasViewPreferences.showRulers, showGuides: true, showAnnotations: true, snapToGuides: true, showPixelGrid: canvasViewPreferences.showPixelGrid, showPanels: panelDockLayout.showPanels, showPerfHud: false, zenMode: false, hubOpen: true, compareEffectsEnabled: false, compareEffectsSplit: 0.5, compareEffectsPeek: false, effectSoloTarget: null,
    setActiveTool: (activeTool) => set((state) => ({
      activeTool,
      ...(activeTool === 'text' && state.textFontSizeAutomatic && state.document
        ? { toolOptions: { ...state.toolOptions, textFontSize: startingTextFontSize(state.document.width, state.document.height) } }
        : automaticBrushPatch(state, state.document, activeTool)),
    })),
    setAppearanceTheme: (theme) => set((state) => { if (state.appearance.theme === theme) return {}; const appearance = { ...state.appearance, theme }; saveAppearance(appearance); applyAppearance(appearance); return { appearance }; }),
    toggleAppearanceTheme: () => set((state) => { const appearance = { ...state.appearance, theme: resolveThemeMode(state.appearance.theme) === 'light' ? 'dark' : 'light' } as AppearanceState; saveAppearance(appearance); applyAppearance(appearance); return { appearance }; }),
    setExperienceMode: (experienceMode) => set((state) => { if (state.experienceMode === experienceMode) return {}; saveExperienceMode(experienceMode); applyExperienceMode(experienceMode); return { experienceMode }; }),
    toggleExperienceMode: () => set((state) => { const experienceMode = nextExperienceMode(state.experienceMode); saveExperienceMode(experienceMode); applyExperienceMode(experienceMode); return { experienceMode }; }),
    setForegroundColor: (color, publishRecent = true, scope) => setColor('foregroundColor', color, publishRecent, scope),
    setBackgroundColor: (color, publishRecent = true, scope) => setColor('backgroundColor', color, publishRecent, scope),
    publishRecentColor: (color) => { assertWorkspaceMutationAllowed(); set((state) => { const normalized = normalizeHexColor(color); return normalized ? { recentColors: recentColorsWith(state.recentColors, normalized) } : {}; }); },
    clearRecentColors: () => { assertWorkspaceMutationAllowed(); set((state) => state.recentColors.length ? { recentColors: [] } : {}); },
    addSavedColor: (color) => changeSavedPalette((before) => savedColorsWith(before, color)),
    addSavedColors: (colors) => changeSavedPalette((before) => savedColorsWithMany(before, colors)),
    clearSavedColors: () => changeSavedPalette(() => []),
    deleteSavedColor: (color) => changeSavedPalette((before) => savedColorsWithout(before, color)),
    moveSavedColor: (color, index) => changeSavedPalette((before) => savedColorsMoved(before, color, index)),
    sortSavedColorsByHue: () => changeSavedPalette(sortSavedColorsByHue),
    undoSavedPaletteChange: () => {
      const previous = ports.get().savedPaletteUndo;
      if (!previous) return false;
      try {
        persistSavedColors(previous);
      } catch {
        // The in-memory palette remains reversible when durable storage rejects this write.
      }
      set({ savedColors: previous, savedPaletteUndo: null });
      return true;
    },
    swapColors: () => { assertWorkspaceMutationAllowed(); set((state) => maskPaintActive(state) ? { maskForegroundWhite: !state.maskForegroundWhite, maskGrays: { foreground: state.maskGrays.background, background: state.maskGrays.foreground } } : { foregroundColor: state.backgroundColor, backgroundColor: state.foregroundColor }); },
    resetColors: (scope) => {
      assertWorkspaceMutationAllowed();
      set((state) => {
        if (scope === 'preference') persistColorPreferences(DEFAULT_COLORS);
        else if (maskPaintActive(state)) return { maskForegroundWhite: state.quickMaskActive === true, maskGrays: NO_MASK_GRAYS };
        return DEFAULT_COLORS;
      });
    },
    updateToolOptions: (options, meta) => set((state) => ({
      toolOptions: toolOptionsChange(state.toolOptions, options) ? { ...state.toolOptions, ...options } : state.toolOptions,
      ...(options.textFontSize !== undefined && options.textFontSize !== state.toolOptions.textFontSize ? { textFontSizeAutomatic: false } : {}),
      ...(meta?.automaticBrushSize !== undefined
        ? { brushSizeAutomatic: meta.automaticBrushSize }
        : options.brushSize !== undefined && options.brushSize !== state.toolOptions.brushSize
          ? { brushSizeAutomatic: false }
          : {}),
    })),
    setActiveEssentialPanel: (activeEssentialPanel) => set((state) => { if (activeEssentialPanel === state.activeEssentialPanel) return {}; return panelLayoutChange(state, { activeEssentialPanel }); }),
    setAllPanelsCollapsed: (collapsed) => set((state) => { if (state.experienceMode === 'essentials') return {}; const collapsedPanels = { ...state.collapsedPanels, ...panelsCollapsedState(state.experienceMode, collapsed) }; for (const id of state.hiddenPanels) if (id !== 'automation') collapsedPanels[id] = true; return panelLayoutChange(state, { collapsedPanels }); }),
    focusPanel: (panel) => set((state) => { if (state.experienceMode === 'essentials') { if (!isEssentialPanelDockPanelId(panel) || panel === state.activeEssentialPanel) return {}; return panelLayoutChange(state, { activeEssentialPanel: panel }); } const visible = visiblePanelDockPanelIds(state.experienceMode); if (!visible.includes(panel)) return {}; const collapsedPanels = { ...state.collapsedPanels }; for (const id of visible) collapsedPanels[id] = id !== panel; return panelLayoutChange(state, { collapsedPanels }); }),
    requestPanelDockFocus: (panel, target) => set((state) => {
      if (!visiblePanelDockPanelIds(state.experienceMode).includes(panel)) return {};
      const generation = state.panelDockFocusGeneration + 1;
      return {
        panelDockFocusGeneration: generation,
        panelDockFocusRequest: { generation, panel, ...(target ? { target } : {}) },
      };
    }),
    acknowledgePanelDockFocus: (generation) => set((state) => (
      state.panelDockFocusRequest?.generation === generation
        ? { panelDockFocusRequest: null }
        : {}
    )),
    setPanelWidth: (width) => set((state) => { const panelWidth = clampPanelDockWidth(width); if (panelWidth === state.panelWidth) return {}; persistPanelDockWidth(panelWidth); return { panelWidth }; }),
    togglePanel: (panel) => set((state) => { if (!visiblePanelDockPanelIds(state.experienceMode).includes(panel)) return {}; if (state.experienceMode === 'essentials') { if (!isEssentialPanelDockPanelId(panel) || panel === state.activeEssentialPanel) return {}; return panelLayoutChange(state, { activeEssentialPanel: panel }); } const collapsedPanels = { ...state.collapsedPanels, [panel]: !state.collapsedPanels[panel] }; return panelLayoutChange(state, { collapsedPanels }); }),
    movePanel: (panel, beside, side) => set((state) => { const panelOrder = movedPanelOrder(state.panelOrder, panel, beside, side); return panelOrder === state.panelOrder ? {} : panelLayoutChange(state, { panelOrder }); }),
    hidePanel: (panel) => set((state) => state.hiddenPanels.includes(panel) ? {} : panelLayoutChange(state, {
      hiddenPanels: [...state.hiddenPanels, panel],
      ...(panel === 'automation' ? {} : { collapsedPanels: { ...state.collapsedPanels, [panel]: true } }),
    })),
    showPanel: (panel) => set((state) => !state.hiddenPanels.includes(panel) ? {} : panelLayoutChange(state, {
      hiddenPanels: state.hiddenPanels.filter((id) => id !== panel),
      ...(panel === 'automation' ? {} : { collapsedPanels: { ...state.collapsedPanels, [panel]: false } }),
    })),
    resetPanels: () => {
      const { collapsedPanels, panelOrder, hiddenPanels } = DEFAULT_PANEL_DOCK_LAYOUT;
      set((state) => panelLayoutChange(state, { collapsedPanels: { ...collapsedPanels }, panelOrder, hiddenPanels }));
      resetPanelDockAuxiliaryPrefs();
    },
    toggleRulers: () => set((state) => { const showRulers = !state.showRulers; persistCanvasViewPreferences({ showRulers, showPixelGrid: state.showPixelGrid }); return { showRulers }; }), toggleGuides: () => set((state) => ({ showGuides: !state.showGuides })), toggleAnnotations: () => set((state) => ({ showAnnotations: !state.showAnnotations })), toggleGuideSnapping: () => set((state) => ({ snapToGuides: !state.snapToGuides })), togglePixelGrid: () => set((state) => { const showPixelGrid = !state.showPixelGrid; persistCanvasViewPreferences({ showRulers: state.showRulers, showPixelGrid }); return { showPixelGrid }; }),
    togglePanels: () => set((state) => { const showPanels = !state.showPanels; return panelLayoutChange(state, { showPanels }); }), togglePerfHud: () => set((state) => ({ showPerfHud: !state.showPerfHud })), toggleZenMode: () => set((state) => ({ zenMode: !state.zenMode })), setZenMode: (zenMode) => set({ zenMode }),
    setHubOpen: (hubOpen) => { assertWorkspaceMutationAllowed(); set((state) => !hubOpen && state.document === null ? {} : { hubOpen }); },
    leaveHubForAsk: () => { assertWorkspaceMutationAllowed(); set({ hubOpen: false }); },
    setCompareEffectsEnabled: (compareEffectsEnabled) => { assertWorkspaceMutationAllowed(); set((state) => compareEffectsEnabled === state.compareEffectsEnabled || (compareEffectsEnabled && !effectComparisonSummary(state.document).available) ? {} : comparisonTurned(state, compareEffectsEnabled)); },
    toggleCompareEffects: () => { assertWorkspaceMutationAllowed(); set((state) => state.compareEffectsEnabled ? comparisonTurned(state, false) : effectComparisonSummary(state.document).available ? comparisonTurned(state, true) : {}); },
    setCompareEffectsSplit: (split) => { assertWorkspaceMutationAllowed(); set((state) => { if (!state.compareEffectsEnabled || !effectComparisonSummary(state.document).available) return {}; const compareEffectsSplit = normalizeEffectComparisonSplit(split); return compareEffectsSplit === state.compareEffectsSplit ? {} : { compareEffectsSplit }; }); },
    setCompareEffectsPeek: (compareEffectsPeek) => { assertWorkspaceMutationAllowed(); set((state) => compareEffectsPeek === state.compareEffectsPeek || (compareEffectsPeek && !effectComparisonSummary(state.document).available) ? {} : { compareEffectsPeek }); },
    setEffectSoloTarget: (target) => { assertWorkspaceMutationAllowed(); set((state) => { if (!target) return state.effectSoloTarget === null ? {} : { effectSoloTarget: null }; if (state.effectSoloTarget?.documentId === target.documentId && state.effectSoloTarget.layerId === target.layerId && state.effectSoloTarget.nodeId === target.nodeId) return {}; return state.document && state.selectedEffectId === target.nodeId && effectSoloTargetAvailable(state.document, target) ? { effectSoloTarget: target } : {}; }); },
    resetWorkspace: () => { assertWorkspaceMutationAllowed(); set((state) => { const collapsedPanels = state.experienceMode === 'pro' ? { ...state.collapsedPanels } : state.collapsedPanels; const activeEssentialPanel = state.experienceMode === 'essentials' ? DEFAULT_ACTIVE_ESSENTIAL_PANEL : state.activeEssentialPanel; if (state.experienceMode === 'pro') for (const panel of visiblePanelDockPanelIds(state.experienceMode)) collapsedPanels[panel] = DEFAULT_COLLAPSED_PANELS[panel]; persistPanelDockWidth(PANEL_DOCK_DEFAULT_WIDTH); const layout = panelLayoutChange(state, { activeEssentialPanel, collapsedPanels, showPanels: true, ...(state.experienceMode === 'pro' ? { panelOrder: DEFAULT_PANEL_DOCK_LAYOUT.panelOrder, hiddenPanels: DEFAULT_PANEL_DOCK_LAYOUT.hiddenPanels } : {}) }); persistCanvasViewPreferences({ showRulers: DEFAULT_SHOW_RULERS, showPixelGrid: false }); resetPanelDockAuxiliaryPrefs(); return { ...layout, panelWidth: PANEL_DOCK_DEFAULT_WIDTH, showRulers: DEFAULT_SHOW_RULERS, showGuides: true, showAnnotations: true, snapToGuides: true, showPixelGrid: false, showPerfHud: false, zenMode: false, compareEffectsEnabled: false, compareEffectsSplit: 0.5, compareEffectsPeek: false, effectSoloTarget: null }; }); },
  };
  registerRecentColorBridge({
    read: () => ports.get().recentColors ?? [],
    readPalette: () => ports.get().savedColors ?? [],
    publish: (hex) => {
      const state = ports.get();
      if (maskPaintActive(state) || state.recentColors?.[0] === hex) return;
      slice.publishRecentColor(hex);
    },
  });
  return slice;
}
