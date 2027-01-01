import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import type { AskLook } from '@/lib/automation/askFace/askFace';
import type { AskLivePicture } from '@/lib/automation/askLive/askLiveEvents';
import { useEditorStore } from '@/state/editorStore';
import { BeforePill, COMPARE_PILL_CLASS } from '@/ui/primitives/beforeCompare';

import { ASK_FACE_COPY as COPY } from './askFaceCopy';

/** The very place of the open photo on the canvas. */
function OnPhoto({ children, className = '', documentId, ...rest }: { readonly documentId: string | null; readonly className?: string; readonly children: ReactNode } & { readonly [K in `data-${string}`]?: string | undefined }) {
  const { panX, panY, zoom } = useEditorStore(state => state.viewport), width = useEditorStore(state => (state.document?.id === documentId ? state.document.width : 0)), height = useEditorStore(state => (state.document?.id === documentId ? state.document.height : 0));
  return width === 0 ? null : <div className={`pointer-events-none absolute z-[7] overflow-hidden ${className}`} style={{ left: panX, top: panY, width: width * zoom, height: height * zoom }} {...rest}>{children}</div>;
}

/** What a step left, whole, where the photo stands. Each passes into the next; the photo itself lies unchanged below it. */
export function AskStageStep({ documentId, isLeaving, picture }: { readonly documentId: string | null; readonly picture: AskLivePicture; /** The result has come and lies under it. */ readonly isLeaving: boolean }) {
  const [shown, setShown] = useState<readonly { readonly nth: number; readonly bitmap: ImageBitmap }[]>([]), nth = useRef(0), all = useRef(shown);
  all.current = shown;
  useEffect(() => {
    let isWanted = true;
    void picture().then((bitmap) => {
      if (!isWanted) { bitmap.close(); return; }
      setShown((before) => { for (const one of before.slice(0, -1)) one.bitmap.close(); return [...before.slice(-1), { nth: nth.current += 1, bitmap }]; });
    }).catch(() => undefined);
    return () => { isWanted = false; };
  }, [picture]);
  useEffect(() => () => { for (const { bitmap } of all.current) bitmap.close(); }, []);
  return shown.length === 0 ? null : <OnPhoto className={`checkerboard ${isLeaving ? 'ask-stage-leaves' : ''}`} data-ask-stage-step="true" documentId={documentId}>
    {shown.map((one, at) => <Drawn className={at > 0 || shown.length === 1 ? 'ask-stage-comes' : ''} key={one.nth} label={at === shown.length - 1 ? COPY.onTheWay : ''} size={one.bitmap} onDraw={context => context.drawImage(one.bitmap, 0, 0)} />)}
    {isLeaving ? null : <span aria-hidden="true" className={`${COMPARE_PILL_CLASS} left-3 top-3`}>{COPY.notFinished}</span>}
  </OnPhoto>;
}

/** The photo as it was, for the moment in which it passes into the result below it. */
export function AskStageOld({ documentId, look }: { readonly documentId: string | null; readonly look: AskLook }) {
  return <OnPhoto className="ask-stage-leaves" data-ask-stage-old="true" documentId={documentId}>
    <Drawn label="" onDraw={context => context.putImageData(new ImageData(new Uint8ClampedArray(look.data), look.width, look.height), 0, 0)} size={look} />
  </OnPhoto>;
}

export function AskStageBefore({ documentId }: { readonly documentId: string | null }) {
  return <OnPhoto documentId={documentId}><BeforePill className="left-3 top-3" /></OnPhoto>;
}

function Drawn({ className = '', label, onDraw, size }: { readonly className?: string; readonly label: string; readonly size: { readonly width: number; readonly height: number }; readonly onDraw: (context: CanvasRenderingContext2D) => void }) {
  const ref = useRef<HTMLCanvasElement>(null), draw = useRef(onDraw), { height, width } = size;
  // Before the browser paints: nothing blank is ever seen over the photo.
  useLayoutEffect(() => { const context = ref.current?.getContext('2d'); if (context) draw.current(context); }, []);
  return <canvas aria-hidden={label === '' || undefined} aria-label={label || undefined} className={`absolute inset-0 h-full w-full ${className}`} height={height} ref={ref} role={label === '' ? undefined : 'img'} width={width} />;
}
