import { memo, useLayoutEffect, useRef, useState } from 'react';
import { PhotoPlate } from './PhotoPlate';

export const CanvasZoomReadout = memo(function CanvasZoomReadout({
  controllerRef,
}: {
  controllerRef: { current: ((zoom: number) => void) | null };
}) {
  const [zoomReadout, setZoomReadout] = useState<number | null>(null);
  const timeoutRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    controllerRef.current = (zoom: number) => {
      setZoomReadout(zoom);
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = window.setTimeout(() => setZoomReadout(null), 700);
    };

    return () => {
      controllerRef.current = null;
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [controllerRef]);

  if (zoomReadout === null) {
    return null;
  }

  return (
    <PhotoPlate className="absolute left-1/2 top-9 z-[12] -translate-x-1/2" text={Math.round(zoomReadout * 100).toString() + '%'} />
  );
});
