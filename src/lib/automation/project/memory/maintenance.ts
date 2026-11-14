import { AutomationMemoryDatabase } from './database';

export async function collectLocalAutomationStores(): Promise<void> {
  await new AutomationMemoryDatabase().garbageCollect();
}
