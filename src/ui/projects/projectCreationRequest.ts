// Start hands the explicit create gesture to the on-demand Projects surface.
let requested = false;
// Bumped on each request so an already-mounted Projects list re-renders and takes it (File ▸ New Project… on Projects).
let requestCount = 0;
const listeners = new Set<() => void>();
export function requestProjectCreation(): void {
  requested = true;
  requestCount += 1;
  listeners.forEach(listener => listener());
}
export function cancelProjectCreationRequest(): void { requested = false; }
export function takeProjectCreationRequest(): boolean {
  const next = requested;
  requested = false;
  return next;
}
export function subscribeProjectCreationRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function projectCreationRequestCount(): number { return requestCount; }
