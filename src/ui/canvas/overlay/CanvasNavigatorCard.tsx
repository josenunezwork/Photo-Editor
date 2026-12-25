import { useLayoutEffect, useRef } from 'react';

import { PhotoOnItsWay } from '@/ui/layout/PhotoOnItsWay';
import { NavigatorMap } from '@/ui/panels/NavigatorMap';
import { leaveGhost } from '@/ui/primitives/motion';

import { NAVIGATOR_CARD_STYLE } from './canvasCornerSeats';

/** Shorter than one frame: development StrictMode runs every cleanup once at mount, before the card was drawn. */
const DRAWN_MS = 16;

/** The navigator over the view bar that opened it: nothing but the picture. */
export default function CanvasNavigatorCard() {
  const cardRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const card = cardRef.current;
    const since = performance.now();
    return () => {
      if (!card?.isConnected || performance.now() - since < DRAWN_MS) return;
      // Motion must never break the removal: a failure only means no fade.
      try { leaveGhost(card); } catch { /* no fade */ }
    };
  }, []);

  return (
    <div
      className="floating-material absolute right-3 z-20 rounded-floating p-1 shadow-xl shadow-black/25 ring-1 ring-inset ring-border [animation:mo-reveal_var(--mo-enter)_var(--ease-out)_backwards]"
      data-canvas-navigator="true"
      onPointerDown={(event) => event.stopPropagation()}
      ref={cardRef}
      style={NAVIGATOR_CARD_STYLE}
    >
      <NavigatorMap className="rounded-[calc(var(--radius-floating)-4px)]" maxHeight={168} maxWidth={208} wheelZooms />
      <PhotoOnItsWay place="photo" />
    </div>
  );
}
