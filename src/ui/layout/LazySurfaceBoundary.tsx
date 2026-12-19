import { Children, Component, createElement, Suspense, useEffect, useState, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { isModulePreloadError, recordDiagnostic } from '@/lib/platform/errorLog';
import { checkpointThenReload, isStaleChunkError, retryableLazy } from '@/lib/platform/retryableLazy';
import { flushRecoveryCheckpoint, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { Dialog } from '@/ui/primitives/Dialog';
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

/**
 * Failed imports stay at their seat. A rendering defect stays there too when the seat can be closed (a dialog
 * or an optional strip): rethrowing it would replace the whole editor, open photos included, with the
 * application boundary because one dialog broke. A seat with no Close is editor chrome the person cannot
 * work without, so its defects still reach the application boundary.
 */
export class LazySurfaceBoundary extends Component<LazySurfaceBoundaryProps, { error: Error | null; attempts: number }> {
  state = { error: null as Error | null, attempts: 0 };
  static getDerivedStateFromError(error: Error) { return { error }; }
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
    if (error && this.contains(error) && previous.visible !== false && this.props.visible === false) this.setState({ error: null });
  }
  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempts }) => ({ error: null, attempts: attempts + 1 }));
  };
  render(): ReactNode {
    const { error, attempts } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) {
      if (!this.contains(error)) throw error;
      return this.props.visible === false ? null
        : <LazySurfaceDefect name={this.props.name} onClose={this.props.onClose} presentation={this.props.presentation} />;
    }
    if (this.props.visible === false) return null;
    if (this.props.loadFailure !== undefined) return this.props.loadFailure;
    return <LazySurfaceFailure {...this.props} onRetry={this.props.onRetry ? this.retry : undefined}
      offerReload={attempts > 0 || isStaleChunkError(error)} stale={isStaleChunkError(error)} />;
  }
}

const SURFACE_BUTTON_CLASS = 'focus-ring rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
const SURFACE_PRIMARY_BUTTON_CLASS = 'focus-ring rounded border border-action-border bg-action px-3 py-2 text-[12px] font-medium text-on-action hover:bg-action-hover disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-action';

function SurfaceFrame({ name, onClose, presentation = 'inline', children }: Pick<LazySurfaceBoundaryProps, 'name' | 'onClose' | 'presentation' | 'children'>) {
  return presentation === 'dialog'
    ? <Dialog open title={name} onOpenChange={(open) => { if (!open) onClose?.(); }}>{children}</Dialog>
    : <section aria-label={name} className="min-h-0 min-w-0 max-w-full overflow-y-auto border border-border bg-panel p-3" onKeyDown={(event) => { if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); } }}>{children}</section>;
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

export function LazySurfaceFailure({ name, onRetry, onClose, presentation = 'inline', checkpoint = flushRecoveryCheckpoint, reload = () => window.location.reload(), offerReload, stale = false }: Omit<LazySurfaceBoundaryProps, 'children'> & { offerReload: boolean; stale?: boolean }) {
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<RecoveryCheckpointResult | null>(null);
  useEffect(() => {
    if (!offerReload) return;
    let active = true;
    setSaving(true);
    void checkpoint().catch(() => ({ ok: false, saved: 0, failed: [] })).then((next) => {
      if (active) { setResult(next); setSaving(false); }
    });
    return () => { active = false; };
  }, [offerReload, checkpoint]);
  const unprotected = !result?.ok;
  const buttonClass = SURFACE_BUTTON_CLASS;
  if (offerReload) {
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
          {secondary ? <button type="button" className={buttonClass} aria-disabled={saving && secondary.run === onRetry || undefined}
            onClick={() => { if (!(saving && secondary.run === onRetry)) secondary.run(); }}>{secondary.label}</button> : null}
        </div>
      </div>
    </SurfaceFrame>;
  }
  const body = <div className="space-y-3 text-[12px] text-primary">
    <p role="alert" className="leading-5 text-secondary">{stale ? COPY.updated : COPY.message(name)}</p>
    <div className="flex flex-wrap gap-2">
      {onRetry ? <button type="button" className={buttonClass} onClick={onRetry}>{COPY.retry}</button> : null}
      {onClose ? <button type="button" className={buttonClass} onClick={onClose}>{COPY.close}</button> : null}
    </div>
  </div>;
  return <SurfaceFrame name={name} onClose={onClose} presentation={presentation}>{body}</SurfaceFrame>;
}

interface SurfaceControls { loadOpen?: boolean; onLoadClose?: () => void }

/** Latched surfaces stay mounted on close; only the active seat displays a failed load. */
export function retryableSurface<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, name: string, presentation: 'dialog' | 'inline' = 'dialog') {
  const Surface = retryableLazy(load);
  function RetryableSurface(props: Props & SurfaceControls) {
    const { loadOpen, onLoadClose, ...surfaceProps } = props;
    const controls = props as SurfaceControls & { open?: boolean; active?: boolean; onClose?: () => void; onOpenChange?: (open: boolean) => void; title?: string };
    const closed = loadOpen === false || controls.open === false || controls.active === false;
    return <LazySurfaceBoundary visible={!closed} name={controls.title ?? name} onRetry={Surface.retry} presentation={presentation}
      onClose={onLoadClose ?? controls.onClose ?? (controls.onOpenChange ? () => controls.onOpenChange?.(false) : undefined)}>
      {createElement(Surface, surfaceProps as Props)}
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
