import type { SVGProps } from 'react';

import { BRAND_DOOR_ALONE } from '@/lib/brandDrawing';

/**
 * The logo's door alone: the one small sign for "new" and "not saved yet". 6 by 7 px beside words. On a photo it is
 * 11 by 13 px with a thin dark edge, so that it shows on any picture, and it is the logo's own coral in Light too.
 * It is decoration: the control that holds it says the words.
 */
export function DoorMark({ onPhoto = false, ...rest }: { onPhoto?: boolean } & SVGProps<SVGSVGElement>) {
  return <svg aria-hidden="true" focusable="false" height={onPhoto ? 15 : 7} viewBox={onPhoto ? '-.3 -7.75 100.6 115.5' : '7.4 0 85.2 100'} width={onPhoto ? 13 : 6} {...rest}>
    <path d={BRAND_DOOR_ALONE} style={onPhoto ? { fill: 'var(--ask-action)', paintOrder: 'stroke', stroke: 'var(--energy-veil)', strokeWidth: 15.5 } : { fill: 'var(--door)' }} />
  </svg>;
}
