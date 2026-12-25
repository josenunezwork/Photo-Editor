/**
 * The app's logo as SVG markup on a 100 by 100 grid. The top bar and About show it as it is; `npm run brand` puts it on the
 * graphite tile and makes every icon from it. It may hold colours, gradients and clip paths of its own: `BrandMark` keeps
 * their ids apart. `currentColor` is the ink of the text beside it, and cream on the tile. Keep it readable at 16 px.
 */
export const BRAND_DRAWING =
  '<g transform="scale(4.166667)" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/>'
  + '<path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></g>';
