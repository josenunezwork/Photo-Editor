import { useEffect, useState, type ComponentType } from 'react';

/**
 * Loads the browser-API bridge in its own chunk, which the service worker stores in the background rather than at
 * install. Not `lazy()`: a rejected load would reach the boundary around the root, show its notice and take
 * the job coordinator down with it. A failed load stays silent instead, and is tried again when the connection returns.
 */
function AutomationBridgeSeat() {
  const [Bridge, setBridge] = useState<ComponentType | null>(null);

  useEffect(() => {
    if (Bridge) return undefined;
    let isMounted = true;
    const load = () => {
      void import('@/automationRuntime/AutomationBridge').then(
        ({ AutomationBridge }) => { if (isMounted) setBridge(() => AutomationBridge); },
        () => undefined,
      );
    };
    load();
    window.addEventListener('online', load);
    return () => {
      isMounted = false;
      window.removeEventListener('online', load);
    };
  }, [Bridge]);

  return Bridge ? <Bridge /> : null;
}

/**
 * Everything the automation subsystem needs mounted at boot: the durable job
 * coordinator, and the seat that loads the browser-API bridge right after it.
 * The coordinator comes in the chunk of the code that runs a project's jobs,
 * which the service worker stores in the background like all else a run needs.
 *
 * Neither may become a static import in `AppShell`: that pins ~930 kB (raw) of
 * `src/lib/automation` — the recipe registry, the jobs database and coordinator,
 * the agent and responses protocols, the AI-treatment planner — into the entry
 * chunk of every cold boot, including the overwhelming majority of boots that
 * never touch automation at all.
 *
 * Neither renders UI: the coordinator is a context/channel host and the bridge
 * publishes `window.gimpshopAutomation`, a manifest element, a readiness
 * attribute, and a DOM-event gateway. So the subtree can be a sibling of the
 * app rather than an ancestor, and `AppShell` mounts it on every visit, just
 * after the first screen is drawn, behind a null-fallback `Suspense`. Queued
 * jobs still resume on a plain page load with no automation surface opened.
 */
export async function loadAutomationRoot(): Promise<{ default: ComponentType }> {
  const { AutomationJobCoordinatorProvider } = await import('@/automationRuntime/AutomationJobCoordinatorProvider');
  return {
    default: function AutomationRoot() {
      return (
        <AutomationJobCoordinatorProvider>
          <AutomationBridgeSeat />
        </AutomationJobCoordinatorProvider>
      );
    },
  };
}
