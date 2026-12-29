/** Programs a person kept as buttons. They run again in the program box, and no model is asked. */
import { isRecord } from '@/lib/guards';

/** On the list of kept things through its family `gimpshop:` (localStores.ts), so “erase everything” finds it. */
const KEY = 'gimpshop:program-buttons-v1';
const MOST = 40;

export interface ProgramButton { readonly id: string; readonly name: string; readonly program: string }

const isButton = (value: unknown): value is ProgramButton => isRecord(value) && [value.id, value.name, value.program].every(one => typeof one === 'string' && one !== '');

export function programButtons(): readonly ProgramButton[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept) ? kept.filter(isButton).slice(0, MOST) : [];
  } catch { return []; }
}

/** Reads what is kept first, so that a second window's button is not lost. False when there is no room for it. */
export function changeProgramButtons(change: (kept: readonly ProgramButton[]) => readonly ProgramButton[]): boolean {
  const next = change(programButtons());
  if (next.length > MOST) return false;
  try { localStorage.setItem(KEY, JSON.stringify(next)); return true; } catch { return false; }
}
