// Re-exports only: the menu bar's rarely opened dialogs, in one chunk the worker stores in the background and not at
// install (`menu-rare-canvas-dialogs`). `lazyMenuBarDialogs.ts` warms it beside `menuBarDialogs.ts`.
export { CanvasSizeDialog } from '@/ui/dialogs/CanvasSizeDialog';
export { DuplicateLayerDialog } from '@/ui/dialogs/DuplicateLayerDialog';
export { NewGuideDialog } from '@/ui/dialogs/NewGuideDialog';
export { RotateImageDialog } from '@/ui/dialogs/RotateImageDialog';
export { TextLayerDialog } from '@/ui/dialogs/TextLayerDialog';
export { TrimDialog } from '@/ui/dialogs/TrimDialog';
