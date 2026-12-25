import { Children, Component, createElement, Suspense, useEffect, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isModulePreloadError, recordDiagnostic } from '@/lib/platform/errorLog';
import { checkpointThenReload, isStaleChunkError, retryableLazy } from '@/lib/platform/retryableLazy';
import { flushRecoveryCheckpoint, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';
import { Dialog } from '@/ui/primitives/Dialog';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { DialogWait, type DialogWaitShape } from '@/ui/primitives/Waiting';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';
import { warmAfterFirstScreen } from './useAfterFirstScreen';

/**
 * Where a failure is drawn. `seat-below` and `seat-above` are for chrome too small to hold a sentence (a 52 px
 * rail, a one-row bar): the seat keeps its place in the grid and the notice floats off its lower or upper edge.
 * `corner` is for surfaces that draw over the canvas and own no box of their own. `stage` is for a pane beside the
 * canvas: the notice floats at the stage's lower right edge, below dialogs, and takes no width from the canvas.
 */
export type SurfacePresentation = 'dialog' | 'inline' | 'seat-below' | 'seat-above' | 'page' | 'corner' | 'stage';

export interface LazySurfaceBoundaryProps {
  children: ReactNode;
  name: string;
  onRetry?: () => void;
  onClose?: () => void;
  presentation?: SurfacePresentation;
  /**
   * Which failures stay here; the others are rethrown to the boundary above. `defects` is for a boundary around
   * something that is not itself a lazy surface, where Try Again could not fetch a missing file.
   */
  catches?: 'all' | 'defects' | 'loads';
  /** Surfaces that arrive in one file fail together, so they show one notice and retry together. */
  group?: SurfaceGroup;
  loadFailure?: ReactNode;
  /** For a surface that mounts by itself: offline it stays away without a word and loads once the connection is back. */
  quietOffline?: boolean;
  /** Mounted beside a kept defect's notice, for work the broken surface did that has to go on without it. */
  whileBroken?: ReactNode;
  visible?: boolean;
  checkpoint?: () => Promise<RecoveryCheckpointResult>;
  reload?: () => void;
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

interface SurfaceGroupMember { retryLoad(): void; forceUpdate(): void }

/** The first member to fail speaks for the group; the rest keep their empty seats. */
export class SurfaceGroup {
  private readonly failed = new Set<SurfaceGroupMember>();
  constructor(readonly name: string) {}
  speaks(member: SurfaceGroupMember): boolean { return this.failed.values().next().value === member; }
  fail(member: SurfaceGroupMember): void { this.failed.add(member); member.forceUpdate(); }
  leave(member: SurfaceGroupMember): void {
    const spoke = this.speaks(member);
    if (this.failed.delete(member) && spoke) this.failed.values().next().value?.forceUpdate();
  }
  retry(): void {
    const members = [...this.failed];
    this.failed.clear();
    for (const member of members) member.retryLoad();
  }
}

/**
 * Failed imports and rendering defects both stay at their seat: rethrowing one would replace the whole editor,
 * open photos included, with the application boundary because one surface broke. A seat with a Close offers it;
 * one without offers Try Again, which renders the surface afresh.
 */
export class LazySurfaceBoundary extends Component<LazySurfaceBoundaryProps, { error: Error | null; attempts: number; failedOffline: boolean }> {
  state = { error: null as Error | null, attempts: 0, failedOffline: false };
  static getDerivedStateFromError(error: Error) {
    return { error, failedOffline: isNavigatorOffline() && !isStaleChunkError(error) };
  }
  private keepsDefect(error: Error) { return !isModulePreloadError(error) && this.props.catches !== 'loads'; }
  componentWillUnmount(): void { this.props.group?.leave(this); }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (isModulePreloadError(error) && this.props.catches !== 'defects') this.props.group?.fail(this);
    // A kept defect never reaches AppErrorBoundary, which would otherwise be the one to record it.
    if (!this.keepsDefect(error)) return;
    const stack = [error.stack ?? '', info.componentStack ? 'Component stack:' + info.componentStack.trim() : ''].filter(Boolean).join('\n\n');
    recordDiagnostic({ kind: 'boundary', message: error.name + ': ' + error.message, ...(stack ? { stack } : {}) });
  }
  componentDidUpdate(previous: LazySurfaceBoundaryProps): void {
    // Closing is the retry for a kept defect: latched surfaces stay mounted, so without this the next open
    // would show the old failure forever. Cleared once per close, so a surface that also throws while
    // closed cannot loop.
    const { error } = this.state;
    if (error && this.keepsDefect(error) && previous.visible !== false && this.props.visible === false) {
      this.setState({ error: null, failedOffline: false });
    }
  }
  private retry = () => {
    if (this.props.group) this.props.group.retry();
    else this.retryLoad();
  };
  /** The import is not repeated: the code arrived, and rendering it again is the whole retry. */
  private retryDefect = () => { this.setState(({ attempts }) => ({ error: null, attempts: attempts + 1, failedOffline: false })); };
  retryLoad(): void {
    this.props.onRetry?.();
    this.setState(({ attempts, failedOffline }) => ({
      error: null,
      // Offline clicks cannot resolve a missing chunk; do not count them toward escalating to a full reload.
      attempts: failedOffline || isNavigatorOffline() ? attempts : attempts + 1,
      failedOffline: false,
    }));
  }
  render(): ReactNode {
    const { error, attempts, failedOffline } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) {
      if (!this.keepsDefect(error)) throw error;
      if (this.props.visible === false) return null;
      const { name, onClose, presentation = 'inline', checkpoint, reload } = this.props;
      // Only chrome the person cannot work without is worth a reload. Offline, a reload may not come back.
      if (!onClose && attempts > 0 && ESCALATES[presentation] && !isNavigatorOffline()) {
        return <>{this.props.whileBroken}<LazySurfaceFailure name={name} presentation={presentation} broken offerReload onRetry={this.retryDefect}
          checkpoint={checkpoint} reload={reload} /></>;
      }
      return <>{this.props.whileBroken}<LazySurfaceDefect name={name} onClose={onClose} onRetry={this.retryDefect} presentation={presentation} /></>;
    }
    if (this.props.catches === 'defects') throw error;
    if (this.props.visible === false) return null;
    if (this.props.loadFailure !== undefined) return this.props.loadFailure;
    const { group } = this.props;
    if (group && !group.speaks(this)) return <SurfaceSeat />;
    const stale = isStaleChunkError(error);
    const offline = failedOffline || (!stale && isNavigatorOffline());
    if (offline && this.props.quietOffline) return <WhenOnline run={this.retry} />;
    return <LazySurfaceFailure {...this.props} name={group?.name ?? this.props.name} onRetry={this.props.onRetry ? this.retry : undefined}
      offerReload={!offline && (attempts > 0 || stale)} stale={stale} offline={offline} />;
  }
}

