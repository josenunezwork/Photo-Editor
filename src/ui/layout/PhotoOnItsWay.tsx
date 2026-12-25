import { tabInFront, useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { busyWorkAnnouncement, openingDocumentBusyLabel } from '@/ui/canvas/busyOverlayCopy';
import { BusyMark } from '@/ui/primitives/BusyMark';
import { useOpeningWait } from '@/ui/primitives/useOpeningWait';

const PLACE_FILL = { panels: 'bg-panel', options: 'bg-panel-raised', status: 'bg-app', photo: 'bg-panel-raised', steps: 'bg-panel' } as const;

/**
 * Lies over what still tells of the photo being left once another one is in front, and goes the moment that one is open. The
 * frame is inert then, so nothing under it can be pressed. It stands in a `relative` place, and keeps `wait-quiet`'s pause, so
 * a quick change shows nothing.
 */
export function PhotoOnItsWay({ place }: { place: keyof typeof PLACE_FILL }) {
  const heldId = useEditorStore((state) => state.document?.id);
  const name = useDocumentTabsStore((state) => {
    if (!state.busy || heldId === undefined) return null;
    const frontId = tabInFront(state);
    // A photo being opened belongs to no tab yet: only one that is another tab's own is behind.
    const holder = state.tabs.find((tab) => tab.session?.document?.id === heldId);
    if (!holder || holder.id === frontId) return null;
    const front = state.tabs.find((tab) => tab.id === frontId);
    return front ? front.displayTitle ?? front.title : null;
  });
  const said = useOpeningWait() !== null;
  if (name === null) return null;
  return (
    <div aria-hidden="true" className="wait-quiet absolute inset-0 z-30 grid place-items-center rounded-[inherit]" data-photo-wait={place}>
      <div className={`absolute inset-0 rounded-[inherit] opacity-90 ${PLACE_FILL[place]}`} />
      {place === 'panels' && !said ? (
        <p className="relative flex max-w-full items-center gap-2 px-6 text-[12px] text-secondary">
          <BusyMark size={14} />
          <span className="min-w-0 truncate">{busyWorkAnnouncement(openingDocumentBusyLabel(name))}</span>
        </p>
      ) : null}
    </div>
  );
}
