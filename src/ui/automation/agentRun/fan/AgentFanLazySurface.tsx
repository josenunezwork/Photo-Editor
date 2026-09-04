import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

import type { AgentFanRefusalPresentationV1 } from '@/lib/automation/agent/local/agentFanCandidates';

/**
 * CR5a — the seam between the keyless intake and the fan
 * (`.codex/cr5-the-fan.md` §3.1, §6.3).
 *
 * Two jobs, both deliberately small.
 *
 * **It carries the refusal down.** The workspace is where the local-planner
 * refusal happens and where the goal, the run id and the source witness live;
 * the intake presentation is where the refusal is rendered. This context is how
 * the first hands the second an already-derived, already-frozen presentation
 * wrapper. It is not a registration API and it grants nothing: the value is a
 * frozen record plus one `onDismiss` callback, and a consumer that finds no
 * provider simply renders nothing.
 *
 * **It keeps the fan behind a dynamic import.** The module below is the only
 * value edge into `fan/index.ts`, and it is an `import()` taken after an
 * eligible refusal has already happened. A run that succeeds — and every
 * provider seat, which can never produce this wrapper at all — fetches none of
 * the fan's strip, state machine, or commit adapter.
 *
 * A rejected import is a contained local outcome, never the app error boundary:
 * the unchanged refusal and its `Show What It Can Do` redirect remain, and the
 * document is untouched.
 */
export type AgentFanModuleV1 = typeof import('@/ui/automation/agentRun/fan');

export interface AgentFanMountV1 {
  readonly presentation: AgentFanRefusalPresentationV1;
  readonly onDismiss: () => void;
}

const AgentFanMountContext = createContext<AgentFanMountV1 | null>(null);

export const AgentFanMountProvider = AgentFanMountContext.Provider;

export function useAgentFanMount(): AgentFanMountV1 | null {
  return useContext(AgentFanMountContext);
}

export interface AgentFanLazySurfaceProps {
  /** Overridable so the boundary can be exercised without a real chunk fetch. */
  readonly load?: () => Promise<AgentFanModuleV1>;
}

/**
 * Renders the fan beneath an unchanged refusal, or nothing at all.
 *
 * Nothing is fetched until a mount exists, and a mount exists only for an
 * eligible keyless refusal on a live document.
 */
export function AgentFanLazySurface({ load }: AgentFanLazySurfaceProps = {}) {
  const mount = useAgentFanMount();
  const [module, setModule] = useState<AgentFanModuleV1 | null>(null);
  const wanted = mount !== null;
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!wanted || module !== null) return;
    let cancelled = false;
    const request = loadRef.current ?? (() => import('@/ui/automation/agentRun/fan'));
    void request().then(
      (resolved) => { if (!cancelled) setModule(resolved); },
      // Contained: the refusal and its redirect are the whole behaviour again.
      () => undefined,
    );
    return () => { cancelled = true; };
  }, [module, wanted]);

  if (!mount || !module) return null;
  return <module.AgentFanHost onDismiss={mount.onDismiss} presentation={mount.presentation} />;
}
