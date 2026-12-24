import { ZoomIn, ZoomOut } from 'lucide-react';

import { SHORTCUTS } from '@/lib/shell/keymap';
import { glideViewportChange } from '@/lib/shell/viewportGlide';
import { stepViewportZoomAtCenter, zoomViewportAtCenter } from '@/lib/shell/viewportZoomNavigation';
import { useEditorStore } from '@/state/editorStore';
import { ToggleGroup } from '@/ui/primitives/ToggleGroup';
import { TooltipIconButton } from '@/ui/primitives/TooltipIconButton';

import { viewOptionsCopy as COPY } from './viewOptionsCopy';

const read = useEditorStore.getState;
const glide = (change: () => unknown) => glideViewportChange(read, change);

/** Hand and Zoom: where the view is now, and the places people go. */
export function ViewOptions({ steps }: { steps: boolean }) {
  // A name, not the zoom itself, so a wheel zoom re-renders the row only when it crosses a preset.
  const preset = useEditorStore((state) => {
    if (state.viewportFollowsCanvas) return 'fit';
    const percent = Math.round(state.viewport.zoom * 1000) / 10;
    return percent === 100 ? 'actual' : percent === 200 ? 'double' : '';
  });
  const go = (value: string) => {
    if (value === 'fit') glide(read().fitToWindow);
    else if (value === 'actual') glide(() => read().actualSize());
    else glide(() => zoomViewportAtCenter(read, 2));
  };

  return (
    <>
      <ToggleGroup
        items={[
          { value: 'fit', label: COPY.fit, tooltip: COPY.fitTooltip },
          { value: 'actual', label: COPY.actual, tooltip: COPY.actualTooltip },
          { value: 'double', label: COPY.double, tooltip: COPY.doubleTooltip },
        ]}
        label={COPY.zoomTo}
        onValueChange={go}
        value={preset}
      />
      {steps ? (
        <div className="flex items-center">
          <TooltipIconButton label={COPY.zoomOut} onClick={() => glide(() => stepViewportZoomAtCenter(read, 'out'))} shortcut={SHORTCUTS.zoomOut} side="bottom" size="sm" tooltip={COPY.zoomOut}>
            <ZoomOut aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
          <TooltipIconButton label={COPY.zoomIn} onClick={() => glide(() => stepViewportZoomAtCenter(read, 'in'))} shortcut={SHORTCUTS.zoomIn} side="bottom" size="sm" tooltip={COPY.zoomIn}>
            <ZoomIn aria-hidden="true" className="h-4 w-4" />
          </TooltipIconButton>
        </div>
      ) : null}
    </>
  );
}
