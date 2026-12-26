import { DoorMark } from '@/ui/primitives/DoorMark';

/** The quiet mark at Help while something new has not been looked at. */
export function WhatsNewDot() {
  return <DoorMark className="pointer-events-none absolute right-0.5 top-1" data-whats-new-dot="true" />;
}
