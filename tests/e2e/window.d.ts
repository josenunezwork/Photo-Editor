import type { GimpshopAutomationApi } from '@/automationRuntime/AutomationBridge';

declare global {
  interface Window {
    gimpshopAutomation?: GimpshopAutomationApi;
  }
}

export {};
