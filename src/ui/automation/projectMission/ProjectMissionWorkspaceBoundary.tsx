import { retryableLazy } from '@/lib/platform/retryableLazy';
import { Component, Suspense, useMemo, useState, type ReactNode } from 'react';

import { isModulePreloadError } from '@/lib/platform/errorLog';
import type { ProjectMissionWorkspaceProps } from './ProjectMissionWorkspace';

export class ProjectMissionLoadBoundary extends Component<{
  readonly children: ReactNode;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly retryKey: number;
}, { readonly error: Error | null }> {
  state: { readonly error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { readonly error: Error } {
    return { error };
  }

  componentDidUpdate(previous: Readonly<{ retryKey: number }>): void {
    if (previous.retryKey !== this.props.retryKey && this.state.error) this.setState({ error: null });
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children;
    if (!isModulePreloadError(this.state.error)) throw this.state.error;
    return <section aria-labelledby="project-mission-load-title" className="space-y-4 rounded border border-warn-border bg-warn-surface p-4" role="status">
      <div>
        <h2 className="text-[14px] font-semibold text-primary" id="project-mission-load-title">Batch Treatment Needs to Load</h2>
        <p className="mt-2 text-[12px] leading-5 text-secondary">The local matcher needs to load once while you’re online. No match set was frozen, no provider was contacted, and no document or job was changed.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button autoFocus className="focus-ring min-h-11 rounded border border-action-border bg-action px-3 text-[12px] font-medium text-white hover:bg-action-hover" onClick={this.props.onRetry} type="button">Try Batch Treatment Again</button>
        <button className="focus-ring min-h-11 rounded border border-border px-3 text-[12px] text-primary hover:bg-hover" onClick={this.props.onBack} type="button">Back to AI Treatment</button>
      </div>
    </section>;
  }
}

/** First-use host; reminting React.lazy gives a failed fetch one bounded retry. */
export function LazyProjectMissionWorkspace(props: ProjectMissionWorkspaceProps) {
  const [attempt, setAttempt] = useState(0);
  const Workspace = useMemo(() => {
    // The attempt is a behavior-bearing invalidation token: a rejected lazy
    // import caches its rejection, so retry must mint a fresh lazy payload.
    void attempt;
    return retryableLazy(async () => ({
      default: (await import('./ProjectMissionWorkspace')).ProjectMissionWorkspace,
    }));
  }, [attempt]);
  return <ProjectMissionLoadBoundary onBack={props.onBack} onRetry={() => setAttempt((value) => value + 1)} retryKey={attempt}>
    <Suspense fallback={<section aria-live="polite" className="rounded border border-border bg-panel-raised p-4 text-[12px] text-secondary" role="status">Loading Batch Treatment…</section>}>
      <Workspace {...props} />
    </Suspense>
  </ProjectMissionLoadBoundary>;
}
