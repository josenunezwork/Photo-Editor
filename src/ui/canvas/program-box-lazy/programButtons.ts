/** Programs a person kept as buttons. They run again in the program box, and no model is asked. */
import { isRecord } from '@/lib/guards';
import { storedText, storeText } from '@/lib/platform/storedList';

/** On the list of kept things through its family `gimpshop:` (localStores.ts), so “erase everything” finds it. */
const KEY = 'gimpshop:program-buttons-v1';
const MOST = 40;

export interface ProgramButton { readonly id: string; readonly name: string; readonly program: string }

const isButton = (value: unknown): value is ProgramButton => isRecord(value) && [value.id, value.name, value.program].every(one => typeof one === 'string' && one !== '');

/** A list that cannot be read is put here before a new one takes its place. */
const DAMAGED = `${KEY}-damaged`;
/** `others`: what a newer app keeps in the same list. This one cannot show it, and hands it on as it is. Null when there is a list and it cannot be read. */
function readKept(): { readonly buttons: readonly ProgramButton[]; readonly others: readonly unknown[] } | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(kept)) return null;
    const buttons = kept.filter(isButton).slice(0, MOST), shown = new Set<unknown>(buttons);
    return { buttons, others: kept.filter(one => !shown.has(one)) };
  } catch { return null; }
}

export const programButtons = (): readonly ProgramButton[] => readKept()?.buttons ?? [];

/** Reads what is kept first, so that a second window's button is not lost. False when there is no room for it. */
export function changeProgramButtons(change: (kept: readonly ProgramButton[]) => readonly ProgramButton[]): boolean {
  const kept = readKept(), next = change(kept?.buttons ?? []);
  if (next.length > MOST) return false;
  if (kept === null && !storeText(DAMAGED, storedText(KEY) ?? '', true)) return false;
  return storeText(KEY, JSON.stringify([...next, ...kept?.others ?? []]), true);
}
