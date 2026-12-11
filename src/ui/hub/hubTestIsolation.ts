import { vi } from 'vitest';

import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';

/**
 * Per-test isolation for the Project Hub page tests. The project page lazily mounts surfaces (the suggested-look
 * card) that read module-level state: the published job coordinator and the browser's localStorage. A test that
 * relies on whatever an earlier test, or a slower or faster lazy import, left in either is order dependent, so
 * every Hub test resets both here and runs with no coordinator published unless it publishes its own.
 */
export function resetHubModuleState(): void {
  localStorage.clear();
  publishAutomationJobCoordinator(null);
}

/** `resetHubModuleState` plus the browser stubs and store seeds the jsdom Hub page needs; returns the restore. */
export function isolateHubTest(): () => void {
  resetHubModuleState();
  const scrollIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('ResizeObserver', class {
    disconnect() {}
    observe() {}
    unobserve() {}
  });
  useEditorStore.setState({ hubOpen: true, document: null });
  useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false });
  return () => {
    publishAutomationJobCoordinator(null);
    Element.prototype.scrollIntoView = scrollIntoView;
    vi.unstubAllGlobals();
  };
}
