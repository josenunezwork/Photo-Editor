import type { CreativeCritiquePortV1, CreativeCritiqueRequestV1, CreativePlanningPortV1, CreativePlanningRequestV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { requestCreativePlannerCandidatesV1, requestCreativePlannerCritiqueV1 } from '@/lib/automation/agent/creativePlanner/creativePlannerProviderAdapter';

/** One ephemeral session's latest request. It owns no editor state or execution port. */
export function createCreativePlannerCoordinatorV1(
  ports: CreativePlanningPortV1 & CreativeCritiquePortV1,
  isCurrent: (request: CreativePlanningRequestV1 | CreativeCritiqueRequestV1) => boolean,
) {
  let active: AbortController | null = null;
  let generation = 0;

  const stop = (): void => {
    generation++;
    active?.abort();
    active = null;
  };

  async function latest<T>(signal: AbortSignal, run: (localSignal: AbortSignal, stillCurrent: () => boolean) => Promise<T>) {
    stop();
    const localGeneration = generation;
    const controller = new AbortController();
    active = controller;
    const cancel = (): void => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) controller.abort();
    try { return await run(controller.signal, () => generation === localGeneration); }
    finally {
      signal.removeEventListener('abort', cancel);
      if (active === controller) active = null;
    }
  }

  return Object.freeze({
    plan: (request: CreativePlanningRequestV1, signal: AbortSignal) => latest(signal, (localSignal, stillCurrent) =>
      requestCreativePlannerCandidatesV1(request, ports, (snapshot) => stillCurrent() && isCurrent(snapshot), localSignal)),
    review: (request: CreativeCritiqueRequestV1, signal: AbortSignal) => latest(signal, (localSignal, stillCurrent) =>
      requestCreativePlannerCritiqueV1(request, ports, (snapshot) => stillCurrent() && isCurrent(snapshot), localSignal)),
    stop,
  });
}