function WhenOnline({ run }: { run: () => void }) {
  useEffect(() => {
    if (!isNavigatorOffline()) { run(); return; }
    window.addEventListener('online', run);
    return () => window.removeEventListener('online', run);
  }, [run]);
  return null;
}

const SURFACE_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover';
const SURFACE_PRIMARY_BUTTON_CLASS = BUTTON_PRIMARY_LARGE;

/** Whether a surface that breaks twice is worth a reload: the editor cannot be worked without it. */
const ESCALATES: Record<SurfacePresentation, boolean> = {
  dialog: false, inline: false, corner: false, stage: false, page: true, 'seat-below': true, 'seat-above': true,
};

const FLOATING_NOTICE_CLASS = 'w-[min(22rem,calc(100vw-1rem))] rounded-floating border border-hairline bg-panel-raised p-3 shadow-floating';

function SurfaceSeat({ children }: { children?: ReactNode }) {
  return <div className="relative min-h-8 min-w-0 bg-panel" data-surface-seat="failed">{children}</div>;
}

function SurfaceFrame({ name, onClose, presentation = 'inline', children }: Pick<LazySurfaceBoundaryProps, 'name' | 'onClose' | 'presentation' | 'children'>) {
  if (presentation === 'dialog') return <Dialog open title={name} onOpenChange={(open) => { if (!open) onClose?.(); }}>{children}</Dialog>;
  const section = (className: string) => <section aria-label={name} className={className} onKeyDown={(event) => { if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); } }}>{children}</section>;
  switch (presentation) {
    case 'seat-below': return <SurfaceSeat>{section('absolute left-2 top-1 z-cover ' + FLOATING_NOTICE_CLASS)}</SurfaceSeat>;
    case 'seat-above': return <SurfaceSeat>{section('absolute bottom-1 left-2 z-cover ' + FLOATING_NOTICE_CLASS)}</SurfaceSeat>;
    case 'page': return <div className="absolute inset-0 z-cover grid place-items-center bg-canvas p-4">{section(FLOATING_NOTICE_CLASS)}</div>;
    case 'stage': return <div className="relative w-0 shrink-0" data-surface-seat="stage">{section('absolute bottom-16 right-3 z-cover ' + FLOATING_NOTICE_CLASS)}</div>;
    // Portalled so that no positioned or pointer-transparent canvas layer can clip it or take its clicks.
    case 'corner': return createPortal(section('fixed bottom-10 left-1/2 z-over-dialog -translate-x-1/2 ' + FLOATING_NOTICE_CLASS), document.body);
    default: return section('min-h-0 min-w-0 max-w-full overflow-y-auto rounded bg-panel p-3');
  }
}

