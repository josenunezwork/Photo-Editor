import { Component, Fragment, type ErrorInfo, type ReactNode } from 'react';
import { recordDiagnostic } from '@/lib/platform/errorLog';
import { DOCK_PANEL_BOUNDARY_COPY as COPY } from './dockPanelBoundaryCopy';

interface DockPanelBoundaryProps {
  readonly name: string;
  readonly children: ReactNode;
}

/**
 * A docked panel that throws while rendering fails inside its own seat. Without this the defect reaches
 * AppErrorBoundary, which replaces the whole editor (canvas and open photos included) because one list
 * broke. Try Again remounts the panel's subtree from the stores, so a panel that still throws fails here again.
 */
export class DockPanelBoundary extends Component<DockPanelBoundaryProps, { error: Error | null; attempt: number }> {
  state = { error: null as Error | null, attempt: 0 };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    const stack = [error.stack ?? '', info.componentStack ? 'Component stack:' + info.componentStack.trim() : ''].filter(Boolean).join('\n\n');
    recordDiagnostic({ kind: 'boundary', message: error.name + ': ' + error.message, ...(stack ? { stack } : {}) });
  }
  private retry = () => { this.setState(({ attempt }) => ({ error: null, attempt: attempt + 1 })); };
  render(): ReactNode {
    if (!this.state.error) return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
    return <div className="space-y-2 p-3 text-[12px]">
      <p role="alert" className="leading-5 text-secondary">{COPY.message(this.props.name)}</p>
      <button type="button" className="btn btn-quiet focus-ring mo-press inline-flex min-h-7 items-center justify-center rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={this.retry}>{COPY.retry}</button>
    </div>;
  }
}
