import { Component, type ErrorInfo, type ReactNode } from 'react';

import { recordDiagnostic, serializeDiagnostics } from '@/lib/platform/errorLog';

/*
 * Top-level React error boundary.
 *
 * Without one, any render throw unmounts the entire tree and blanks the app
 * (src/App.tsx renders directly under createRoot). This boundary catches that
 * throw, records it into the local diagnostic ring buffer, and renders a
 * minimal, self-contained fallback the user can act on — copy the diagnostics
 * for a bug report, or reload the shell.
 *
 * The fallback is deliberately dependency-light: no store reads, no app
 * primitives, no context — those may themselves be the thing that just threw.
 * It uses only the design-token utility classes and the DOM directly.
 */

interface AppErrorBoundaryProps {
  children: ReactNode;
}

type DiagnosticCopyStatus = 'idle' | 'copied' | 'downloaded' | 'failed';

interface AppErrorBoundaryState {
  copyGeneration: number;
  copyStatus: DiagnosticCopyStatus;
  hasError: boolean;
}

/**
 * Declared here rather than imported, so the fallback keeps the
 * dependency-light contract above: the copy module it would reach for may be
 * inside the graph that just threw.
 *
 * The old sentence said work "may be unsaved", which is the app's least
 * informative account of its own behaviour — it writes a per-tab crash
 * checkpoint every 2.5 s of dirty editing, and the next load with no document
 * offers to restore it. A user who cannot tell whether Reload recovers their
 * work or destroys it rationally freezes.
 */
export const APP_ERROR_BOUNDARY_COPY = {
  body: 'The editor stopped working, but your saved files are unchanged. Reload checks for a crash-recovery copy; tabs marked Not protected may have none, and restored tabs start with no Undo history.',
  copyCopied: 'Copied diagnostic details.',
  copyDownloaded: 'Downloaded gimpshop-diagnostics.json.',
  copyFailed: 'Could not copy or download diagnostics.',
  heading: 'Something went wrong',
} as const;

async function copyDiagnostics(): Promise<Exclude<DiagnosticCopyStatus, 'idle'>> {
  const text = serializeDiagnostics();

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      /* fall through to the legacy copy and download fallbacks below */
    }
  }

  if (typeof document !== 'undefined' && typeof document.execCommand === 'function') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      if (document.execCommand('copy')) {
        return 'copied';
      }
    } catch {
      /* fall through to the download fallback below */
    } finally {
      if (textarea.isConnected) {
        document.body.removeChild(textarea);
      }
    }
  }

  if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    let anchor: HTMLAnchorElement | null = null;
    let href: string | null = null;
    try {
      const blob = new Blob([text], { type: 'application/json' });
      href = URL.createObjectURL(blob);
      anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = 'gimpshop-diagnostics.json';
      document.body.appendChild(anchor);
      anchor.click();
      return 'downloaded';
    } catch {
      return 'failed';
    } finally {
      if (anchor?.isConnected) {
        try {
          document.body.removeChild(anchor);
        } catch {
          // The fallback has already settled. Cleanup cannot change its outcome.
        }
      }
      if (href) {
        try {
          URL.revokeObjectURL(href);
        } catch {
          // A browser may revoke the temporary URL itself after download.
        }
      }
    }
  }

  return 'failed';
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  private mounted = false;

  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { copyGeneration: 0, copyStatus: 'idle', hasError: false };
  }

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { copyGeneration: 0, copyStatus: 'idle', hasError: true };
  }

  componentDidMount(): void {
    this.mounted = true;
  }

  componentWillUnmount(): void {
    this.mounted = false;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // The component stack is diagnostic context, not user data, so it is safe
    // to retain — it names React components, never document pixels or files.
    const componentStack = info.componentStack ? info.componentStack.trim() : '';
    const stack = [error.stack ?? '', componentStack ? 'Component stack:' + componentStack : '']
      .filter(Boolean)
      .join('\n\n');
    recordDiagnostic({
      kind: 'boundary',
      message: error.name + ': ' + error.message,
      ...(stack ? { stack } : {}),
    });
  }

  private handleReload = (): void => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleCopy = (): void => {
    void copyDiagnostics()
      .catch((): Exclude<DiagnosticCopyStatus, 'idle'> => 'failed')
      .then((copyStatus) => {
        if (!this.mounted) return;
        this.setState((current) => ({
          copyGeneration: current.copyGeneration + 1,
          copyStatus,
        }));
      });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const copyMessage =
      this.state.copyStatus === 'copied'
        ? APP_ERROR_BOUNDARY_COPY.copyCopied
        : this.state.copyStatus === 'downloaded'
          ? APP_ERROR_BOUNDARY_COPY.copyDownloaded
          : this.state.copyStatus === 'failed'
            ? APP_ERROR_BOUNDARY_COPY.copyFailed
            : '';

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-app p-6 text-primary"
        role="alert"
      >
        <div className="w-[min(480px,100%)] rounded border border-border bg-panel-raised p-5 shadow-xl shadow-black/40">
          <h1 className="text-[14px] font-semibold text-primary">{APP_ERROR_BOUNDARY_COPY.heading}</h1>
          <p className="mt-2 text-[12px] leading-5 text-secondary">{APP_ERROR_BOUNDARY_COPY.body}</p>
          <p
            aria-atomic="true"
            aria-live="polite"
            className={copyMessage ? 'mt-3 text-[12px] leading-4 text-secondary' : 'sr-only'}
            role="status"
          >
            <span data-diagnostic-copy-generation={this.state.copyGeneration} key={this.state.copyGeneration}>
              {copyMessage}
            </span>
          </p>
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              className="btn btn-quiet focus-ring mo-press min-h-8 rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary transition-colors duration-150 ease-pro hover:bg-button-fill-hover [@media(pointer:coarse)]:min-h-11"
              onClick={this.handleCopy}
              type="button"
            >
              Copy diagnostic details
            </button>
            <button
              className="btn btn-solid focus-ring mo-press min-h-8 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-on-action transition-colors duration-150 ease-pro hover:bg-action-hover [@media(pointer:coarse)]:min-h-11"
              onClick={this.handleReload}
              type="button"
            >
              Reload
            </button>
          </div>
        </div>
      </div>
    );
  }
}
