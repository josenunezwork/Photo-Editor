import type { CSSProperties } from 'react';

import { BRAND_CORAL, brandArches, brandDoor } from '@/lib/brandDrawing';
import { BRAND_MEDIUM } from '@/lib/brandDrawingDetailed';

export interface StartMoonProps {
  /** Files over the window: still held, or just let go. */
  files?: 'held' | 'letGo';
  size: number;
}

const ARCHES = brandArches(BRAND_MEDIUM);
const DOOR = brandDoor(BRAND_MEDIUM);

export default function StartMoonArt({ files, size }: StartMoonProps) {
  return (
    <svg className={files ? undefined : 'motion-safe:animate-fade-in'} focusable="false" height={size} viewBox="0 0 100 100" width={size}>
      <g fill="currentColor" opacity={files ? undefined : 0.3}>
        {ARCHES.map((path, index) => (
          <path className={files === 'held' ? 'mo-light' : undefined} d={path} key={path} style={{ '--mo-i': index } as CSSProperties} />
        ))}
      </g>
      <path className={files === 'letGo' ? 'mo-door' : undefined} d={DOOR} fill={BRAND_CORAL} />
    </svg>
  );
}
