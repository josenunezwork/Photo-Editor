import { useHasUnseenNews } from './whatsNewStore';

/** The quiet mark at Help while something new has not been looked at. */
export function WhatsNewDot() {
  return useHasUnseenNews() ? <span aria-hidden="true" className="pointer-events-none absolute right-0.5 top-1 h-1.5 w-1.5 rounded-full bg-accent" data-whats-new-dot="true" /> : null;
}
