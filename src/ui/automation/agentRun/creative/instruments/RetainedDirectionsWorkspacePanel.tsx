import { useEffect, useState, useSyncExternalStore } from 'react';
import { RetainedDirectionDeck } from './RetainedDirectionDeck';
import { createRetainedDirectionsWorkspaceControllerV1, type RetainedDirectionsWorkspaceHostV1 } from './retainedDirectionsWorkspaceController';
import { CREATIVE_RETAINED_DIRECTION_COPY as copy } from './retainedDirectionCopy';

/** The host changes contextKey only when the immutable direction epoch changes. */
export function RetainedDirectionsWorkspacePanel({ host, disabled = false }: {
  readonly host: RetainedDirectionsWorkspaceHostV1;
  readonly disabled?: boolean;
}) {
  return <BoundRetainedDirectionsWorkspacePanel key={host.contextKey} host={host} disabled={disabled} />;
}

function BoundRetainedDirectionsWorkspacePanel({ host, disabled }: {
  readonly host: RetainedDirectionsWorkspaceHostV1;
  readonly disabled: boolean;
}) {
  const [controller] = useState(() => createRetainedDirectionsWorkspaceControllerV1(host));
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => () => controller.cancel(), [controller]);
  const busy = state.status === 'screening' || state.status === 'working';
  const blocked = disabled || busy || state.status === 'stale' || !host.isCurrent();
  const start = state.status === 'idle' || state.status === 'screening' || (state.status === 'unavailable' && state.offers.length === 0);
  return <div className="space-y-2" aria-busy={busy}>
    {start ? <button type="button" className="btn btn-quiet focus-ring mo-press min-h-7 [@media(pointer:coarse)]:min-h-11 rounded border border-transparent bg-button-fill px-3 py-1 text-[12px] font-medium text-primary hover:bg-button-fill-hover"
      disabled={blocked} onClick={() => { if (!blocked) void controller.screen(); }}>{copy.findDirections}</button>
      : <RetainedDirectionDeck offers={state.offers} state={state.retained} disabled={blocked}
        previewReadyCandidateId={state.previewReadyCandidateId} showingReference={state.showingReference}
        onAudition={direction => { if (!blocked) void controller.audition(direction); }}
        onEvent={event => { if (!blocked) controller.event(event); }}
        onShowReference={() => { if (!blocked) void controller.toggleReference(); }}
        onUseAsReference={direction => { if (!blocked) void controller.useAsReference(direction); }} />}
    <p role="status" aria-live="polite" className="text-[12px] text-secondary">{state.status === 'screening' ? copy.screening
      : state.status === 'working' ? copy.previewing : state.status === 'unavailable' ? state.offers.length === 0 && state.screenedDirectionCount < 3 ? copy.screeningUnavailable : copy.unavailable
        : state.status === 'stale' ? copy.stale : state.status === 'ready' && state.screenedDirectionCount < 3 ? copy.partialScreen : ''}</p>
  </div>;
}
