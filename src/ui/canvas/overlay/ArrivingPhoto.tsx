import { useEffect, useId, useRef, useState } from 'react';

import type { HubOpenTransitionFrame } from '@/lib/shell/hubOpenTransition';
import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import { CHECKER_CELL, CHECKER_DARK, CHECKER_LIGHT } from './canvasChecker';

interface Props {
  readonly document: Document;
  readonly frame: HubOpenTransitionFrame;
  readonly viewport: Viewport;
}
type Box = Readonly<{ left: number; top: number; width: number; height: number }>;

const COVER = 'pointer-events-none absolute inset-0 z-[6] overflow-hidden bg-canvas';
const TILE = CHECKER_CELL * 2;
const grey = (value: number) => `rgb(${value} ${value} ${value})`;

/**
 * The picture that stands in for a photo until the canvas has drawn it. The canvas beneath still holds the photo being
 * left, so this covers all of it: a picture laid on alone shows the old photo around a smaller or moved one, and through
 * a see-through one.
 */
export function ArrivingPhoto({ document, frame, viewport }: Props) {
  // Until its own document is the open one, the live view belongs to the photo being left.
  const view = frame.viewport && frame.documentId !== document.id ? frame.viewport : viewport;
  const box: Box = {
    left: view.panX,
    top: view.panY,
    width: (frame.width || document.width) * view.zoom,
    height: (frame.height || document.height) * view.zoom,
  };
  if (frame.viewport) return <ArrivingTabPhotos box={box} src={frame.src} />;
  // Projects has just shown this same picture in this same place, so it is there from the first frame.
  return (
    <div aria-hidden="true" className={COVER} data-arriving-photo="hub">
      <img alt="" className="absolute max-w-none select-none" data-hub-open-preview="true" draggable={false} src={frame.src} style={box} />
    </div>
  );
}

/** When another photo is asked for on the way, the picture before it stays until the next one can take over. */
function ArrivingTabPhotos({ box, src }: Readonly<{ box: Box; src: string }>) {
  const [shown, setShown] = useState<Readonly<{ box: Box; src: string }> | null>(null);
  return (
    <>
      {shown && shown.src !== src ? <ArrivingTabPhoto box={shown.box} key={shown.src} src={shown.src} /> : null}
      <ArrivingTabPhoto box={box} key={src} onReady={() => { setShown({ box, src }); }} src={src} />
    </>
  );
}

/** Drawn, so the browser has the picture on the graphics card, but too faint to change a pixel. */
const UNSEEN = 0.001;

/**
 * Shows nothing until its picture is ready, so the photo being left stays whole until then. The browser paints a
 * picture a frame or more after the page it belongs to, and the squares would flash alone: so it is first drawn unseen
 * for two frames. It is a canvas because an <img> may be decoded again, and be late again, when it is revealed.
 */
function ArrivingTabPhoto({ box, onReady, src }: Readonly<{ box: Box; onReady?: () => void; src: string }>) {
  const filterId = useId();
  const pictureRef = useRef<HTMLCanvasElement>(null);
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const readyRef = useRef(onReady);
  useEffect(() => { readyRef.current = onReady; });
  useEffect(() => {
    let current = true;
    const prepare = async () => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const bitmap = await createImageBitmap(image);
      const picture = pictureRef.current;
      const context = current ? picture?.getContext('bitmaprenderer') : null;
      if (!picture || !context) { bitmap.close(); return; }
      picture.width = bitmap.width;
      picture.height = bitmap.height;
      context.transferFromImageBitmap(bitmap);
      requestAnimationFrame(() => requestAnimationFrame(() => { if (current) { setReadySrc(src); readyRef.current?.(); } }));
    };
    prepare().catch(() => { /* Without a picture the photo being left stays until the canvas draws the new one. */ });
    return () => { current = false; };
  }, [src]);
  return (
    <div aria-hidden="true" className={COVER} data-arriving-photo="tab" style={{ opacity: readySrc === src ? 1 : UNSEEN }}>
      {/* The canvas mixes a see-through photo with its squares in linear light; a CSS background mixes in sRGB, and the
          photo would change brightness when the canvas takes over. */}
      <svg className="absolute h-0 w-0">
        <filter colorInterpolationFilters="linearRGB" filterUnits="userSpaceOnUse" height="100%" id={filterId} primitiveUnits="userSpaceOnUse" width="100%" x="0" y="0">
          <feFlood floodColor={grey(CHECKER_LIGHT)} height={TILE} result="light" width={TILE} x="0" y="0" />
          <feFlood floodColor={grey(CHECKER_DARK)} height={CHECKER_CELL} result="first" width={CHECKER_CELL} x="0" y="0" />
          <feFlood floodColor={grey(CHECKER_DARK)} height={CHECKER_CELL} result="second" width={CHECKER_CELL} x={CHECKER_CELL} y={CHECKER_CELL} />
          <feMerge height={TILE} result="tile" width={TILE} x="0" y="0">
            <feMergeNode in="light" /><feMergeNode in="first" /><feMergeNode in="second" />
          </feMerge>
          <feTile height={box.height} in="tile" result="squares" width={box.width} x={box.left} y={box.top} />
          <feMerge><feMergeNode in="squares" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </svg>
      <div className="absolute inset-0 overflow-hidden" style={{ filter: `url(#${CSS.escape(filterId)})` }}>
        <canvas className="absolute max-w-none" ref={pictureRef} style={box} />
      </div>
    </div>
  );
}
