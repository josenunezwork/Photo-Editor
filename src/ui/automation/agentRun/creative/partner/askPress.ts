/** When the person pressed Send, for a press that is handed on later: while a photo is read, or after a Keep. */
let pressedAt: number | null = null;

/** `submit` hands the words on in this same call stack. */
export function handOnPress(at: number, submit: () => void): void {
  pressedAt = at;
  try { submit(); } finally { pressedAt = null; }
}
export const pressTime = (): number => pressedAt ?? Date.now();