/** What happened, what is safe, one action. Reload is not offered: the editor behind this is still working. */
function LazySurfaceDefect({ name, onClose, onRetry, presentation }: Pick<LazySurfaceBoundaryProps, 'name' | 'onClose' | 'presentation'> & { onRetry: () => void }) {
  return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>
    <div className="space-y-3 text-[12px] text-primary">
      <p role="alert" className="leading-5 text-secondary">{onClose ? COPY.broken(name) : COPY.stopped(name)}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={SURFACE_BUTTON_CLASS} onClick={onClose ?? onRetry}>{onClose ? COPY.close : COPY.retry}</button></div>
    </div>
  </SurfaceFrame>;
}

export function LazySurfaceFailure({ name, onRetry, onClose, presentation = 'inline', checkpoint = flushRecoveryCheckpoint, reload = () => window.location.reload(), offerReload, broken = false, stale = false, offline = false }: Omit<LazySurfaceBoundaryProps, 'children' | 'catches' | 'group'> & { offerReload: boolean; broken?: boolean; stale?: boolean; offline?: boolean }) {
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<RecoveryCheckpointResult | null>(null);
  const [online, setOnline] = useState(() => !offline && !isNavigatorOffline());
  const [wasOffline, setWasOffline] = useState(() => offline || isNavigatorOffline());
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setOnline(true);
    const handleOffline = () => {
      setOnline(false);
      setWasOffline(true);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);
  const showOffline = !stale && !online;
  const showBackOnline = !stale && online && wasOffline;
  // Keep Try Again available while offline or immediately after reconnecting so an offline retry never pushes a reload that discards Undo history.
  const canOfferReload = offerReload && (stale || broken || (!showOffline && !showBackOnline));
  useEffect(() => {
    if (!canOfferReload) return;
    let active = true;
    setSaving(true);
    void checkpoint().catch(() => ({ ok: false, saved: 0, failed: [] })).then((next) => {
      if (active) { setResult(next); setSaving(false); }
    });
    return () => { active = false; };
  }, [canOfferReload, checkpoint]);
  const unprotected = !result?.ok;
  if (canOfferReload) {
    // What happened, what is safe, one action: a reload is the only remedy that can work here, so it is the
    // primary; Close (or Try Again for a seat with no Close) stays quiet beside it.
    const safe = saving && !result ? COPY.saving : result?.ok ? (result.saved > 0 ? COPY.saved : COPY.nothingUnsaved) : result?.failed.length ? COPY.failed(result.failed) : COPY.loss;
    const secondary = onClose ? { label: COPY.close, run: onClose } : onRetry ? { label: COPY.retry, run: onRetry } : null;
    return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>
      <div className="space-y-3 text-[12px] text-primary">
        <p role="alert" className="leading-5 text-secondary">{broken ? COPY.stillBroken(name) : stale ? COPY.updated : COPY.stillFailing(name)}</p>
        <p className="break-words leading-5 text-secondary">{safe}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={SURFACE_PRIMARY_BUTTON_CLASS} aria-disabled={saving || undefined} onClick={() => {
            if (saving) return;
            setSaving(true);
            void checkpointThenReload(async () => {
              const next = await checkpoint().catch(() => ({ ok: false, saved: 0, failed: [] }));
              setResult(next);
              return next.ok || unprotected;
            }, reload).then(() => setSaving(false));
          }}><SteadyLabel busy={saving} rest={unprotected ? COPY.unsafeReload : broken ? COPY.reload : COPY.reloadToUpdate} working={COPY.saving} /></button>
          {secondary ? <button type="button" className={BUTTON_GHOST_LARGE} aria-disabled={saving && secondary.run === onRetry || undefined}
            onClick={() => { if (!(saving && secondary.run === onRetry)) secondary.run(); }}>{secondary.label}</button> : null}
        </div>
      </div>
    </SurfaceFrame>;
  }
  const message = stale
    ? COPY.updated
    : showOffline
      ? COPY.offline(name)
      : showBackOnline
        ? COPY.backOnline(name)
        : COPY.message(name);
  const retryIsPrimary = showOffline || showBackOnline;
  const retryButtonClass = retryIsPrimary ? SURFACE_PRIMARY_BUTTON_CLASS : SURFACE_BUTTON_CLASS;
  // Only a Close beside the filled Try Again takes the 32 px ghost; without a primary both keep the quiet fill.
  const closeButtonClass = onRetry && retryIsPrimary ? BUTTON_GHOST_LARGE : SURFACE_BUTTON_CLASS;
  const body = <div className="space-y-3 text-[12px] text-primary">
    <p role="alert" className="leading-5 text-secondary">{message}</p>
    <div className="flex flex-wrap gap-2">
      {onRetry ? <button type="button" className={retryButtonClass} onClick={onRetry}>{COPY.retry}</button> : null}
      {onClose ? <button type="button" className={closeButtonClass} onClick={onClose}>{COPY.close}</button> : null}
    </div>
  </div>;
  return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>{body}</SurfaceFrame>;
}

