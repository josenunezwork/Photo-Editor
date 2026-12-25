import { CLONE_SOURCE_ROUTES_BRIEF } from '@/lib/shell/cloneSourceRoutes';

/** One line beside the pointer when the active tool cannot act on the selected layer. */
export const toolPressBlockCopy = {
  'quick-mask': 'Paused while Quick Mask is on',
  hidden: 'The selected layer is hidden',
  'smart-object': 'Smart Object pixels are protected',
  text: 'Text layers can’t be painted on',
  shape: 'Shape layers can’t be painted on',
  locked: 'The selected layer is locked',
  'not-pixels': 'Select a pixel layer to use this tool',
  'transparency-locked': 'Unlock the layer’s transparent pixels to use this tool',
  mask: 'This tool works on pixels, not masks',
  'move-locked': 'The selected layer is locked, so it can’t move',
  'transform-locked': 'The selected layer is locked, so it can’t be transformed',
  'transform-not-pixels': 'Select a pixel layer to transform',
  'transform-set-fixed': 'Every layer here is locked or hidden',
  'transform-set-empty': 'There is nothing here to transform',
  'clone-source': `Set a source first: ${CLONE_SOURCE_ROUTES_BRIEF}`,
} as const;
