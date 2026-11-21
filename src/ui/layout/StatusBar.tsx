import { Component, Suspense, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  useEditorStore,
} from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { documentMemoryStatusMeta, documentSaveStatusMeta, documentStructureStatusMeta } from '@/lib/document/documentStats';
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
import { toolHintStatusMeta } from '@/lib/shell/toolHints';
import { paintToolStatusLabel, paintToolStatusText, statusBarFieldClass } from '@/lib/shell/toolStatus';
import { Dialog, Tooltip } from '@/ui/primitives';
import { LayerName } from '@/ui/primitives/LayerName';
import { AutosaveProtectionIndicator } from '@/ui/layout/AutosaveProtectionIndicator';
import { useCanvasActions, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { dimensionText } from '@/lib/shell/copyFormat';
import { isModulePreloadError } from '@/lib/platform/errorLog';
import { retryableLazy } from '@/lib/platform/retryableLazy';
import { projectSavePresentationText, type ProjectSaveDestination } from '@/lib/project/projectSavePresentation';
import { PROJECT_SAVE_DETAILS_COPY as SAVE_COPY } from '@/ui/dialogs/projectSaveDetailsCopy';
import { rememberDialogOpener, useDialogFocusRestore } from '@/ui/primitives/useDialogFocusRestore';
import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';

const loadProjectSaveDetails = async () => ({
  default: (await import('@/ui/dialogs/ProjectSaveDetailsDialog')).ProjectSaveDetailsDialog,
});

function SaveDetailsLoadNotice({ failed, onClose, onRetry }: { failed: boolean; onClose: () => void; onRetry?: () => void }) {
  return <Dialog open={true} onOpenChange={(open) => { if (!open) onClose(); }} title={SAVE_COPY.title}>
    <p role={failed ? 'alert' : 'status'} className="text-[12px] leading-5 text-primary">
      {failed ? SAVE_COPY.loadFailure : SAVE_COPY.loadPending}
    </p>
    <div className="mt-4 flex justify-end gap-2">
      {onRetry ? <button type="button" className="focus-ring min-h-9 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover" onClick={onRetry}>
        {LAZY_SURFACE_COPY.retry}
      </button> : null}
      <button type="button" className="focus-ring min-h-9 rounded border border-control bg-input px-3 text-[12px] text-primary hover:bg-hover" onClick={onClose}>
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
    return <SaveDetailsLoadNotice failed={true} onClose={this.props.onClose} onRetry={this.retry} />;
  }
}

function SaveDetailsEntry({ actions, meta, className, savedProjectName, linked }: {
  actions: CanvasActions | null; meta: StatusBarMeta; className: string; savedProjectName: string | null; linked: boolean;
}) {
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
    <Tooltip content={linked ? meta.tooltip : SAVE_COPY.entry} side="top">
      <button type="button" className={'focus-ring relative rounded px-1 transition-colors duration-150 ease-pro hover:bg-hover ' + className}
        aria-label={meta.ariaLabel + ' ' + (linked ? SAVE_COPY.projectEntry : SAVE_COPY.entry)} aria-haspopup="dialog" aria-expanded={currentVisit}
        aria-disabled={!actions} onClick={(event) => {
          const destination = actions?.readProjectSaveDestination();
          if (destination && destination.kind !== 'no-document') {
            rememberDialogOpener(null);
            event.currentTarget.focus({ preventScroll: true });
            setVisit(destination);
          }
        }}>
        <span aria-hidden="true">{meta.label}</span>
      </button>
    </Tooltip>
    {currentVisit && visit && Details ? <SaveDetailsLoadBoundary onClose={close} onRetry={() => Details.retry()}>
      <Suspense fallback={<SaveDetailsLoadNotice failed={false} onClose={close} />}>
        <Details visit={visit} onClose={close} savepointLabel={projectSavePresentationText(meta.ariaLabel)} savedProjectName={savedProjectName} />
      </Suspense>
    </SaveDetailsLoadBoundary> : null}
  </>;
}

/**
 * The row has two kinds of label. Six key/value readouts spell their key as
 * `State:`, `Layer:`, `Mem:`, `Target:`, `Geom:` and `Selection:`. The
 * Hint is the one field that is a sentence rather than a value, so it takes a
 * micro-label instead of a key -- the same one in Essentials and in Pro. It is
 * `text-muted` in both: an accent here would put a state hue on label text,
 * which AGENTS.md reserves for a border, an icon or a fill.
 */
const STATUS_BAR_HINT_KEY_CLASS = 'shrink-0 text-[10px] font-medium uppercase tracking-normal text-muted';

/**
 * Every Pro and Essentials status field renders through here, and every one of
 * them states a full sentence — 'Selection
 * bounds: 10 x 5 px, footprint 25% of canvas at x 2, y 1' — beside an
 * abbreviated readout.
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
 */
