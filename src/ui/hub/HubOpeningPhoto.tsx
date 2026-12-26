import { useWaitStage } from '@/ui/primitives/Waiting';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { useOpeningWait } from '@/ui/primitives/useOpeningWait';
import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import {
  abandonHubOpeningPhoto,
  getEditorCanvasEdges,
  hubOpeningPhotoBox,
  type HubOpeningPhotoBox,
  type HubOpeningPhotoState,
} from './hubOpeningPhotoStore';
import { HUB_OPENING_PHOTO_COPY } from './hubOpeningPhotoCopy';

/** Reading a file is not Ask's work, so the light does not count toward the Ask button (`ask={false}`). */
const OPENING_ENERGY = energyView('reading');

function useWindowSize(): readonly [number, number] {
  const read = () => [window.innerWidth, window.innerHeight] as const;
  const [size, setSize] = useState(read);
  useEffect(() => {
    const update = () => { setSize(read()); };
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('resize', update); };
  }, []);
  return size;
}

/** The photo's rect inside `box` at the editor's fit zoom, rounded the way `fitViewport` rounds its pan. */
function containedRect(box: HubOpeningPhotoBox, width: number, height: number): { left: number; top: number; width: number; height: number } {
  const zoom = Math.min(box.width / width, box.height / height);
  const w = width * zoom;
  const h = height * zoom;
  return { left: box.left + Math.round((box.width - w) / 2), top: box.top + Math.round((box.height - h) / 2), width: w, height: h };
}

/**
 * The person's own photo from the first frame of an open, where the editor will fit it, with the light running
 * round it once the open passes `WAIT_QUIET_MS` so fast opens never flash a blink-only border. It is drawn in window coordinates (the editor's canvas box is), on the
 * editor's own canvas colour inside that box, so when the editor takes over only its chrome arrives round a photo
 * that has not moved. It takes pointer input, and the rest of the Hub is inert while it shows, so neither a click
 * nor the keyboard can start a second open. The editor's stage then shows the same picture in the same place until
 * its first painted frame.
 *
 * The layer stays transparent (the Hub visible) until the photo has decoded, then fades in: going opaque first
 * showed one blank frame. A decode slower than `WAIT_QUIET_MS` shows the status line alone instead.
 */
export function HubOpeningPhoto({ photo }: Readonly<{ photo: HubOpeningPhotoState }>) {
  const [windowWidth, windowHeight] = useWindowSize();
  const [natural, setNatural] = useState<readonly [number, number] | null>(null);
  // A photo still decoding when the quiet stage ends (a large JPEG) shows its line alone, so the open never looks stalled.
  const stage = useWaitStage();
  const waitShown = useOpeningWait() !== null;
  const rootRef = useRef<HTMLDivElement>(null);
  const edges = getEditorCanvasEdges();
  const box = hubOpeningPhotoBox(windowWidth, windowHeight, edges);
  const fitted = natural ? containedRect(box, natural[0], natural[1]) : null;
  const shown = fitted !== null || stage !== 'quiet';
  const rect: CSSProperties = fitted ?? { left: box.left, top: box.top, width: box.width, height: box.height, visibility: 'hidden' };
  // Under the photo; centred in the box while a slow decode shows the line alone.
  const lineTop = fitted ? fitted.top + fitted.height + 14 : box.top + box.height / 2 - 8;

  // The Hub's own controls keep keyboard focus otherwise: Enter on the button that opened the picker started a
  // second open over this one. Only siblings this layer made inert are restored. Going inert blurs the control that
  // started the open, so when the layer goes with focus left on the page (a failed open) it returns to that control.
  useEffect(() => {
    const root = rootRef.current;
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    const siblings = root?.parentElement ? [...root.parentElement.children].filter((node) => node !== root && !node.hasAttribute('inert')) : [];
    for (const node of siblings) node.setAttribute('inert', '');
    return () => {
      for (const node of siblings) node.removeAttribute('inert');
      const focused = document.activeElement;
      if (opener?.isConnected && (focused === null || focused === document.body)) opener.focus();
    };
  }, []);

  return (
    <div
      className="absolute inset-0 z-cover bg-app transition-opacity duration-150 ease-out motion-reduce:transition-none"
      data-hub-opening-photo="true"
      data-hub-opening-shown={shown ? 'true' : 'false'}
      ref={rootRef}
      style={{ opacity: shown ? 1 : 0 }}
    >
      <div
        aria-hidden="true"
        className="fixed bg-canvas"
        data-hub-opening-canvas="true"
        style={{ left: edges.left, top: edges.top, right: edges.right, bottom: edges.bottom }}
      />
      <div className="fixed" data-hub-opening-frame={natural ? 'fitted' : 'loading'} style={rect}>
        <img
          alt=""
          className="block h-full w-full select-none object-contain"
          decoding="async"
          draggable={false}
          src={photo.url}
          onError={() => { abandonHubOpeningPhoto(photo.token); }}
          onLoad={(event) => {
            const image = event.currentTarget;
            const { naturalWidth, naturalHeight } = image;
            if (!(naturalWidth > 0 && naturalHeight > 0)) {
              abandonHubOpeningPhoto(photo.token);
              return;
            }
            // Load fires before the pixels are decoded; waiting for decode puts photo, light and line up together.
            const show = () => { setNatural([naturalWidth, naturalHeight]); };
            if (typeof image.decode === 'function') image.decode().then(show, show);
            else show();
          }}
        />
        {/* Wait past WAIT_QUIET_MS before lighting the ring so fast opens never flash a blink-only border. */}
        {natural && stage !== 'quiet' ? <EnergyEdge ask={false} view={OPENING_ENERGY} /> : null}
      </div>
      <p
        className="fixed truncate text-center text-[12px] text-secondary"
        role="status"
        style={{ left: box.left, width: box.width, top: lineTop }}
      >
        {/* A long wait is told, with its Cancel, by the opening card. */}
        {waitShown ? null : HUB_OPENING_PHOTO_COPY.opening(photo.name)}
      </p>
    </div>
  );
}
