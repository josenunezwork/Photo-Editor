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

interface AppErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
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
  body: 'The editor hit an unexpected error and stopped rendering. GIMPshop Web keeps a crash-recovery checkpoint for each edited tab, and reloading offers to restore it — a tab whose status bar read Not protected has none. A restored tab uses 8-bit pixels and starts with empty undo history. Copy the diagnostic details for a bug report, then reload.',
  heading: 'Something went wrong',
} as const;

async function copyDiagnostics(): Promise<void> {
  const text = serializeDiagnostics();

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall through to the textarea fallback below */
    }
  }

  if (typeof document !== 'undefined') {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } finally {
      document.body.removeChild(textarea);
    }
  }
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  constructor(props: AppErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { hasError: true, error };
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
    void copyDiagnostics();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-app p-6 text-primary"
        role="alert"
      >
        <div className="w-[min(480px,100%)] rounded border border-border bg-panel-raised p-5 shadow-xl shadow-black/40">
          <h1 className="text-[14px] font-semibold text-primary">{APP_ERROR_BOUNDARY_COPY.heading}</h1>
          <p className="mt-2 text-[12px] leading-5 text-secondary">{APP_ERROR_BOUNDARY_COPY.body}</p>
          {this.state.error ? (
            <pre className="mt-3 max-h-32 overflow-auto rounded border border-border bg-app px-2.5 py-2 text-[11px] leading-4 text-secondary">
              {this.state.error.name + ': ' + this.state.error.message}
            </pre>
          ) : null}
          <div className="mt-4 flex items-center justify-end gap-2">
            <button
              className="focus-ring min-h-11 rounded border border-border bg-input px-3 text-[12px] font-medium text-secondary transition-colors duration-150 ease-pro hover:bg-hover hover:text-primary"
              onClick={this.handleCopy}
              type="button"
            >
              Copy diagnostic details
            </button>
            <button
              className="focus-ring min-h-11 rounded border border-action-border bg-action ring-1 ring-inset ring-action-border px-3 text-[12px] font-semibold text-white transition-colors duration-150 ease-pro hover:bg-action-hover"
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
