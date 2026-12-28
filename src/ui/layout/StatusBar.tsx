import { openedPhotoOf } from '@/lib/effect/openedPhoto';
import * as Popover from '@radix-ui/react-popover';
import { DialogWait } from '@/ui/primitives/Waiting';
import { Component, Suspense, useId, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Check, CircleHelp, EyeOff, SquareDashed, type LucideIcon } from 'lucide-react';

import {
  useEditorStore,
} from '@/state/editorStore';
import { useCanvasPointer } from '@/state/canvasPointerStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useHistoryBrushRefusal, useHistoryBrushStepName } from '@/state/historyBrushStore';
import { useLibraryStore } from '@/state/libraryStore';
import { documentSaveStatusMeta } from '@/lib/document/documentStatusCopy';
import { useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { activeLayerOf } from '@/model/Layer';
import {
  statusBarColorPipelineMeta,
  statusBarEffectComparisonMeta,
  statusBarPickerMeta,
  statusBarSelectionMeta,
  statusBarTargetMeta,
  type PickerStatusBarMeta,
  type StatusBarMeta,
} from '@/lib/shell/statusBar';
import { cloneSourcePoint } from '@/lib/shell/cloneSource';
import { maskHintState, statusHintMeta } from '@/lib/shell/statusHintText';
import { SHORTCUTS, shortcutDisplayLabel, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { photoFrameHolding, photoInFrame } from '@/lib/layer/photoFrame';
import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { statusBarFieldClass } from '@/lib/shell/toolOptionControls';
import { Dialog, Tooltip } from '@/ui/primitives';
import { DoorMark } from '@/ui/primitives/DoorMark';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { formatZoomPercent } from '@/lib/shell/viewportZoom';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { dimensionText } from '@/lib/shell/copyFormat';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { projectSavePresentationText, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { PROJECT_SAVE_DETAILS_COPY as SAVE_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';
import { rememberDialogOpener, useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { retryableSurface } from './LazySurfaceBoundary';
import { PhotoOnItsWay } from './PhotoOnItsWay';
import { leadingGesture, type ToolGestureContext } from './toolGestures';
import { useReadyShapeArm } from './readyShapeArm';
import { useAskAreaHint } from './askAreaHint';
import { toggleSelectionEdges, useSelectionEdgesHidden } from '@/lib/shell/selectionEdges';
import { useDetachedShapeFrame } from '@/ui/canvas/madeFrame';
import { useTransformRotating } from '@/ui/canvas/transformRotating';
import { useTransformSelectionOpen } from '@/ui/canvas/transformSelectionState';
import { useChangeWordsPhase } from '@/ui/canvas/changeWordsState';
import { isSteadyEnabled } from '@/ui/canvas/hand/steadyOptions';
import { useFindCablesOpen, useFindSpecksOpen } from '@/ui/canvas/findSpecksState';
import type { ToolId } from '@/model/EditorValueTypes';

const loadPopovers = () => import('./StatusPopovers');
const ToolGesturesCard = retryableSurface(async () => ({ default: (await loadPopovers()).ToolGesturesCard }), 'Gestures', 'inline', false);
const DocumentFactsCard = retryableSurface(async () => ({ default: (await loadPopovers()).DocumentFactsCard }), 'Photo facts', 'inline', false);
// The chunk is the one the menu bar warms at idle, so this opens as fast as Image > Image Size does.
const ImageSizeDialog = retryableSurface(async () => ({ default: (await import('@/ui/dialogs/menuBarDialogs')).SizeOnlyDialog }), 'Image Size', 'dialog', { widthClass: 'w-[min(480px,calc(100vw-24px))]', rows: 5 });

/** Something in the bar that can be pressed. The negative margin lines its words up with the plain ones. */
const BAR_BUTTON = 'btn btn-ghost focus-ring mo-press inline-flex h-5 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-inner px-1.5 text-[11px] text-secondary hover:bg-button-fill hover:text-primary aria-expanded:bg-button-fill aria-expanded:text-primary';
const BAR_CLASS = 'graphite-status numeric h-statusbar min-w-0 items-center overflow-hidden border-t border-strong bg-app px-1.5 text-[11px] text-muted';
const CARD_CLASS = 'z-dialog max-h-[var(--radix-popover-content-available-height)] overflow-y-auto rounded-floating border border-hairline bg-elevated p-3 text-primary shadow-floating outline-none focus-visible:!outline-none data-[state=closed]:animate-pop-out data-[state=open]:animate-pop-in';

const loadProjectSaveDetails = async () => ({
  default: (await import('@/ui/dialogs/ProjectSaveDetailsDialog')).ProjectSaveDetailsDialog,
});

function SaveDetailsLoadNotice({ onClose, onRetry }: { onClose: () => void; onRetry: () => void }) {
  return <Dialog open={true} onOpenChange={(open) => { if (!open) onClose(); }} title={SAVE_COPY.title}>
    <p role="alert" className="text-[12px] leading-5 text-primary">{SAVE_COPY.loadFailure}</p>
    <div className="mt-4 flex justify-end gap-2">
      <button type="button" className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={onRetry}>
        {LAZY_SURFACE_COPY.retry}
      </button>
      <button type="button" className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={onClose}>
        {SAVE_COPY.close}
      </button>
    </div>
  </Dialog>;
}

/**
 * Save Details is first-use (`document-close-review-lazy/`, not install-precached), so a recognized
 * lazy-load failure offers Retry and Close; application faults propagate.
 */
class SaveDetailsLoadBoundary extends Component<{ children: ReactNode; onClose: () => void; onRetry: () => void }, { failed: boolean; error: unknown }> {
  state = { failed: false, error: null as unknown };
  static getDerivedStateFromError(error: unknown) { return { failed: true, error }; }
  private retry = () => {
    this.props.onRetry();
    this.setState({ failed: false, error: null });
  };
  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return <SaveDetailsLoadNotice onClose={this.props.onClose} onRetry={this.retry} />;
  }
}

function SaveDetailsEntry({ meta, savedProjectName, linked }: {
  meta: StatusBarMeta; savedProjectName: string | null; linked: boolean;
}) {
  // The next step, saving, shows itself: unsaved changes read in full-strength text behind the tab's own small door.
  // On a photo that was only opened there is nothing to lose yet: its door is grey.
  const unsaved = meta.label === 'Unsaved changes';
  const saved = meta.label.startsWith('Saved');
  // Its own view subscription: the active tab can change without an editor-store change.
  const actions = useCanvasActionsView();
  const [visit, setVisit] = useState<Readonly<ProjectSaveDestination> | null>(null);
  // A new visit owns a fresh lazy request; Retry discards a failed one (retryableLazy).
  const Details = useMemo(() => visit ? retryableLazy(loadProjectSaveDetails) : null, [visit]);
  const current = actions?.readProjectSaveDestination() ?? null;
  const currentVisit = visit !== null && current !== null && visit.tabId === current.tabId
    && visit.documentId === current.documentId && visit.documentEpoch === current.documentEpoch;
  // The stable host owns restoration across loading, Details, and Save Project As.
  useDialogFocusRestore(currentVisit);
  useLayoutEffect(() => { if (visit && !currentVisit) setVisit(null); }, [currentVisit, visit]);
  const close = () => setVisit(null);
  return <>
    <Tooltip content={meta.tooltip} side="top">
      <button type="button" className={BAR_BUTTON + ' max-w-[260px]' + (unsaved ? ' !text-primary' : '')}
        aria-label={meta.ariaLabel + ' ' + (linked ? SAVE_COPY.projectEntry : SAVE_COPY.entry)} aria-haspopup="dialog" aria-expanded={currentVisit}
        aria-disabled={!actions} onClick={(event) => {
          const destination = actions?.readProjectSaveDestination();
          if (destination && destination.kind !== 'no-document') {
            rememberDialogOpener(null);
            event.currentTarget.focus({ preventScroll: true });
            setVisit(destination);
          }
        }}>
        {saved ? <Check aria-hidden="true" className="h-3 w-3 shrink-0" />
          : unsaved ? <DoorMark className="shrink-0" />
            : meta.label === 'Not saved yet' ? <DoorMark className="shrink-0 [--door:currentColor]" />
              : <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full border border-current" />}
        <span aria-hidden="true" className="truncate">{meta.label}</span>
      </button>
    </Tooltip>
    {currentVisit && visit && Details ? <SaveDetailsLoadBoundary onClose={close} onRetry={() => Details.retry()}>
      <Suspense fallback={<DialogWait name={SAVE_COPY.title} shape={{ widthClass: 'w-[min(460px,calc(100vw-32px))]', rows: 4 }} onClose={close} />}>
        <Details visit={visit} onClose={close} savepointLabel={projectSavePresentationText(meta.tooltip)} savedProjectName={savedProjectName} />
      </Suspense>
    </SaveDetailsLoadBoundary> : null}
  </>;
}

/**
 * Every status readout that is not a button renders through here, and every one of
 * them states a full sentence beside an abbreviated readout (the selection
 * field's, for one, gives its bounds and its share of the canvas).
 *
 * That sentence must never be an `aria-label` on a bare `<span>`. A span with
 * no role maps to `role=generic`, where ARIA 1.2 PROHIBITS naming: the browser
 * discards the label and exposes the element unnamed, so the app's densest
 * readout surface would say nothing at all. jsdom does not implement the
 * prohibition, so an assertion written here passes while the browser drops the
 * name.
 *
 * The pattern used here instead: hide the
 * abbreviation from assistive technology and put the sentence beside it as
 * content, which no role prohibits. The visible text is unchanged.
 *
 * `relative` on the host is load-bearing, not decoration. `sr-only` is
 * `position: absolute`, and a static ancestor is not a containing block — so
 * without it the full sentence is laid out at its static position, escapes the
 * `truncate` ancestor's `overflow: hidden` entirely, and pushes the DOCUMENT's
 * scroll width past the viewport: 1135 px against 1024 px with the transform
 * tool's hint active, which is the `hOverflow` the census counted on both Ask
 * surfaces at `tablet1024touch`. Positioning the
 * host makes it the containing block, so its own clipping applies and the
 * invisible sentence stops widening the page.
 *
 * `icon` names what a bare value is ("128 MB" is memory, not file size). It is
 * decoration only: aria-hidden, and the spoken sentence and tooltip are unchanged.
 */
function StatusValue({ className, icon: Icon, meta }: { className?: string; icon?: LucideIcon; meta: StatusBarMeta }) {
  const descriptionId = useId();
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span aria-describedby={descriptionId} className={'relative ' + (className ?? 'truncate text-secondary')}>
        {Icon ? <Icon aria-hidden="true" className="mr-1 inline-block shrink-0 align-[-2px]" size={12} /> : null}
        <span aria-hidden="true">{meta.label}</span>
        <span className="sr-only" id={descriptionId}>{meta.ariaLabel}</span>
      </span>
    </Tooltip>
  );
}

function PickerStatusValue({ meta }: { meta: PickerStatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span className="relative flex min-w-0 items-center gap-1.5">
        {meta.swatchHex ? (
          <span
            aria-hidden="true"
            className="h-3 w-3 shrink-0 rounded-sm border border-border"
            style={{ backgroundColor: meta.swatchHex }}
          />
        ) : null}
        <span aria-hidden="true" className="truncate text-secondary">{meta.label}</span>
        <span className="sr-only">{meta.ariaLabel}</span>
      </span>
    </Tooltip>
  );
}

/** The photo's color depth, and the door to every other fact about it. */
function DocumentFactsButton({ colorSettings, onImageSize }: { colorSettings: Parameters<typeof statusBarColorPipelineMeta>[0]; onImageSize: () => void }) {
  const [open, setOpen] = useState(false);
  // The precision is republished with every tab summary; reading it here keeps that commit to this one button.
  const precision = useCanvasActionsView()?.renderPrecision ?? null;
  const label = precision === null ? 'RGB' : precision === 'uint8' ? 'RGB 8-bit' : 'RGB 16-bit';
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Tooltip content={open ? null : 'About this photo'} side="top">
        <Popover.Trigger asChild>
          <button aria-label={statusBarColorPipelineMeta(colorSettings, precision).ariaLabel + '. About this photo'} className={BAR_BUTTON}
            data-status-facts="" onPointerEnter={() => void loadPopovers().catch(() => undefined)} type="button">{label}</button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content align="end" aria-label="About this photo" className={CARD_CLASS + ' w-[300px]'} collisionPadding={8} side="top" sideOffset={6}>
          <DocumentFactsCard onImageSize={() => { setOpen(false); onImageSize(); }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ToolGesturesButton({ context, tool }: { context: ToolGestureContext; tool: ToolId }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root onOpenChange={setOpen} open={open}>
      <Tooltip content={open ? null : 'More for this tool'} side="top">
        <Popover.Trigger asChild>
          <button aria-label="More gestures for this tool" className={BAR_BUTTON + ' w-5 justify-center !px-0 !text-muted hover:!text-primary aria-expanded:!text-primary'}
            data-status-gestures="" onPointerEnter={() => void loadPopovers().catch(() => undefined)} type="button">
            <CircleHelp aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        </Popover.Trigger>
      </Tooltip>
      <Popover.Portal>
        <Popover.Content align="center" aria-label="Gestures for this tool" className={CARD_CLASS + ' min-w-[260px] max-w-[360px]'} collisionPadding={8} side="top" sideOffset={6}>
          <ToolGesturesCard context={context} tool={tool} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Its own subscription: a wheel zoom changes the figure on every step, and the rest of the bar has no part in it. */
function ZoomStatusButton() {
  const zoom = useEditorStore((state) => state.viewport.zoom);
  const percent = formatZoomPercent(zoom) + '%';
  const actual = Math.abs(zoom - 1) < 0.005;
  return (
    <Tooltip content={actual ? 'Fit the photo in the window' : 'See it at 100%'} shortcut={actual ? SHORTCUTS.fit : SHORTCUTS.actualSize} side="top">
      <button aria-label={'Zoom ' + percent + '. ' + (actual ? 'Fit the photo in the window' : 'See it at 100%')}
        className={BAR_BUTTON + ' min-w-[44px] justify-center'} data-status-zoom="" type="button"
        onClick={() => glideViewportChange(useEditorStore.getState, () => {
          const state = useEditorStore.getState();
          if (actual) state.fitToWindow(); else state.actualSize();
        })}>{percent}</button>
    </Tooltip>
  );
}

function StatusBarCursorField() {
  // Cursor coordinates change on every pointermove; isolating the subscription
  // here prevents the whole status bar from re-deriving memory and layer copy.
  const cursor = useCanvasPointer();
  return (
    <span className={statusBarFieldClass('cursor') + ' min-w-[100px] px-1.5 text-right' + (cursor ? '' : ' invisible')}>
      {cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}
    </span>
  );
}

const PASTE_SHORTCUT = shortcutDisplayLabel('Cmd+V');

/**
 * Inserts the viewer's keyboard shortcuts into the shared no-document hint from
 * `statusHints.ts`, keeping one source sentence so the empty bar cannot drift.
 */
function noDocumentHintWithShortcuts(baseHint: string): string {
  const open = shortcutGlyphLabel(SHORTCUTS.open);
  const paste = shortcutGlyphLabel(PASTE_SHORTCUT);
  const create = shortcutGlyphLabel(SHORTCUTS.newDocument);
  return baseHint
    .replace(/\bOpen\b/, `Open (${open})`)
    .replace(/\bpaste\b/, `paste (${paste})`)
    .replace(/\bcreate\b/, `create (${create})`);
}

/**
 * Three segments: is my work safe, what can my hand do, what is this photo. The outer columns share the free width, so
 * the hint sits in the middle of the window and gives way first; a fact is never cut, only hidden by its rank
 * (`statusBarFieldClass`). Anything that needs a sentence is behind the "?" or the color button.
 */
export function StatusBar() {
  const experienceMode = useEditorStore((state) => state.experienceMode);
  // Nothing in the bar shows an effect's parameter values or opacity, so a slider drag
  // (transient preview ticks) does not re-render it; commit and cancel do, once.
  const document = useDocumentExceptEffectPreview();
  const dirty = useEditorStore((state) => state.dirty);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const savedProjectDestination = useEditorStore((state) => state.savedProjectDestination);
  const activeTool = useEditorStore((state) => state.activeTool);
  const activeEditTarget = useEditorStore((state) => state.activeEditTarget);
  const toolOptions = useEditorStore((state) => state.toolOptions);
  const lastPickedColor = useEditorStore((state) => state.lastPickedColor);
  const foregroundColor = useEditorStore((state) => state.foregroundColor);
  const backgroundColor = useEditorStore((state) => state.backgroundColor);
  const quickMaskActive = useEditorStore((state) => state.quickMaskActive);
  const compareEffectsEnabled = useEditorStore((state) => state.compareEffectsEnabled);
  const compareEffectsSplit = useEditorStore((state) => state.compareEffectsSplit);
  const compareEffectsPeek = useEditorStore((state) => state.compareEffectsPeek);
  const activeLayer = activeLayerOf(document);
  const selectedLayerIds = useEditorStore((state) => state.selectedLayerIds);
  const selection = document?.selection;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hasSelection = Boolean(selection?.bounds);
  const outlineHidden = useSelectionEdgesHidden(selection);
  const effectComparisonMeta = statusBarEffectComparisonMeta(
    compareEffectsEnabled,
    compareEffectsSplit,
    compareEffectsPeek,
    document !== null && openedPhotoOf(document.id) !== null,
  );
  const linkedProjectId = useProjectDocumentLinkStore(() => document ? getProjectDocumentLink(document.id)?.projectId ?? null : null);
  const linkedProject = useLibraryStore((state) => linkedProjectId ? state.projects.find((entry) => entry.id === linkedProjectId) ?? null : null);
  // Unlinked photos too: a first save says so before its project exists.
  useProjectCollectionSaveStore((state) => state.epoch);
  const projectCollectionStatus = resolveProjectCollectionSaveStatus(document, linkedProject ? [linkedProject] : []);
  const saveStatusMeta = documentSaveStatusMeta(document, dirty, savedProjectName, savedProjectDestination, projectCollectionStatus, savesGoStraightToDownloads());
  const transformMode = useEditorStore((state) => state.toolOptions.transformMode);
  const retouchSourceSet = useEditorStore((state) => cloneSourcePoint(state.cloneSource, state.document?.id) !== null);
  // An armed Ask Point or Brush has its one hint in the tool options bar, so the
  // status bar says nothing here rather than repeat it or describe a tool the canvas is not using.
  const askAreaArmed = useAskAreaHint().askAreaToolMode !== 'idle';
  const transformRotating = useTransformRotating((state) => state.rotating);
  const readyShapeArmed = useReadyShapeArm((state) => state.armed !== null);
  const actions = useCanvasActionsView();
  const [imageSizeAsked, setImageSizeAsked] = useState(false);
  const [imageSizeOpen, setImageSizeOpen] = useState(false);
  const openImageSize = () => { setImageSizeAsked(true); setImageSizeOpen(true); };
  const detachedShape = useDetachedShapeFrame();
  const shapeDetached = activeTool === 'shape' && activeLayer != null && detachedShape?.layerId === activeLayer.id;
  const pressRefusal = toolPressRefusal({
    document, activeEditTarget, quickMaskActive, cloneSourceArmed: Boolean(toolOptions.cloneSourceArmed), selectedLayerIds, historyRefusal: useHistoryBrushRefusal(),
  });
  const frame = document && activeTool === 'move' ? photoFrameHolding(document.layers, activeLayer) : null;
  const framedPhoto = document !== null && frame !== null && photoInFrame(document.layers, frame) !== null;
  const hintMeta = statusHintMeta(activeTool, {
    transformMode,
    transformsSet: layerSetTarget(document, activeLayer?.id, selectedLayerIds) !== null,
    photoInFrame: framedPhoto,
    transformRotating,
    transformingSelection: useTransformSelectionOpen(),
    findingSpecks: useFindSpecksOpen(),
    findingCables: useFindCablesOpen(),
    changingWords: useChangeWordsPhase(),
    lassoMode: toolOptions.lassoMode,
    steady: isSteadyEnabled(activeTool, toolOptions),
    paintBlendMode: toolOptions.paintBlendMode,
    marqueeStyle: toolOptions.marqueeStyle,
    selectionMode: toolOptions.selectionMode,
    healSampled: toolOptions.healAutomatic === false,
    retouchSourceSet,
    historyStep: useHistoryBrushStepName(document?.id),
    activeLayer: document && activeLayer ? { locked: layerHasLockedAncestry(document, activeLayer), transparencyLocked: activeLayer.transparencyLocked, type: activeLayer.type, vector: Boolean(activeLayer.vector) && !shapeDetached, text: Boolean(activeLayer.text) } : null,
    editingMask,
    maskState: maskHintState(activeLayer),
    hasDocument: document !== null,
    hasSelection,
    quickMaskActive,
    pressRefusal,
  });

  if (!document) {
    return (
      <footer
        aria-label="Editor status"
        className={BAR_CLASS + ' flex gap-2 !px-3'}
        data-document-state="empty"
        data-experience-mode={experienceMode}
      >
        <span className="shrink-0 font-medium text-secondary">No document</span>
        <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
        <span className="min-w-0 flex-1 truncate text-muted">
          {noDocumentHintWithShortcuts(hintMeta.label)}
        </span>
      </footer>
    );
  }

  const pro = experienceMode !== 'essentials';
  // Said whole: a refusal, and quick mask, whose last words are the way out of it.
  const whole = quickMaskActive || hintMeta.label === (pressRefusal(activeTool) ?? '') + '.';
  const hint = { ...hintMeta, label: whole ? hintMeta.label.replace(/\.$/, '') : leadingGesture(hintMeta.label) };
  const size = dimensionText(document.width, document.height);
  const selected = selection?.bounds ? { ...statusBarSelectionMeta(selection), label: dimensionText(selection.bounds.w, selection.bounds.h) } : null;
  return (
    <>
      <footer
        aria-label="Editor status"
        className={BAR_CLASS + ' relative grid grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] gap-3'}
        data-document-state="ready"
        data-experience-mode={pro ? 'pro' : 'essentials'}
      >
        <PhotoOnItsWay place="status" />
        <div className="flex min-w-0 items-center gap-1.5">
          <SaveDetailsEntry meta={saveStatusMeta} savedProjectName={savedProjectName} linked={projectCollectionStatus !== null} />
          <AutosaveProtectionIndicator />
          {/* Painting pixels is the ordinary case and goes unsaid; a mask is where a stroke does something else. */}
          {quickMaskActive || editingMask ? (
            <span className={statusBarFieldClass('target')}><StatusValue className="text-primary" icon={SquareDashed} meta={statusBarTargetMeta(activeLayer, editingMask, quickMaskActive)} /></span>
          ) : null}
          {effectComparisonMeta ? (
            <span className={statusBarFieldClass('effect-comparison')}><StatusValue className="text-accent-hover" meta={effectComparisonMeta} /></span>
          ) : null}
        </div>
        <div className="flex min-w-0 items-center gap-0.5">
          {askAreaArmed ? null : <>
            <span className={statusBarFieldClass('hint') + ' min-w-0 items-center'}><StatusValue className="truncate text-secondary" meta={hint} /></span>
            <ToolGesturesButton tool={activeTool} context={{
              hasSelection, lassoMode: toolOptions.lassoMode, steady: isSteadyEnabled(activeTool, toolOptions), transformMode, healSampled: toolOptions.healAutomatic === false, readyShapeArmed,
            }} />
          </>}
        </div>
        <div className="flex min-w-0 items-center justify-end">
          {/* The one readout that changes under the pointer leads, so what it leaves empty off the photo is the row's own space. */}
          {pro ? <StatusBarCursorField /> : null}
          {pro && activeTool === 'picker' ? (
            <span className={statusBarFieldClass('picker') + ' max-w-[320px] items-center px-1.5'}>
              <PickerStatusValue meta={statusBarPickerMeta(lastPickedColor, toolOptions, { backgroundColor, foregroundColor })} />
            </span>
          ) : null}
          {selected ? <span className={statusBarFieldClass('selection') + ' px-1.5'}><StatusValue className="text-secondary" icon={SquareDashed} meta={selected} /></span> : null}
          {/* An edit that stops at an outline nobody can see reads as a fault, so this stays while it is hidden. */}
          {selection && hasSelection && outlineHidden ? (
            <Tooltip content="The selection is still in force. Show its outline" shortcut={SHORTCUTS.selectionEdges} side="top">
              <button aria-label="Selection outline hidden. Show it" className={BAR_BUTTON + ' !text-primary'} data-status-outline=""
                onClick={() => toggleSelectionEdges(selection, shortcutGlyphLabel(SHORTCUTS.selectionEdges))} type="button">
                <EyeOff aria-hidden="true" className="h-3 w-3 shrink-0" />Outline hidden
              </button>
            </Tooltip>
          ) : null}
          <Tooltip content="Image Size" shortcut={SHORTCUTS.imageSize} side="top">
            <button aria-haspopup="dialog" aria-label={'Image size: ' + size + '. Change it'} className={BAR_BUTTON} data-status-size="" onClick={openImageSize} type="button">{size}</button>
          </Tooltip>
          <ZoomStatusButton />
          {pro ? <DocumentFactsButton colorSettings={document.colorSettings} onImageSize={openImageSize} /> : null}
        </div>
      </footer>
      {imageSizeAsked ? <ImageSizeDialog kind="image" onOpenChange={setImageSizeOpen} onSubmit={(change) => actions?.scaleImage(change)} open={imageSizeOpen} /> : null}
    </>
  );
}
