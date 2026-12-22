import { Children, Component, createElement, Suspense, useEffect, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { isModulePreloadError, recordDiagnostic } from '@/lib/platform/errorLog';
import { checkpointThenReload, isStaleChunkError, retryableLazy } from '@/lib/platform/retryableLazy';
import { flushRecoveryCheckpoint, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { BUTTON_GHOST_LARGE, BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';
import { Dialog } from '@/ui/primitives/Dialog';
import { DialogWait, type DialogWaitShape } from '@/ui/primitives/Waiting';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';

export interface LazySurfaceBoundaryProps {
  children: ReactNode;
  name: string;
  onRetry?: () => void;
  onClose?: () => void;
  presentation?: 'dialog' | 'inline';
  loadFailure?: ReactNode;
  visible?: boolean;
  checkpoint?: () => Promise<RecoveryCheckpointResult>;
  reload?: () => void;
}

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

/**
 * Failed imports stay at their seat. A rendering defect stays there too when the seat can be closed (a dialog
 * or an optional strip): rethrowing it would replace the whole editor, open photos included, with the
 * application boundary because one dialog broke. A seat with no Close is editor chrome the person cannot
 * work without, so its defects still reach the application boundary.
 */
export class LazySurfaceBoundary extends Component<LazySurfaceBoundaryProps, { error: Error | null; attempts: number; failedOffline: boolean }> {
  state = { error: null as Error | null, attempts: 0, failedOffline: false };
  static getDerivedStateFromError(error: Error) {
    return { error, failedOffline: isNavigatorOffline() && !isStaleChunkError(error) };
  }
  private contains(error: Error) { return !isModulePreloadError(error) && this.props.onClose !== undefined; }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    // A kept defect never reaches AppErrorBoundary, which would otherwise be the one to record it.
    if (!this.contains(error)) return;
    const stack = [error.stack ?? '', info.componentStack ? 'Component stack:' + info.componentStack.trim() : ''].filter(Boolean).join('\n\n');
    recordDiagnostic({ kind: 'boundary', message: error.name + ': ' + error.message, ...(stack ? { stack } : {}) });
  }
  componentDidUpdate(previous: LazySurfaceBoundaryProps): void {
    // Closing is the retry for a kept defect: latched surfaces stay mounted, so without this the next open
    // would show the old failure forever. Cleared once per close, so a surface that also throws while
    // closed cannot loop.
    const { error } = this.state;
    if (error && this.contains(error) && previous.visible !== false && this.props.visible === false) {
      this.setState({ error: null, failedOffline: false });
    }
  }
  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempts, failedOffline }) => ({
      error: null,
      // Offline clicks cannot resolve a missing chunk; do not count them toward escalating to a full reload.
      attempts: failedOffline || isNavigatorOffline() ? attempts : attempts + 1,
      failedOffline: false,
    }));
  };
  render(): ReactNode {
    const { error, attempts, failedOffline } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) {
      if (!this.contains(error)) throw error;
      return this.props.visible === false ? null
        : <LazySurfaceDefect name={this.props.name} onClose={this.props.onClose} presentation={this.props.presentation} />;
    }
    if (this.props.visible === false) return null;
    if (this.props.loadFailure !== undefined) return this.props.loadFailure;
    const stale = isStaleChunkError(error);
    const offline = failedOffline || (!stale && isNavigatorOffline());
    return <LazySurfaceFailure {...this.props} onRetry={this.props.onRetry ? this.retry : undefined}
      offerReload={!offline && (attempts > 0 || stale)} stale={stale} offline={offline} />;
  }
}

const SURFACE_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover';
const SURFACE_PRIMARY_BUTTON_CLASS = BUTTON_PRIMARY_LARGE;

function SurfaceFrame({ name, onClose, presentation = 'inline', children }: Pick<LazySurfaceBoundaryProps, 'name' | 'onClose' | 'presentation' | 'children'>) {
  return presentation === 'dialog'
    ? <Dialog open title={name} onOpenChange={(open) => { if (!open) onClose?.(); }}>{children}</Dialog>
    : <section aria-label={name} className="min-h-0 min-w-0 max-w-full overflow-y-auto rounded bg-panel p-3" onKeyDown={(event) => { if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); } }}>{children}</section>;
}

