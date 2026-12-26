import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { formatZoomPercent } from '@/lib/shell/viewportZoom';
import { useEditorStore } from '@/state/editorStore';
import { MOTION_MS, motionStill, usePresence } from '@/ui/primitives/motion';

import { PhotoPlate } from './PhotoPlate';

export const CanvasZoomReadout = memo(function CanvasZoomReadout({
  controllerRef,
}: {
  controllerRef: { current: ((zoom: number) => void) | null };
}) {
  const [visible, setVisible] = useState(false);
  const timeoutRef = useRef<number | null>(null);

  const { mounted, leaving } = usePresence(visible, MOTION_MS.exit);
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!mounted || motionStill()) {
      setEntered(false);
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(frame);
  }, [mounted]);
  // Follow live viewport.zoom while shown so this pill agrees with the bottom zoom bar and status bar during a glide.
  const liveZoom = useEditorStore((state) => (mounted ? state.viewport.zoom : 1));

  useLayoutEffect(() => {
    controllerRef.current = () => {
      setVisible(true);
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = window.setTimeout(() => setVisible(false), 700);
    };

    return () => {
      controllerRef.current = null;
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [controllerRef]);

  if (!mounted) {
    return null;
  }

  // Transition opacity rather than swapping keyframe animations so exit holds opacity 0 until unmount
  // and zooming again mid-fade reverses smoothly from the current opacity without blinking.
  const shown = !leaving && (entered || motionStill());
  return (
    <PhotoPlate
      className={`absolute left-1/2 top-9 z-[12] -translate-x-1/2 transition-opacity duration-[var(--mo-exit)] motion-reduce:transition-none ${shown ? 'opacity-100 ease-out' : 'opacity-0 ease-in'}`}
      text={formatZoomPercent(liveZoom) + '%'}
    />
  );
});
