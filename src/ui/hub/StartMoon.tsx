import type { CSSProperties } from 'react';

import { BRAND_CORAL, brandArches, brandDoor } from '@/lib/brandDrawing';
import { BRAND_MEDIUM } from '@/lib/brandDrawingDetailed';

const ARCHES = brandArches(BRAND_MEDIUM);
const DOOR = brandDoor(BRAND_MEDIUM);

/**
 * The logo as the door that photos go in through. At rest only the door is bright. While files are held over the window the
 * arches light up one after another, from the upper tip round to the lower one; when the files are let go, the door grows.
 */
export function StartMoon({ files, size }: { files?: 'held' | 'letGo'; size: number }) {
  return (
    <svg aria-hidden="true" className="block shrink-0 text-primary" data-start-moon={files ?? 'rest'} height={size} viewBox="0 0 100 100" width={size}>
      <g fill="currentColor" opacity={files ? undefined : 0.3}>
        {ARCHES.map((path, index) => (
          <path className={files === 'held' ? 'mo-light' : undefined} d={path} key={path} style={{ '--mo-i': index } as CSSProperties} />
        ))}
      </g>
      <path className={files === 'letGo' ? 'mo-door' : undefined} d={DOOR} fill={BRAND_CORAL} />
    </svg>
  );
}