function StatusValue({ className, compactLabel, meta }: { className?: string; compactLabel?: string; meta: StatusBarMeta }) {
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
      const width = fullLabel.scrollWidth;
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
        style={compactLabel ? { width: fullWidth, minWidth: 0 } : undefined} title={meta.tooltip}>
        {compactLabel ? (
          <span aria-hidden="true" className="invisible absolute h-0 w-0 overflow-hidden">
            <span className="inline-block whitespace-nowrap" ref={fullLabelRef}>{meta.label}</span>
          </span>
        ) : null}
        <span aria-hidden="true">{compact && compactLabel ? <LayerName name={compactLabel} /> : meta.label}</span>
        <span className="sr-only" id={descriptionId}>{meta.ariaLabel}</span>
      </span>
    </Tooltip>
  );
}

function PickerStatusValue({ meta }: { meta: PickerStatusBarMeta }) {
  return (
    <Tooltip content={meta.tooltip} side="top">
      <span className="relative flex min-w-0 items-center gap-1">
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

function StatusBarCursorField() {
  // Cursor coordinates change on every pointermove; isolating the subscription
  // here prevents the whole status bar from re-deriving memory and layer copy.
  const cursor = useEditorStore((state) => state.cursor);
  return (
    <span className={statusBarFieldClass('cursor')}>
      {cursor ? 'x ' + cursor.x.toString() + ', y ' + cursor.y.toString() : 'x -, y -'}
    </span>
  );
}

export function StatusBar() {
  const canvasActions = useCanvasActions();
  const experienceMode = useEditorStore((state) => state.experienceMode);
  const document = useEditorStore((state) => state.document);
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
  const activeGroupChildCount = document && activeLayer?.type === 'group'
    ? getLayerChildren(document, activeLayer.id).length
    : undefined;
  const selection = document?.selection;
  const editingMask = Boolean(activeLayer && activeEditTarget?.layerId === activeLayer.id && activeEditTarget.kind === 'mask' && activeLayer.hasMask);
  const hasSelection = Boolean(selection?.bounds);
  const layerMeta = statusBarLayerMeta(activeLayer, activeGroupChildCount);
  const targetMeta = statusBarTargetMeta(activeLayer, editingMask, quickMaskActive);
  const layerGeometryMeta = statusBarGeometryMeta(activeLayer);
  const selectionMeta = statusBarSelectionMeta(selection);
  const pickerMeta = statusBarPickerMeta(lastPickedColor, toolOptions, { backgroundColor, foregroundColor });
  const paintStatusText = paintToolStatusText(activeTool, toolOptions);
  const paintStatusLabel = paintToolStatusLabel(activeTool);
  const colorPipelineMeta = statusBarColorPipelineMeta(document?.colorSettings, canvasActions?.renderPrecision ?? null);
  const effectComparisonMeta = statusBarEffectComparisonMeta(
    compareEffectsEnabled,
    compareEffectsSplit,
    compareEffectsPeek,
  );
  const documentStructureMeta = documentStructureStatusMeta(document);
  const linkedProjectId = useProjectDocumentLinkStore(() => document ? getProjectDocumentLink(document.id)?.projectId ?? null : null);
  const linkedProject = useLibraryStore((state) => linkedProjectId ? state.projects.find((entry) => entry.id === linkedProjectId) ?? null : null);
  useProjectCollectionSaveStore((state) => linkedProjectId ? state.epoch : 0);
  const projectCollectionStatus = resolveProjectCollectionSaveStatus(document, linkedProject ? [linkedProject] : []);
  const saveStatusMeta = documentSaveStatusMeta(document, dirty, savedProjectName, savedProjectDestination, projectCollectionStatus);
  const memoryMeta = documentMemoryStatusMeta(document, history);
  const transformMode = useEditorStore((state) => state.toolOptions.transformMode);
  const hintMeta = toolHintStatusMeta(activeTool, {
    transformMode,
    activeLayer: activeLayer ? { locked: activeLayer.locked, type: activeLayer.type, vector: Boolean(activeLayer.vector) } : null,
    editingMask,
    hasDocument: document !== null,
    hasSelection,
    quickMaskActive,
  });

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
          Open, paste, or create a document to start editing.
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
          <SaveDetailsEntry actions={canvasActions} className="text-muted" meta={saveStatusMeta} savedProjectName={savedProjectName} linked={projectCollectionStatus !== null} />
        </span>
        <AutosaveProtectionIndicator />
        <div className="hidden min-w-0 max-w-[640px] flex-[3_1_0%] items-center gap-2 border-l border-border pl-2 min-[760px]:flex">
          <span className={STATUS_BAR_HINT_KEY_CLASS}>Hint</span>
          <StatusValue className="truncate text-secondary" meta={hintMeta} />
        </div>
        {hasSelection ? (
          <span className="hidden max-w-[180px] min-w-0 shrink items-center gap-1 min-[1120px]:flex">
            <span className="shrink-0">Selection:</span>
            <StatusValue meta={selectionMeta} />
          </span>
        ) : null}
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
      <span className={statusBarFieldClass('color-pipeline')}><StatusValue className="text-muted" meta={colorPipelineMeta} /></span>
      {effectComparisonMeta ? (
        <span className={statusBarFieldClass('effect-comparison')}>
          <StatusValue className="text-accent-hover" meta={effectComparisonMeta} />
        </span>
      ) : null}
      {/* No zoom, document name or tool field: the view bar, the document tab
          and the tool rail already show them. Every readout is a direct
          child of the bar. The document group
          used to be a nested `flex-1` box holding shrink-0 children: once their
          widths passed its share the box overflowed and painted over the field
          after it, which is how the shipped bar rendered `Mem 52 MBayer:`. A flat
          row cannot do that — the bar's own `overflow-hidden` is the only clip,
          and the fields that can truncate are the ones that give way. */}
      <span className="shrink-0">State: <SaveDetailsEntry actions={canvasActions} className="text-secondary" meta={saveStatusMeta} savedProjectName={savedProjectName} linked={projectCollectionStatus !== null} /></span>
      <AutosaveProtectionIndicator />
      <span className={statusBarFieldClass('document-size')}>{dimensionText(document.width, document.height)}</span>
      <span className={statusBarFieldClass('document-dpi')}>{document.dpi.toString() + ' dpi'}</span>
      <span className={statusBarFieldClass('structure') + ' min-w-0 max-w-[280px] shrink items-center'}><StatusValue meta={documentStructureMeta} /></span>
      <span className={statusBarFieldClass('memory')}>Mem: <StatusValue className="text-secondary" meta={memoryMeta} /></span>
      <span className={statusBarFieldClass('layer') + ' min-w-0 max-w-[220px] shrink items-center gap-1'}>
        <span className="shrink-0">Layer:</span>
        <StatusValue compactLabel={activeLayer?.name} meta={layerMeta} />
      </span>
      {activeLayer || quickMaskActive ? (
        <span className={statusBarFieldClass('target')}>Target: <StatusValue className="text-secondary" meta={targetMeta} /></span>
      ) : null}
      {layerGeometryMeta ? (
        <span className={statusBarFieldClass('geometry') + ' min-w-0 max-w-[250px] shrink items-center gap-1'}>
          <span className="shrink-0">Geom:</span>
          <StatusValue meta={layerGeometryMeta} />
        </span>
      ) : null}
      {activeTool === 'picker' ? (
        <span className={statusBarFieldClass('picker') + ' min-w-0 max-w-[320px] shrink items-center gap-1'}>
          <span className="shrink-0">{lastPickedColor ? 'Last pick:' : 'Pick:'}</span>
          <PickerStatusValue meta={pickerMeta} />
        </span>
      ) : null}
      {paintStatusText ? (
        <span className={statusBarFieldClass('paint') + ' min-w-0 max-w-[360px] shrink items-center gap-1'}>
          <span className="shrink-0">{paintStatusLabel ?? 'Brush'}:</span>
          <span className="truncate text-secondary">{paintStatusText}</span>
        </span>
      ) : null}
      {/* The Hint is the one field that is a sentence rather than a key/value
          pair, so it is the one field with a floor instead of a ceiling: three
          shares of the free space and a 380 px minimum — enough for a typical
          tool hint whole — that the truncatable key/value fields yield to. Its
          breakpoint (1024 px) arrives before every field that used to crowd
          it; the 640 px cap hands the surplus back once the sentence fits.

          The floor is itself gated at 1280 px, because a floor a row cannot
          honour is not a floor but an overflow: at 1024 px with the transform
          tool's hint active the row's min-content came to 1041 px and the
          DOCUMENT scrolled 17 px sideways (measured 2026-09-16; the census
          counted it as `hOverflow` on both Ask surfaces at `tablet1024touch`).
          Between 1024 and 1279 the sentence therefore truncates like every
          other field — it is still the widest of them, since it keeps the
          three grow shares — and from 1280 up, where the whole row fits with
          room to spare, the 380 px floor returns unchanged. */}
      <span className={statusBarFieldClass('hint') + ' min-w-0 min-[1280px]:min-w-[380px] max-w-[640px] flex-[3_1_0%] items-center gap-1'}>
        <span className={STATUS_BAR_HINT_KEY_CLASS}>Hint</span>
        <StatusValue meta={hintMeta} />
      </span>
      <StatusBarCursorField />
      <span className={statusBarFieldClass('selection') + ' min-w-0 max-w-[220px] shrink items-center gap-1'}>
        <span className="shrink-0">Selection:</span>
        <StatusValue meta={selectionMeta} />
      </span>
    </footer>
  );
}
