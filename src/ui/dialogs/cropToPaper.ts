import { EXPORT_PAPERS, fillsPaper, requestExportPreset, type ExportPaper, type QuickExportPreset } from '@/lib/export/quickPresets';
import { VIEWPORT_GLIDE_MS } from '@/lib/shell/viewportGlide';
import { useEditorStore } from '@/state/editorStore';
import { CROP_PRESETS } from '@/tools/cropPresets';
import { useCropSession } from '@/tools/cropSession';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';
import { personCommands } from '@/ui/layout/menuBar/personCommands';

/**
 * Puts a crop frame in the shape of the paper on the photo, the way round the photo lies: it shows what would fall off
 * and can be moved. Once the photo is cut to that shape, Export is back as it was `left`.
 */
export function cropToPaper(paper: ExportPaper, left: QuickExportPreset, start: (source: 'canvas', opener?: HTMLElement) => boolean): void {
  const { document: source, setActiveTool, updateToolOptions } = useEditorStore.getState();
  if (!source) return;
  const [short, long] = EXPORT_PAPERS[paper].sides;
  const standing = source.height > source.width;
  const shape = CROP_PRESETS.find(({ value }) => value === [long, short].join(':'))?.value;
  if (shape) updateToolOptions({ cropAspectRatio: shape });
  useCropSession.setState(shape ? { custom: false, flipped: standing }
    : { custom: true, flipped: false, width: standing ? short : long, height: standing ? long : short });
  setActiveTool('crop');
  // With the focus here the arrows move the frame and Enter cuts, instead of answering the button that had opened Export.
  const workspace = window.document.getElementById('canvas-workspace');
  workspace?.focus({ preventScroll: true });
  if (!start('canvas', workspace ?? undefined)) return;
  const stop = useEditorStore.subscribe(({ activeTool, document: now }) => {
    const cropping = now?.id === source.id && (activeTool === 'crop' || TOOL_CANVAS[activeTool].onlyMovesView);
    if (cropping && now.width === source.width && now.height === source.height) return;
    stop();
    if (!cropping || !fillsPaper(now.width, now.height, paper)) return;
    // The cut photo glides to its place first.
    window.setTimeout(() => {
      requestExportPreset(source.id, left);
      void personCommands.get().find(({ id }) => id === 'editor.file.export-as')?.run();
    }, VIEWPORT_GLIDE_MS);
  });
}
