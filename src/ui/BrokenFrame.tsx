/**
 * The drawing on both error screens: a photo frame with one corner come away. Still, inline and import-free, because
 * the module that holds the other spot illustrations may be what failed to load. The margin puts its frame on the text's left edge.
 */
export function BrokenFrame() {
  return (
    <svg aria-hidden="true" className="-ml-[19px] mb-4 text-secondary" fill="none" focusable="false" height="72" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" viewBox="0 0 96 72" width="96">
      <path d="M62 10H24a4 4 0 0 0-4 4v40a4 4 0 0 0 4 4h44a4 4 0 0 0 4-4V32l-7-5 3-7zM20 48l14-15 12 12 7-6 19 15" />
      <path d="m72 8 9 4a4 4 0 0 1 2 5l-3 8-6-3 2-6z" fill="currentColor" fillOpacity=".14" />
    </svg>
  );
}
