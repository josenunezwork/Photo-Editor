// Start hands the explicit create gesture to the on-demand Projects surface.
let requested = false;
export function requestProjectCreation(): void { requested = true; }
export function cancelProjectCreationRequest(): void { requested = false; }
export function takeProjectCreationRequest(): boolean {
  const next = requested;
  requested = false;
  return next;
}