/** What happened, what is safe, one action. Reload is not offered: the editor behind this is still working. */
function LazySurfaceDefect({ name, onClose, presentation }: Pick<LazySurfaceBoundaryProps, 'name' | 'onClose' | 'presentation'>) {
  return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>
    <div className="space-y-3 text-[12px] text-primary">
      <p role="alert" className="leading-5 text-secondary">{COPY.broken(name)}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={SURFACE_BUTTON_CLASS} onClick={onClose}>{COPY.close}</button></div>
    </div>
  </SurfaceFrame>;
}

export function LazySurfaceFailure({ name, onRetry, onClose, presentation = 'inline', checkpoint = flushRecoveryCheckpoint, reload = () => window.location.reload(), offerReload, stale = false, offline = false }: Omit<LazySurfaceBoundaryProps, 'children'> & { offerReload: boolean; stale?: boolean; offline?: boolean }) {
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
  const canOfferReload = offerReload && (stale || (!showOffline && !showBackOnline));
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
    const safe = saving && !result ? COPY.saving : result?.ok ? COPY.saved : result?.failed.length ? COPY.failed(result.failed) : COPY.loss;
    const secondary = onClose ? { label: COPY.close, run: onClose } : onRetry ? { label: COPY.retry, run: onRetry } : null;
    return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>
      <div className="space-y-3 text-[12px] text-primary">
        <p role="alert" className="leading-5 text-secondary">{stale ? COPY.updated : COPY.stillFailing(name)}</p>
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
          }}>{saving ? COPY.saving : unprotected ? COPY.unsafeReload : COPY.reloadToUpdate}</button>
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

interface SurfaceControls { loadOpen?: boolean; onLoadClose?: () => void }

/**
 * Latched surfaces stay mounted on close; only the active seat displays a failed load.
 *
 * An open dialog whose code is still loading holds its own place (`DialogWait`), so no mount site has to remember a
 * fallback. `wait` gives that place the dialog's shape; `false` leaves the wait to the host's own Suspense. An inline
 * surface always leaves it to the host, which knows the seat.
 */
export function retryableSurface<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, name: string,
  presentation: 'dialog' | 'inline' = 'dialog', wait: DialogWaitShape | false = {}) {
  const Surface = retryableLazy(load);
  function RetryableSurface(props: Props & SurfaceControls) {
    const { loadOpen, onLoadClose, ...surfaceProps } = props;
    const controls = props as SurfaceControls & { open?: boolean; active?: boolean; onClose?: () => void; onOpenChange?: (open: boolean) => void; request?: unknown; title?: string };
    const closed = loadOpen === false || controls.open === false || controls.active === false;
    const title = controls.title ?? name;
    const close = onLoadClose ?? controls.onClose ?? (controls.onOpenChange ? () => controls.onOpenChange?.(false) : undefined);
    const surface = createElement(Surface, surfaceProps as Props);
    // A surface latched on `request` is closed while it is null.
    const waiting = wait !== false && !closed && controls.request !== null;
    return <LazySurfaceBoundary visible={!closed} name={title} onRetry={Surface.retry} presentation={presentation} onClose={close}>
      {presentation === 'dialog' && wait !== false
        ? <Suspense fallback={waiting ? <DialogWait name={title} shape={wait} onClose={close} /> : null}>{surface}</Suspense>
        : surface}
    </LazySurfaceBoundary>;
  }
  RetryableSurface.preload = Surface.preload;
  return RetryableSurface;
}

/**
 * Gives every child its own Suspense, so surfaces mounted together load apart: one still downloading holds back
 * only itself. A single Suspense around them would keep all of them off screen until the slowest arrived.
 */
export function SeparateSuspense({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => child ? <Suspense fallback={null}>{child}</Suspense> : child);
}
