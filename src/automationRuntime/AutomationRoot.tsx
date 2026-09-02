import { AutomationBridge } from '@/automationRuntime/AutomationBridge';
import { AutomationJobCoordinatorProvider } from '@/automationRuntime/AutomationJobCoordinatorProvider';

/**
 * Everything the automation subsystem needs mounted at boot, in one lazily
 * loaded chunk: the durable job coordinator and the browser-API bridge.
 *
 * Both used to be static imports in `AppShell`, with the coordinator wrapping
 * the entire application tree. That pinned ~930 kB (raw) of
 * `src/lib/automation` — the recipe registry, the jobs database and coordinator,
 * the agent and responses protocols, the AI-treatment planner — into the entry
 * chunk of every cold boot, including the overwhelming majority that never
 * touch automation at all.
 *
 * Neither renders UI: the coordinator is a context/channel host and the bridge
 * publishes `window.gimpshopAutomation`, a manifest element, a readiness
 * attribute, and a DOM-event gateway. So the subtree can be a sibling of the
 * app rather than an ancestor, and `AppShell` mounts it unconditionally and
 * immediately behind a null-fallback `Suspense`. Queued jobs still resume on a
 * plain page load with no automation surface opened — the deferral is a chunk
 * boundary, not a behaviour change.
 */
export function AutomationRoot() {
  return (
    <AutomationJobCoordinatorProvider>
      <AutomationBridge />
    </AutomationJobCoordinatorProvider>
  );
}
