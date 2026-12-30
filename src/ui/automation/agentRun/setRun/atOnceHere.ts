import { desksAtOnce, sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import { readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';

const GB = 1024 ** 3, SMALL_MAC = 8;
const memoryHere = (): number => (readDeviceMemoryGb() ?? SMALL_MAC) * GB;
/** What this Mac does of a set at once. */
export const atOnceHere = (): SideBySide => sideBySide(navigator.hardwareConcurrency || 1, memoryHere());
export const onceAtOnceHere = (): { readonly photos: number; readonly desks: number } => { const most = desksAtOnce(memoryHere()); return { photos: most, desks: most }; };
