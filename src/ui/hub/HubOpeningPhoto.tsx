import { useEffect, useState, type CSSProperties } from 'react';

import { EnergyEdge } from '@/ui/primitives/energyEdge';
import { energyView } from '@/ui/primitives/energy';
import {
  abandonHubOpeningPhoto,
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
 * round it while the real decode runs. It is drawn in window coordinates (the editor's canvas box is), on the app
 * background so the Hub does not show through, and it takes pointer input so nothing under it can be clicked.
 * The editor's stage then shows the same picture in the same place until its first painted frame.
 */
export function HubOpeningPhoto({ photo }: Readonly<{ photo: HubOpeningPhotoState }>) {
  const [windowWidth, windowHeight] = useWindowSize();
  const [natural, setNatural] = useState<readonly [number, number] | null>(null);
  const box = hubOpeningPhotoBox(windowWidth, windowHeight);
  const fitted = natural ? containedRect(box, natural[0], natural[1]) : null;
  const rect: CSSProperties = fitted ?? { left: box.left, top: box.top, width: box.width, height: box.height, visibility: 'hidden' };
  // Under the photo. Until its size is known (a few frames of decode) the line is transparent rather than hidden,
  // so assistive tech still hears it and it does not jump from a guessed place to the real one.
  const lineTop = fitted ? fitted.top + fitted.height + 14 : box.top + box.height;
  return (
    <div className="absolute inset-0 z-40 bg-app" data-hub-opening-photo="true">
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
        {natural ? <EnergyEdge ask={false} view={OPENING_ENERGY} /> : null}
      </div>
      <p
        className={fitted ? 'fixed truncate text-center text-[12px] text-secondary' : 'fixed truncate text-center text-[12px] text-secondary opacity-0'}
        role="status"
        style={{ left: box.left, width: box.width, top: lineTop }}
      >
        {HUB_OPENING_PHOTO_COPY.opening(photo.name)}
      </p>
    </div>
  );
}
