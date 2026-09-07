import type { GimpshopAutomationApi } from '@/automationRuntime/AutomationBridge';

declare global {
  interface Window {
    gimpshopAutomation?: GimpshopAutomationApi;
    /**
     * Where a case parks the release returned by the development-only
     * `window.__gimpshopSeriesRunnerHold()`; a function cannot cross the
     * `page.evaluate` boundary, so it stays in page scope.
     */
    __gimpshopSeriesRunnerReleaseHold?: () => void;
  }
}

export {};
