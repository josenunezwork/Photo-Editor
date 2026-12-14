/**
 * Driver part: find a catalogued control by its stable name (`../driverAnchors.ts`).
 * Read-only: it queries the page and returns the element or its rect; it never clicks or changes anything.
 */
import type { DriverPart } from '@/driver/driverApi';
import { driverAnchorIds, driverAnchorSelector } from '@/driver/driverAnchors';

const part: DriverPart = {
  name: 'locate',
  install: (ctx) => {
    const locate = (anchor: string): Element | null => {
      const selector = driverAnchorSelector(anchor);
      return selector === null ? null : ctx.document.querySelector(selector);
    };
    return {
      locate,
      rect: (anchor: string) => locate(anchor)?.getBoundingClientRect() ?? null,
      anchors: () => driverAnchorIds(),
    };
  },
};

export default part;
