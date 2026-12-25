import { Component, type ErrorInfo, type ReactNode } from 'react';

import { APP_NAME } from '@/lib/brand';
import { isModulePreloadError, recordDiagnostic } from '@/lib/platform/errorLog';
import { flushRecoveryCheckpoint } from '@/lib/platform/recoveryCheckpointPort';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';
import { BrokenFrame } from './BrokenFrame';

/*
 * The boundary for lazily loaded chunks.
 *
 * AppShell splits roughly twenty components behind `lazy()` — the automation
 * root and workspace host, the whole editor-chrome barrel (tool options,
 * toolbar, tab strip, status bar, and the panel graph), and MenuBar's dialogs.
 * Every one of those imports can fail for a reason that has nothing to do with
 * the application: a deploy replaced the hashed chunk this tab was told to
 * fetch, or the network dropped mid-navigation. A Suspense fallback does not
 * cover that — the import promise rejects, the throw escapes to the top-level
 * `AppErrorBoundary`, and the user sees the whole editor replaced by
 * its "stopped working" screen, which is both alarming and wrong about what to do.
 *
 * This boundary claims exactly that failure class and nothing else. Anything it
 * catches that is not a module-load failure is re-thrown during render so the
 * outer `AppErrorBoundary` still owns genuine application throws (and still
 * records them once — this boundary only records the ones it keeps).
 *
 * Like `AppErrorBoundary`, the fallback is deliberately dependency-light: no
 * store reads, no Radix, no app primitives. The thing that just failed to load
 * may well be the module those would come from.
 */

/** Maximum wait for the recovery checkpoint before LazyBoundary reloads anyway. */
export const LAZY_BOUNDARY_CHECKPOINT_TIMEOUT_MS = 10_000;

interface LazyBoundaryProps {
  children: ReactNode;
  reload?: () => void;
}

interface LazyBoundaryState {
  error: Error | null;
  online: boolean;
  reloading: boolean;
}

function isNavigatorOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

const RELOAD_PRIMARY_BUTTON_CLASS = BUTTON_PRIMARY_LARGE;
const RELOAD_QUIET_BUTTON_CLASS = 'btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11';

/**
 * Declared here rather than imported, for the same reason the fallback takes
 * no app primitives: the module a copy import would come from may be the one
 * that just failed to download.
 *
 * "unsaved work in an open document may be lost" was the old sentence, and it
 * was wrong about the product: reloading is how a crash-recovery checkpoint is
 * offered back. The heading is byte-identical to what shipped.
 */
export const LAZY_BOUNDARY_COPY = {
  body: 'Part of the editor couldn’t download, usually because a new version came out or the connection dropped. Your saved files are unchanged. Reload to get the current version, which offers to restore each edited tab from its crash-recovery copy.',
  offlineBody: 'You’re offline, so part of the editor couldn’t download. Your saved files are unchanged. Reconnect to the internet, then reload, which offers to restore each edited tab from its crash-recovery copy.',
  heading: `Part of ${APP_NAME} Could Not Load`,
} as const;

export class LazyBoundary extends Component<LazyBoundaryProps, LazyBoundaryState> {
  private mounted = false;
  private reloading = false;
  private reloadTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(props: LazyBoundaryProps) {
    super(props);
    this.state = { error: null, online: isNavigatorOnline(), reloading: false };
  }

  static getDerivedStateFromError(error: Error): Partial<LazyBoundaryState> {
    return { error, online: isNavigatorOnline() };
  }

  componentDidMount(): void {
    this.mounted = true;
    if (typeof window === 'undefined') return;
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
  }

  componentWillUnmount(): void {
    this.mounted = false;
    if (this.reloadTimer !== undefined) {
      clearTimeout(this.reloadTimer);
      this.reloadTimer = undefined;
    }
    if (typeof window === 'undefined') return;
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
  }

  private handleOnline = (): void => {
    this.setState({ online: true });
  };

  private handleOffline = (): void => {
    this.setState({ online: false });
  };

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (!isModulePreloadError(error)) {
      // Re-thrown from render(); AppErrorBoundary records it.
      return;
    }

    const componentStack = info.componentStack ? info.componentStack.trim() : '';
    const stack = [error.stack ?? '', componentStack ? 'Component stack:' + componentStack : '']
      .filter(Boolean)
      .join('\n\n');
    recordDiagnostic({
      kind: 'preload',
      message: error.name + ': ' + error.message,
      ...(stack ? { stack } : {}),
    });
  }

  private handleReload = (): void => {
    if (this.reloading) return;
    this.reloading = true;
    this.setState({ reloading: true });
    void Promise.race([
      flushRecoveryCheckpoint().catch(() => undefined),
      new Promise<void>((resolve) => {
        this.reloadTimer = setTimeout(resolve, LAZY_BOUNDARY_CHECKPOINT_TIMEOUT_MS);
      }),
    ]).finally(() => {
      if (this.reloadTimer !== undefined) {
        clearTimeout(this.reloadTimer);
        this.reloadTimer = undefined;
      }
      this.reloading = false;
      if (!this.mounted) return;
      this.setState({ reloading: false });
      if (this.props.reload) {
        this.props.reload();
      } else if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  };

  render(): ReactNode {
    const { error, online, reloading } = this.state;

    if (!error) {
      return this.props.children;
    }

    if (!isModulePreloadError(error)) {
      // Not ours. Throwing here propagates to the next boundary up rather than
      // swallowing an application fault behind a "reload" affordance that
      // cannot fix it.
      throw error;
    }

    return (
      <div
        className="fixed inset-0 z-dialog flex items-center justify-center bg-app p-6 text-primary"
        data-lazy-boundary="preload-failed"
        role="alert"
      >
        <div className="w-[min(440px,100%)] rounded-dialog bg-elevated p-5 shadow-dialog">
          <BrokenFrame />
          <h1 className="text-[15px] font-semibold leading-5 text-primary">{LAZY_BOUNDARY_COPY.heading}</h1>
          <p className="mt-2 text-[12px] leading-5 text-secondary">
            {online ? LAZY_BOUNDARY_COPY.body : LAZY_BOUNDARY_COPY.offlineBody}
          </p>
          <div className="mt-4 flex items-center justify-end">
            <button
              className={online ? RELOAD_PRIMARY_BUTTON_CLASS : RELOAD_QUIET_BUTTON_CLASS}
              disabled={reloading}
              onClick={this.handleReload}
              type="button"
            >
              <SteadyLabel busy={reloading} rest="Reload" working="Saving…" />
            </button>
          </div>
        </div>
      </div>
    );
  }
}
