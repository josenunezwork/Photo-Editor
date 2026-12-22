import { DialogWait } from '@/ui/primitives/Waiting';
import { Component, Suspense, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Layers, Move, SquareDashed, type LucideIcon } from 'lucide-react';
import { MemoryStick } from '@/ui/icons/moreIcons';
import { Brush } from '@/ui/icons/toolIcons';

import {
  useEditorStore,
} from '@/state/editorStore';
import { useCanvasPointer } from '@/state/canvasPointerStore';
import { useDocumentExceptEffectPreview } from '@/state/effectPreviewDocument';
import { useLibraryStore } from '@/state/libraryStore';
import { formatDpi } from '@/lib/document/documentStats';
import { documentMemoryStatusMeta, documentSaveStatusMeta, documentStructureStatusMeta } from '@/lib/document/documentStatusCopy';
import { useProjectCollectionSaveStore } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { getProjectDocumentLink, useProjectDocumentLinkStore } from '@/ui/projects/projectDocumentLinkState';
import { getLayerChildren } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import {
  statusBarColorPipelineMeta,
  statusBarEffectComparisonMeta,
  statusBarGeometryMeta,
  statusBarLayerMeta,
  statusBarPickerMeta,
  statusBarSelectionMeta,
  statusBarTargetMeta,
  type PickerStatusBarMeta,
  type StatusBarMeta,
} from '@/lib/shell/statusBar';
import { cloneSourcePoint } from '@/lib/shell/cloneSource';
import { maskHintState, toolHintStatusMeta } from '@/lib/shell/toolHintText';
import { SHORTCUTS, shortcutDisplayLabel, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';
import { layerSetTarget } from '@/lib/layer/layerSetTransform';
import { toolPressRefusal } from '@/ui/canvas/hooks/toolPressBlock';
import { paintToolStatusLabel, paintToolStatusText, statusBarFieldClass } from '@/lib/shell/toolStatus';
import { Dialog, Tooltip } from '@/ui/primitives';
import { LayerName } from '@/ui/primitives/LayerName';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useCanvasActionsView } from '@/ui/canvas/CanvasActionsContext';
import { savesGoStraightToDownloads } from '@/ui/canvas/hooks/projectSaveCopy';
import { arrowText, dimensionText } from '@/lib/shell/copyFormat';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { projectSavePresentationText, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { PROJECT_SAVE_DETAILS_COPY as SAVE_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';
import { rememberDialogOpener, useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';
import { useAskAreaHint } from './askAreaHint';
import { groupContentBounds } from '@/lib/layer/groupContentBounds';
import { useTransformRotating } from '@/ui/canvas/transformRotating';
import { useTransformSelectionOpen } from '@/ui/canvas/transformSelectionState';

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

function SaveDetailsEntry({ meta, className, savedProjectName, linked }: {
  meta: StatusBarMeta; className: string; savedProjectName: string | null; linked: boolean;
}) {
  // The next step, saving, shows itself: unsaved changes read in full-strength text behind the tab's own accent dot.
  const unsaved = meta.label === 'Unsaved changes';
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
      <button type="button" className={'focus-ring relative rounded px-1 transition-colors duration-150 ease-pro hover:bg-hover ' + (unsaved ? 'text-primary' : className)}
        aria-label={meta.ariaLabel + ' ' + (linked ? SAVE_COPY.projectEntry : SAVE_COPY.entry)} aria-haspopup="dialog" aria-expanded={currentVisit}
        aria-disabled={!actions} onClick={(event) => {
          const destination = actions?.readProjectSaveDestination();
          if (destination && destination.kind !== 'no-document') {
            rememberDialogOpener(null);
            event.currentTarget.focus({ preventScroll: true });
            setVisit(destination);
          }
        }}>
        {unsaved ? <span aria-hidden="true" className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-accent align-middle" /> : null}
        <span aria-hidden="true">{meta.label}</span>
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
 * The row carries no labels. The save state leads, the Hint follows as plain
 * Meta text, and the Pro facts after it are Meta values separated by middots
 * (E2-4): "Hint", "State:", "Mem:" and the rest named things the value already
 * says, and their full sentences stay in each value's tooltip and accessible
 * description. The dot is a pseudo-element on the field itself, so a field the
 * width rules hide takes its dot with it, and the least important fields (the
 * `statusBarFieldClass` ranks) drop first.
 */
const FACT_DOT = "before:mr-2 before:text-muted before:content-['·']";

/**
 * Every Pro and Essentials status field renders through here, and every one of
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
function StatusValue({ className, compactLabel, icon: Icon, meta }: { className?: string; compactLabel?: string; icon?: LucideIcon; meta: StatusBarMeta }) {
  const descriptionId = useId();
  const hostRef = useRef<HTMLSpanElement>(null);
  const fullLabelRef = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  const [fullWidth, setFullWidth] = useState<number>();
  useLayoutEffect(() => {
    const host = hostRef.current;
    const fullLabel = fullLabelRef.current;
    if (!compactLabel || !host || !fullLabel) return;
    const measure = () => {
      // `scrollWidth` drops the fraction, and a box a fraction too narrow cuts the label with an ellipsis.
      const width = Math.max(fullLabel.scrollWidth, Math.ceil(fullLabel.getBoundingClientRect().width));
      setFullWidth(width);
      setCompact(host.clientWidth > 0 && width > host.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(fullLabel);
    return () => observer.disconnect();
  }, [compactLabel, meta.label]);
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span aria-describedby={descriptionId} className={'relative ' + (className ?? 'truncate text-secondary')} ref={hostRef}
        style={compactLabel ? { width: fullWidth, minWidth: 0 } : undefined}>
        {compactLabel ? (
          <span aria-hidden="true" className="invisible absolute h-0 w-0 overflow-hidden">
            <span className="inline-block whitespace-nowrap" ref={fullLabelRef}>{meta.label}</span>
          </span>
        ) : null}
        {Icon ? <Icon aria-hidden="true" className="mr-1.5 inline-block shrink-0 align-[-2px]" size={14} /> : null}
        <span aria-hidden="true">{compact && compactLabel ? <LayerName name={compactLabel} /> : meta.label}</span>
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

/**
 * The renderer's precision arrives through the canvas actions view, which the canvas
 * re-publishes after its own commits (tab summaries). Reading it here keeps that second
 * commit to this one field instead of the whole bar.
 */
function StatusBarColorPipelineField({ colorSettings }: { colorSettings: Parameters<typeof statusBarColorPipelineMeta>[0] }) {
  const canvasActions = useCanvasActionsView();
  const meta = statusBarColorPipelineMeta(colorSettings, canvasActions?.renderPrecision ?? null);
  return <span className={statusBarFieldClass('color-pipeline') + ' ' + FACT_DOT}><StatusValue className="text-muted" meta={meta} /></span>;
}

function StatusBarCursorField() {
  // Cursor coordinates change on every pointermove; isolating the subscription
  // here prevents the whole status bar from re-deriving memory and layer copy.
  const cursor = useCanvasPointer();
  return (
    <span className={statusBarFieldClass('cursor') + ' min-w-[112px]' + (cursor ? '' : ' invisible') + ' ' + FACT_DOT}>
      {cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}
    </span>
  );
}

const PASTE_SHORTCUT = shortcutDisplayLabel('Cmd+V');

/**
 * Inserts the viewer's keyboard shortcuts into the shared no-document hint from
 * `toolHints.ts`, keeping one source sentence so the empty bar cannot drift.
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

function documentSizeStatusMeta(width: number, height: number): StatusBarMeta {
  const label = dimensionText(width, height);
  return {
    ariaLabel: 'Image size: ' + label,
    label,
    tooltip: 'Image size — change with ' + arrowText('Image', 'Image Size') + ' (' + shortcutGlyphLabel(SHORTCUTS.imageSize) + ')',
  };
}

function documentResolutionStatusMeta(dpi: number): StatusBarMeta {
  const label = formatDpi(dpi) + ' dpi';
  return {
    ariaLabel: 'Print resolution: ' + label,
    label,
    // Image → Image Size edits pixel dimensions only, not DPI; describe where DPI comes from rather than pointing there.
    tooltip: 'Print resolution — set when creating or opening the document; saved with exported files',
  };
}

export function StatusBar() {
  const experienceMode = useEditorStore((state) => state.experienceMode);
  // Nothing in the bar shows an effect's parameter values or opacity, so a slider drag
  // (transient preview ticks) does not re-render it; commit and cancel do, once.
  const document = useDocumentExceptEffectPreview();
  const dirty = useEditorStore((state) => state.dirty);
  const savedProjectName = useEditorStore((state) => state.savedProjectName);
  const savedProjectDestination = useEditorStore((state) => state.savedProjectDestination);
  const history = useEditorStore((state) => state.history);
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
  const activeGroupChildCount = document && activeLayer?.type === 'group'
    ? getLayerChildren(document, activeLayer.id).length
    : undefined;
  const selection = document?.selection;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hasSelection = Boolean(selection?.bounds);
  const layerMeta = statusBarLayerMeta(activeLayer, activeGroupChildCount);
  const targetMeta = statusBarTargetMeta(activeLayer, editingMask, quickMaskActive);
  const layerGeometryMeta = statusBarGeometryMeta(activeLayer, document && activeLayer?.type === 'group' ? groupContentBounds(document, activeLayer.id) : null);
  const selectionMeta = statusBarSelectionMeta(selection);
  const pickerMeta = statusBarPickerMeta(lastPickedColor, toolOptions, { backgroundColor, foregroundColor });
  const paintStatusText = paintToolStatusText(activeTool, toolOptions);
  const paintStatusLabel = paintToolStatusLabel(activeTool);
  const effectComparisonMeta = statusBarEffectComparisonMeta(
    compareEffectsEnabled,
    compareEffectsSplit,
    compareEffectsPeek,
  );
  const documentStructureMeta = documentStructureStatusMeta(document);
  const linkedProjectId = useProjectDocumentLinkStore(() => document ? getProjectDocumentLink(document.id)?.projectId ?? null : null);
  const linkedProject = useLibraryStore((state) => linkedProjectId ? state.projects.find((entry) => entry.id === linkedProjectId) ?? null : null);
  // Unlinked photos too: a first save says so before its project exists.
  useProjectCollectionSaveStore((state) => state.epoch);
  const projectCollectionStatus = resolveProjectCollectionSaveStatus(document, linkedProject ? [linkedProject] : []);
  const saveStatusMeta = documentSaveStatusMeta(document, dirty, savedProjectName, savedProjectDestination, projectCollectionStatus, savesGoStraightToDownloads());
  const memoryMeta = documentMemoryStatusMeta(document, history);
  const transformMode = useEditorStore((state) => state.toolOptions.transformMode);
  const retouchSourceSet = useEditorStore((state) => cloneSourcePoint(state.cloneSource, state.document?.id) !== null);
  // An armed Ask Point or Brush has its one hint in the tool options bar, so the
  // status bar says nothing here (the field keeps its place but drops its middot,
  // which would separate nothing) rather than repeat it or describe a tool the canvas is not using.
  const askAreaArmed = useAskAreaHint().askAreaToolMode !== 'idle';
  const transformRotating = useTransformRotating((state) => state.rotating);
  const hintMeta = toolHintStatusMeta(activeTool, {
    transformMode,
    transformsSet: layerSetTarget(document, activeLayer?.id, selectedLayerIds) !== null,
    transformRotating,
    transformingSelection: useTransformSelectionOpen(),
    lassoMode: toolOptions.lassoMode,
    marqueeStyle: toolOptions.marqueeStyle,
    selectionMode: toolOptions.selectionMode,
    healSampled: toolOptions.healAutomatic === false,
    retouchSourceSet,
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    maskState: maskHintState(activeLayer),
    hasDocument: document !== null,
    hasSelection,
    quickMaskActive,
    pressRefusal: toolPressRefusal({ document, activeEditTarget, quickMaskActive, cloneSourceArmed: Boolean(toolOptions.cloneSourceArmed), selectedLayerIds }),
  });
  const hintValue = askAreaArmed ? null : <StatusValue className="truncate text-secondary" meta={hintMeta} />;

  if (!document) {
    return (
      <footer
        aria-label="Editor status"
        className="graphite-status numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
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

  if (experienceMode === 'essentials') {
    return (
      <footer
        aria-label="Editor status"
        className="graphite-status numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
        data-document-state="ready"
        data-experience-mode="essentials"
      >
        {/* The zoom, the document name and the tool are not repeated here:
            the view bar, the document tab and the tool rail already show them.
            Save state is the first field; the dirty marker lives in its label.
            Flat row, not a nested flex-1 box: a nested box with shrink-0
            children overflows its own width and paints over the field beside it. */}
        {effectComparisonMeta ? (
          <StatusValue className="hidden shrink-0 text-accent-hover min-[820px]:inline" meta={effectComparisonMeta} />
        ) : null}
        <span className="shrink-0">
          <SaveDetailsEntry className="text-muted" meta={saveStatusMeta} savedProjectName={savedProjectName} linked={projectCollectionStatus !== null} />
        </span>
        <AutosaveProtectionIndicator />
        <div className={'hidden min-w-0 max-w-[640px] flex-[0_1_auto] items-center min-[760px]:flex' + (hintValue ? ' ' + FACT_DOT : '')}>
          {hintValue}
        </div>
        {/* Messages read from the left; the photo's own facts end the row, the size last so it never moves. */}
        <span aria-hidden="true" className="min-w-0 flex-1" />
        {hasSelection ? (
          <span className="hidden max-w-[180px] min-w-0 shrink items-center min-[1120px]:flex">
            <StatusValue meta={selectionMeta} />
          </span>
        ) : null}
        <span className={'hidden shrink-0 min-[1024px]:inline' + (hasSelection ? ' min-[1120px]:before:mr-2 min-[1120px]:before:text-muted min-[1120px]:before:content-[\'·\']' : '')}>
          <StatusValue className="text-muted" meta={documentSizeStatusMeta(document.width, document.height)} />
        </span>
      </footer>
    );
  }

  return (
    <footer
      aria-label="Editor status"
      className="graphite-status numeric flex h-statusbar min-w-0 items-center gap-2 overflow-hidden border-t border-strong bg-app px-3 text-[11px] text-muted"
      data-document-state="ready"
      data-experience-mode="pro"
    >
      {effectComparisonMeta ? (
        <span className={statusBarFieldClass('effect-comparison')}>
          <StatusValue className="text-accent-hover" meta={effectComparisonMeta} />
        </span>
      ) : null}
      {/* Save state first, then the Hint, then the facts. Every readout is a
          direct child of the bar: a nested `flex-1` box holding shrink-0
          children once overflowed and painted over its neighbour (the shipped
          bar rendered `Mem 52 MBayer:`). A flat row cannot do that: the bar's
          own `overflow-hidden` is the only clip, and the fields that can
          truncate are the ones that give way. No zoom, document name or tool
          field: the view bar, the document tab and the tool rail show them. */}
      <span className="shrink-0"><SaveDetailsEntry className="text-secondary" meta={saveStatusMeta} savedProjectName={savedProjectName} linked={projectCollectionStatus !== null} /></span>
      <AutosaveProtectionIndicator />
      {/* The Hint is the one field that is a sentence rather than a value, so
          it is the one field the others yield to: from 1280 px up it shrinks at
          a tenth of their rate, so a typical hint stays whole. It is never
          wider than its sentence, by growth or by a minimum width: a box wider
          than its text pushes the next fact's middot across the bar, where it
          reads as a stray mark with nothing before it. A minimum the row cannot
          honour also overflows it. Below 1280 the sentence truncates like every
          other field; the 640 px cap hands the surplus back. */}
      <span className={statusBarFieldClass('hint') + ' min-w-0 min-[1280px]:shrink-[0.1] max-w-[640px] flex-[0_1_auto] items-center' + (hintValue ? ' ' + FACT_DOT : '')}>
        {hintValue}
      </span>
      <StatusBarColorPipelineField colorSettings={document.colorSettings} />
      <span className={statusBarFieldClass('document-size') + ' ' + FACT_DOT}><StatusValue className="text-muted" meta={documentSizeStatusMeta(document.width, document.height)} /></span>
      <span className={statusBarFieldClass('document-dpi') + ' ' + FACT_DOT}><StatusValue className="text-muted" meta={documentResolutionStatusMeta(document.dpi)} /></span>
      <span className={statusBarFieldClass('structure') + ' min-w-0 max-w-[280px] shrink items-center ' + FACT_DOT}><StatusValue icon={Layers} meta={documentStructureMeta} /></span>
      <span className={statusBarFieldClass('memory') + ' ' + FACT_DOT}><StatusValue className="text-secondary" icon={MemoryStick} meta={memoryMeta} /></span>
      <span className={statusBarFieldClass('layer') + ' min-w-0 max-w-[220px] shrink items-center ' + FACT_DOT}>
        <StatusValue compactLabel={activeLayer?.name} meta={layerMeta} />
      </span>
      {activeLayer || quickMaskActive ? (
        <span className={statusBarFieldClass('target') + ' ' + FACT_DOT}><StatusValue className="text-secondary" icon={quickMaskActive || editingMask ? SquareDashed : Brush} meta={targetMeta} /></span>
      ) : null}
      {layerGeometryMeta ? (
        <span className={statusBarFieldClass('geometry') + ' min-w-0 max-w-[250px] shrink items-center ' + FACT_DOT}>
          <StatusValue icon={Move} meta={layerGeometryMeta} />
        </span>
      ) : null}
      {activeTool === 'picker' ? (
        <span className={statusBarFieldClass('picker') + ' min-w-0 max-w-[320px] shrink items-center ' + FACT_DOT}>
          <PickerStatusValue meta={pickerMeta} />
        </span>
      ) : null}
      {paintStatusText ? (
        <span className={statusBarFieldClass('paint') + ' min-w-0 max-w-[360px] shrink items-center ' + FACT_DOT}>
          <Tooltip content={paintStatusLabel ?? 'Brush'} side="top">
            <span className="truncate text-secondary">{paintStatusText}</span>
          </Tooltip>
        </span>
      ) : null}
      {hasSelection ? (
        <span className={statusBarFieldClass('selection') + ' min-w-0 max-w-[240px] shrink items-center ' + FACT_DOT}>
          <StatusValue meta={selectionMeta} />
        </span>
      ) : null}
      {/* Last, with a floor: the readout changes width with each digit and, off the photo, is hidden but
          keeps its width, so the selection field beside it never shifts as the pointer moves. */}
      <StatusBarCursorField />
    </footer>
  );
}
