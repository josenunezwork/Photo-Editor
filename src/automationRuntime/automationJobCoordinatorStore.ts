import { createContext, useContext, useSyncExternalStore } from 'react';

import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';

/**
 * The entry-safe half of the job-coordinator wiring: the context object, a
 * module-level publication channel, and the consumer hook. Nothing here imports
 * a `src/lib/automation` *value* — the type import above erases — so this module
 * can sit in the eager entry chunk while the provider that fills it does not.
 *
 * Why a channel at all, when React context already exists: the provider mounts
 * inside the lazily-loaded `AutomationRoot`, as a sibling of the app rather than
 * an ancestor of it, so consumers elsewhere in the tree cannot reach it through
 * context alone. Wrapping the whole tree from `AppShell` instead would pull its
 * ~930 kB `src/lib/automation` graph into the entry chunk on every cold boot.
 *
 * Both paths are kept, with context taking precedence:
 * - **Context** serves anything rendered *inside* the provider — `AutomationBridge`,
 *   and unit tests that wrap a component in `AutomationJobCoordinatorProvider`.
 *   Those consumers see the value on their very first render, exactly as before.
 * - **The channel** serves consumers mounted outside it — `AutomationPanel`,
 *   `AutomationJobsDialog`, `AutomationWorkspaceHost`. Each of those lives in a
 *   lazily-loaded chunk opened by a user action long after boot, so the value is
 *   always published by the time they render.
 */
export const AutomationJobCoordinatorContext = createContext<AutomationJobCoordinatorContextValue | null>(null);

let publishedCoordinator: AutomationJobCoordinatorContextValue | null = null;
let activeAutomationJobInTab = false;
const subscribers = new Set<() => void>();

/**
 * Whether an automation batch job is currently executing in this tab. Kept here
 * (off the automation runtime graph) so AppShell can warn before reloading for
 * an update without pulling automation code into the entry chunk.
 */
export function hasActiveAutomationJobInTab(): boolean {
  return activeAutomationJobInTab;
}

/** Record whether this tab currently holds a running automation job lease. */
export function setActiveAutomationJobInTab(active: boolean): void {
  activeAutomationJobInTab = active;
}

function subscribe(onStoreChange: () => void): () => void {
  subscribers.add(onStoreChange);
  return () => {
    subscribers.delete(onStoreChange);
  };
}

function readPublishedCoordinator(): AutomationJobCoordinatorContextValue | null {
  return publishedCoordinator;
}

/**
 * The published coordinator at the moment of a click, or `null` while `AutomationRoot` has not loaded. For a control
 * outside the provider that acts on a job the runner already owns (the project band's Stop), so it never throws.
 */
export function publishedAutomationJobCoordinator(): AutomationJobCoordinatorContextValue | null {
  return publishedCoordinator;
}

/**
 * Publish (or, with `null`, retract) the coordinator for consumers outside the
 * provider's subtree. Called from the provider's layout effect so the value is
 * live before the browser paints the commit that mounted it.
 */
export function publishAutomationJobCoordinator(value: AutomationJobCoordinatorContextValue | null): void {
  if (publishedCoordinator === value) return;
  publishedCoordinator = value;
  for (const notify of subscribers) notify();
}

/**
 * Whether a coordinator is published yet, for the one consumer that mounts at
 * boot rather than on a user action: `AutomationWorkspaceHost`, which `AppShell`
 * renders unconditionally and which therefore races the lazy `AutomationRoot`
 * it depends on. Gating its mount on this flag keeps the host exactly where it
 * is in the tree — deliberately above `CanvasView`, and inside `TooltipProvider`
 * — instead of relocating it into `AutomationRoot` to inherit the context.
 *
 * Every other consumer opens from a user action long after boot and needs no
 * gate. If `AutomationRoot` never loads, the host simply never mounts, which is
 * the same degradation as the bridge reporting itself detached.
 */
export function useAutomationJobCoordinatorPublished(): boolean {
  return useSyncExternalStore(subscribe, readPublishedCoordinator, readPublishedCoordinator) !== null;
}

export function useAutomationJobCoordinator(): AutomationJobCoordinatorContextValue {
  const contextValue = useContext(AutomationJobCoordinatorContext);
  // Subscribed unconditionally: hooks cannot be called behind a branch, and a
  // consumer that starts outside the provider must re-render when the lazy
  // `AutomationRoot` finishes loading and publishes.
  const published = useSyncExternalStore(subscribe, readPublishedCoordinator, readPublishedCoordinator);
  const value = contextValue ?? published;

  if (!value) throw new Error('AutomationJobCoordinatorProvider is missing.');

  return value;
}
