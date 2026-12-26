import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { busyWorkAnnouncement, openingDocumentBusyLabel } from '@/ui/canvas/busyOverlayCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { useOpeningWait } from '@/ui/primitives/useOpeningWait';

const PLACE_FILL = { panels: 'bg-panel', options: 'bg-panel-raised', status: 'bg-app', photo: 'bg-panel-raised', steps: 'bg-panel' } as const;

/**
 * Lies over what still tells of the photo being left once another one is in front, and goes the moment that one is open. The
 * frame is inert then, so nothing under it can be pressed. It keeps `.wait-quiet`'s CSS delay so a busy main thread still
 * reveals it: 400 ms (`--mo-wait-opening`, matching `OPENING_NOTICE_DELAY_MS`) when a photo is not loaded yet, and 1000 ms
 * (`--mo-wait-switch`) when switching to a tab already in memory so ordinary switches never flash "Opening…".
 */
export function PhotoOnItsWay({ place }: { place: keyof typeof PLACE_FILL }) {
  const heldId = useEditorStore((state) => state.document?.id);
  const waitingTab = useDocumentTabsStore((state) => {
    if (!state.busy || heldId === undefined) return null;
    const frontId = tabInFront(state);
    // A photo being opened belongs to no tab yet: only one that is another tab's own is behind.
    const holder = state.tabs.find((tab) => tab.session?.document?.id === heldId);
    if (!holder || holder.id === frontId) return null;
    return state.tabs.find((tab) => tab.id === frontId) ?? null;
  });
  const said = useOpeningWait() !== null;
  if (waitingTab === null) return null;
  const loadedInMemory = waitingTab.session?.document != null;
  const delayClass = loadedInMemory ? '[--mo-wait:var(--mo-wait-switch)]' : '[--mo-wait:var(--mo-wait-opening)]';
  return (
    <div key={waitingTab.id} aria-hidden="true"
      className={`wait-quiet ${delayClass} absolute inset-0 z-30 grid place-items-center rounded-[inherit]`}
      data-photo-wait={place}>
      <div className={`absolute inset-0 rounded-[inherit] opacity-90 ${PLACE_FILL[place]}`} />
      {place === 'panels' && !said ? (
        <p className="relative flex max-w-full items-center gap-2 px-6 text-[12px] text-secondary">
          <BusyMark size={14} />
          <span className="min-w-0 truncate">{busyWorkAnnouncement(openingDocumentBusyLabel(waitingTab.displayTitle ?? waitingTab.title))}</span>
        </p>
      ) : null}
    </div>
  );
}
