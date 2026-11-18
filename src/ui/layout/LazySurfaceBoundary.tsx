import { Component, createElement, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { isModulePreloadError } from '@/lib/platform/errorLog';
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

/** Failed imports stay at their seat; unrelated rendering errors retain the application boundary. */
export class LazySurfaceBoundary extends Component<LazySurfaceBoundaryProps, { error: Error | null; attempts: number }> {
  state = { error: null as Error | null, attempts: 0 };
  static getDerivedStateFromError(error: Error) { return { error }; }
  private retry = () => {
    this.props.onRetry?.();
    this.setState(({ attempts }) => ({ error: null, attempts: attempts + 1 }));
  };
  render(): ReactNode {
    const { error, attempts } = this.state;
    if (!error) return this.props.children;
    if (!isModulePreloadError(error)) throw error;
    if (this.props.visible === false) return null;
    if (this.props.loadFailure !== undefined) return this.props.loadFailure;
    return <LazySurfaceFailure {...this.props} onRetry={this.props.onRetry ? this.retry : undefined}
      offerReload={attempts > 0 || isStaleChunkError(error)} stale={isStaleChunkError(error)} />;
  }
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
  const buttonClass = 'focus-ring rounded border border-border bg-input px-3 py-2 text-[12px] text-primary hover:bg-hover disabled:opacity-50';
  const body = <div className="space-y-3 text-[12px] text-primary">
    <p role="alert" className="leading-5 text-secondary">{stale ? COPY.updated : COPY.message(name)}</p>
    {offerReload ? <p className="leading-5 text-secondary">{unprotected ? COPY.loss : COPY.saved}</p> : null}
    {offerReload && result?.failed.length ? <p className="break-words leading-5 text-secondary">{COPY.failed(result.failed)}</p> : null}
    {offerReload && result?.ok ? <p className="leading-5 text-secondary">{COPY.checkpoint}</p> : null}
    <div className="flex flex-wrap gap-2">
      {offerReload ? <button type="button" className={buttonClass} disabled={saving} onClick={() => {
        setSaving(true);
        void checkpointThenReload(async () => {
          const next = await checkpoint().catch(() => ({ ok: false, saved: 0, failed: [] }));
          setResult(next);
          return next.ok || unprotected;
        }, reload).then(() => setSaving(false));
      }}>{saving ? COPY.saving : unprotected ? COPY.unsafeReload : COPY.reload}</button> : null}
      {onRetry ? <button type="button" className={buttonClass} disabled={saving} onClick={onRetry}>{COPY.retry}</button> : null}
      {onClose ? <button type="button" className={buttonClass} onClick={onClose}>{COPY.close}</button> : null}
    </div>
  </div>;
  return presentation === 'dialog'
    ? <Dialog open title={name} onOpenChange={(open) => { if (!open) onClose?.(); }}>{body}</Dialog>
    : <section aria-label={name} className="min-h-0 min-w-0 max-w-full overflow-y-auto border border-border bg-panel p-3" onKeyDown={(event) => { if (event.key === 'Escape' && onClose) { event.stopPropagation(); onClose(); } }}>{body}</section>;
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
