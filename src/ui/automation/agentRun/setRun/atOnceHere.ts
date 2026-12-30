import { sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import { readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';

const GB = 1024 ** 3, SMALL_MAC = 8;
/** What this Mac does of a set at once. */
export const atOnceHere = (): SideBySide => sideBySide(navigator.hardwareConcurrency || 1, (readDeviceMemoryGb() ?? SMALL_MAC) * GB);