export interface SurfaceControls { loadOpen?: boolean; onLoadClose?: () => void }

/**
 * Surfaces whose first open waited visibly on their code (Export about 450 ms, Preferences about 150 ms on a 60 ms
 * link), keyed by the name their opener gives them. Their code loads when the browser is idle after the first screen.
 */
const WARMED_AFTER_FIRST_SCREEN = new Set(['Export', 'Preferences']);

/**
 * Latched surfaces stay mounted on close; only the active seat displays a failed load.
 *
 * An open dialog whose code is still loading holds its own place (`DialogWait`), so no mount site has to remember a
 * fallback. `wait` gives that place the dialog's shape; `false` leaves the wait to the host's own Suspense. Any other
 * presentation always leaves it to the host, which knows the seat.
 */
export function retryableSurface<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, name: string,
  presentation: SurfacePresentation = 'dialog', wait: DialogWaitShape | false = {},
  { catches, group, quietOffline }: Pick<LazySurfaceBoundaryProps, 'catches' | 'group' | 'quietOffline'> = {}) {
  const Surface = retryableLazy(load);
  function RetryableSurface(props: Props & SurfaceControls) {
    const { loadOpen, onLoadClose, ...surfaceProps } = props;
    const controls = props as SurfaceControls & { open?: boolean; active?: boolean; onClose?: () => void; onOpenChange?: (open: boolean) => void; request?: unknown; title?: string };
    // A surface latched on `request` is closed while it is null: without this its load failure could never be dismissed.
    const closed = loadOpen === false || controls.open === false || controls.active === false || controls.request === null;
    const title = controls.title ?? name;
    const close = onLoadClose ?? controls.onClose ?? (controls.onOpenChange ? () => controls.onOpenChange?.(false) : undefined);
    const surface = createElement(Surface, surfaceProps as Props);
    const waiting = wait !== false && !closed;
    return <LazySurfaceBoundary visible={!closed} name={title} onRetry={Surface.retry} presentation={presentation} catches={catches} group={group} quietOffline={quietOffline} onClose={close}>
      {presentation === 'dialog' && wait !== false
        ? <Suspense fallback={waiting ? <DialogWait name={title} shape={wait} onClose={close} /> : null}>{surface}</Suspense>
        : surface}
    </LazySurfaceBoundary>;
  }
  RetryableSurface.preload = Surface.preload;
  if (WARMED_AFTER_FIRST_SCREEN.has(name)) warmAfterFirstScreen(Surface.preload);
  return RetryableSurface;
}

/**
 * Gives every child its own Suspense, so surfaces mounted together load apart: one still downloading holds back
 * only itself. A single Suspense around them would keep all of them off screen until the slowest arrived.
 */
export function SeparateSuspense({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => child ? <Suspense fallback={null}>{child}</Suspense> : child);
}
