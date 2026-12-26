// Start hands the explicit create gesture to the on-demand Projects surface.
let requested = false;
let requestedOpener: HTMLElement | null = null;
// Bumped on each request so an already-mounted Projects list re-renders and takes it (File ▸ New Project… on Projects).
let requestCount = 0;
const listeners = new Set<() => void>();

function captureCreationOpener(): HTMLElement | null {
  if (typeof globalThis.document === 'undefined') return null;
  const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');
  if (trigger instanceof HTMLElement && trigger.closest('[role="menu"]') === null) return trigger;
  const active = globalThis.document.activeElement;
  if (active instanceof HTMLElement && active !== globalThis.document.body && active !== globalThis.document.documentElement
    && active.closest('[role="menu"], [data-radix-menu-content]') === null) return active;
  return null;
}

export function requestProjectCreation(): void {
  requested = true;
  requestedOpener = captureCreationOpener();
  requestCount += 1;
  listeners.forEach(listener => listener());
}
export function cancelProjectCreationRequest(): void {
  requested = false;
  requestedOpener = null;
}
export function takeProjectCreationRequest(): { readonly opener: HTMLElement | null } | null {
  if (!requested) return null;
  const opener = requestedOpener;
  requested = false;
  requestedOpener = null;
  return { opener };
}
export function subscribeProjectCreationRequests(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function projectCreationRequestCount(): number { return requestCount; }
