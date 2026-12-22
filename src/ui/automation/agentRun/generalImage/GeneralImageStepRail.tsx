/**
 * On a lone first step the rail (and Undo) only lead back to the original, so they wait; they return once there is a
 * second step or the person has stepped back (for example by typing "undo that"), which keeps Step 1 one click away.
 */
export function generalImageStepRailHidden(count: number, selected: number): boolean {
  return count < 2 && selected === count;
}
