import { AskFrameLines } from './AskFrameLines';

/**
 * Ask's empty frame in its column beside a photo, from the moment the photo stands until Ask itself has loaded, with
 * the line of the resize handle at its left. It loads with the editor's bars, never with Ask, whose code it stands in for.
 */
export function AskPanelFrame({ onClose }: { readonly onClose: () => void }) {
  return <>
    <div aria-hidden="true" className="graphite-dock-divider grid place-items-center border-x border-strong bg-panel-raised" style={{ gridColumn: 3 }}>
      <span className="h-8 w-0.5 rounded-full bg-border" />
    </div>
    <section aria-busy="true" aria-label="Ask" className="flex min-h-0 min-w-0 flex-col overflow-hidden border-l border-strong bg-panel"
      data-ask-panel-frame="true" style={{ gridColumn: 4 }}>
      <AskFrameLines onClose={onClose} />
    </section>
  </>;
}
