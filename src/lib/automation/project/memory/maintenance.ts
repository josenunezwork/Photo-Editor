import { SpatialMaskStore } from '@/lib/automation/spatial/spatialMaskStore';
import { AutomationMemoryDatabase } from './database';

export async function collectLocalAutomationStores(): Promise<void> {
  await Promise.allSettled([new AutomationMemoryDatabase().garbageCollect(), new SpatialMaskStore().garbageCollect()]);
}
