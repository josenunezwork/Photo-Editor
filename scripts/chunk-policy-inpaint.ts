/** First-use pins for on-device MI-GAN guided fill, its worker, and its ask card (merged into `chunk-policy.ts`). */
export const LOCAL_INPAINT_PINNED_SOURCES = [
  { chunk: 'migan.worker', match: 'exact' as const, path: 'src/ui/canvas/segmentation-lazy/migan.worker.ts' },
  { chunk: 'migan.worker', match: 'exact' as const, path: 'src/ui/canvas/segmentation-lazy/miganPersonGuard.ts' },
  { chunk: 'migan.worker', match: 'exact' as const, path: 'src/lib/fill/guidedTextureFill.ts' },
  { chunk: 'local-inpaint', match: 'exact' as const, path: 'src/ui/canvas/segmentation-lazy/miganFillClient.ts' },
  { chunk: 'local-inpaint', match: 'exact' as const, path: 'src/ui/canvas/segmentation-lazy/miganRuntime.ts' },
  { chunk: 'menu-rare-inpaint-ask', match: 'exact' as const, path: 'src/ui/InpaintModelAsk.tsx' },
  { chunk: 'menu-rare-heal-scratch', match: 'exact' as const, path: 'src/ui/canvas/pixelOps/healLargeStroke.ts' },
] as const;
