import { useEffect, useRef, useState } from 'react';

import { NOTICE_KINDS, type EditorNotification } from '@/lib/platform/notifications';

import { withFullStop } from './notificationCenterCopy';

// A region that mounts already holding text is often not read, so the text follows the mount.
const ANNOUNCE_DELAY_MS = 100;
const ANNOUNCEMENT_LIFETIME_MS = 1000;

interface Announcement {
  readonly id: number;
  readonly text: string;
  readonly urgent: boolean;
}

/**
 * The only live region for toasts. Each notice is read once, when it first concerns the open photo:
 * errors interrupt, the rest wait their turn. A repeat merged into a card (`count`), a card returning
 * to the stack and a switch between photos say nothing.
 */
export function NotificationAnnouncer({ active }: { active: readonly EditorNotification[] }) {
  const heard = useRef(new Set<number>());
  const standing = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  const [spoken, setSpoken] = useState<readonly Announcement[]>([]);

  useEffect(() => {
    const fresh = active.filter((item) => !heard.current.has(item.id));
    for (const item of fresh) heard.current.add(item.id);
    // Two failures merged before the first was read still need reading, so a repeat is silent only over its standing card.
    const added = fresh.filter((item) => (item.count ?? 1) === 1 || !standing.current.has(item.tone + item.message)).map((item): Announcement => ({
      id: item.id, text: withFullStop(item.message), urgent: NOTICE_KINDS[item.tone].isFailure,
    }));
    standing.current = new Set(active.map((item) => item.tone + item.message));
    if (added.length === 0) return;
    const later = (run: () => void, delay: number) => {
      const handle = window.setTimeout(() => { timers.current.delete(handle); run(); }, delay);
      timers.current.add(handle);
    };
    later(() => {
      setSpoken((current) => [...current, ...added]);
      later(() => setSpoken((current) => current.filter((item) => !added.includes(item))), ANNOUNCEMENT_LIFETIME_MS);
    }, ANNOUNCE_DELAY_MS);
  }, [active]);

  useEffect(() => {
    const pending = timers.current;
    const ids = heard.current;
    return () => {
      for (const handle of pending) window.clearTimeout(handle);
      pending.clear();
      ids.clear();
    };
  }, []);

  return (
    <div className="sr-only" data-notification-announcer="true">
      {([true, false] as const).map((urgent) => (
        <div aria-live={urgent ? 'assertive' : 'polite'} aria-relevant="additions" key={String(urgent)}>
          {spoken.filter((item) => item.urgent === urgent).map((item) => <p key={item.id}>{item.text}</p>)}
        </div>
      ))}
    </div>
  );
}
