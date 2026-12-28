import { useEditorStore } from '@/state/editorStore';
import { isCropDrawHorizonActive, useCropSession } from '@/tools/cropSession';

/**
 * Observable state of the active tool's options and session.
 * Compared before and after view/tool-option commands so switching choices while
 * the tool is already open (for example Crop ratios or Straighten, or Color Picker
 * sampling options) is seen, while repeating the same choice stays unverified.
 */
export function openToolStateSnapshot(): string {
  const { activeTool, toolOptions } = useEditorStore.getState();
  if (activeTool === 'crop') {
    const { constrain, custom, flipped, height, overlay, turnTo, width } = useCropSession.getState();
    return JSON.stringify({
      activeTool,
      constrain,
      cropAspectRatio: toolOptions.cropAspectRatio,
      custom,
      drawHorizon: isCropDrawHorizonActive(),
      flipped,
      height,
      overlay,
      turnTo,
      width,
    });
  }
  return JSON.stringify({ activeTool, toolOptions });
}
