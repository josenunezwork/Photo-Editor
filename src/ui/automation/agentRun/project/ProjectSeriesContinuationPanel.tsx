import { useEffect, useRef, useState } from 'react';
import { SteadyLabel } from '@/ui/primitives/SteadyLabel';
import { ProjectSeriesManifest } from './ProjectSeriesManifest';
import { prepareProjectSeriesContinuationV1, type ProjectSeriesContinuationInputV1 } from './projectSeriesContinuation';
import { PROJECT_SERIES_CONTINUATION_COPY as COPY } from './projectSeriesContinuationCopy';

export interface ProjectSeriesContinuationPanelProps {
  readonly loadRemaining: () => Promise<ProjectSeriesContinuationInputV1 | null>;
}
type Prepared = NonNullable<Awaited<ReturnType<typeof prepareProjectSeriesContinuationV1>>>;
type State = { readonly kind: 'idle' | 'preparing' | 'failed' | 'stopped' } | { readonly kind: 'prepared'; readonly value: Prepared };

export function ProjectSeriesContinuationPanel({ loadRemaining }: ProjectSeriesContinuationPanelProps): JSX.Element {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const session = useRef<{ controller: AbortController; value: Prepared | null } | null>(null);
  const stop = () => { session.current?.controller.abort(); session.current?.value?.release(); session.current = null; };
  useEffect(() => () => { session.current?.controller.abort(); session.current?.value?.release(); session.current = null; }, []);
  const prepare = async () => {
    if (session.current) return;
    const current = { controller: new AbortController(), value: null as Prepared | null };
    session.current = current; setState({ kind: 'preparing' });
    try {
      const input = await loadRemaining();
      if (session.current !== current || current.controller.signal.aborted) return;
      const value = input && await prepareProjectSeriesContinuationV1(input, current.controller.signal);
      if (session.current !== current || current.controller.signal.aborted) { value?.release(); return; }
      if (!value) { stop(); setState({ kind: 'failed' }); return; }
      current.value = value; setState({ kind: 'prepared', value });
    } catch {
      if (session.current === current) { stop(); setState({ kind: 'failed' }); }
    }
  };
  return <section aria-label={COPY.heading} className="mt-3 rounded border border-border bg-panel p-3" data-testid="project-series-continuation">
    <h3 className="text-[13px] font-medium text-primary">{COPY.heading}</h3>
    <p className="mt-2 text-[12px] leading-5 text-secondary">{COPY.introduction}</p>
    <p className="mt-2 text-[11px] leading-5 text-secondary">{COPY.boundary}</p>
    {state.kind === 'prepared' ? <ProjectSeriesManifest prepared={state.value.prepared} intent={state.value.intent} titles={state.value.titles} onAccept={state.value.accept} /> : <button className="btn btn-quiet focus-ring mo-press mt-3 min-h-11 w-full rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" disabled={state.kind === 'preparing'} onClick={() => void prepare()} type="button"><SteadyLabel busy={state.kind === 'preparing'} rest={COPY.prepare} working={COPY.preparing} /></button>}
    {state.kind === 'preparing' || state.kind === 'prepared' ? <button className="btn btn-quiet focus-ring mo-press mt-2 min-h-11 w-full rounded border border-transparent bg-button-fill px-3 text-[12px] font-medium text-primary hover:bg-button-fill-hover" onClick={() => { stop(); setState({ kind: 'stopped' }); }} type="button">{COPY.stop}</button> : null}
    {state.kind === 'failed' || state.kind === 'stopped' ? <p className="mt-2 text-[12px] text-secondary" role="status">{COPY[state.kind]}</p> : null}
  </section>;
}
