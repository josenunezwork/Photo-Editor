/**
 * How often a command is asked for: its sentences are seen this many times in each round, so that in doubt the everyday command wins.
 * A guess by what people do with photos every day, not a count: nothing anybody types leaves the device, so there is none.
 */
const TIMES: readonly (readonly [number, readonly string[]])[] = [
  // What nearly everybody opens a photo editor for.
  [2, [
    'tool.crop', 'image.brightness-contrast', 'image.exposure', 'select.replace-background', 'tool.text', 'layer.add-text-layer', 'file.export-as',
    'edit.undo', 'edit.redo', 'image.image-size', 'image.rotate-90-cw', 'image.rotate-90-ccw', 'image.flip-horizontal', 'file.open', 'file.save-project',
    'tool.heal', 'filter.sharpen', 'filter.gaussian-blur', 'image.black-white', 'filter.background-blur',
  ]],
  // What many people need once they are in it.
  [1.5, [
    'image.canvas-size', 'tool-options.crop.square', 'tool-options.crop.straighten', 'tool-options.crop.16-9', 'tool-options.crop.9-16',
    'tool-options.crop.4-5', 'tool.brush', 'tool.eraser', 'file.print', 'file.place-as-layer', 'view.zoom-in', 'view.zoom-out', 'view.fit-on-screen',
    'layer.duplicate-layer', 'layer.delete-layer', 'layer.new-layer', 'image.color-temperature', 'image.hue-saturation', 'image.vibrance',
    'image.shadows-highlights', 'select.subject', 'select.none', 'select.invert', 'edit.fill', 'file.new', 'image.restore-old-photo',
    'image.color-old-photo', 'image.sepia', 'filter.vignette', 'filter.film-grain', 'filter.pixelize', 'view.toggle-before-after-compare',
    'edit.free-transform', 'edit.copy-composite', 'tool.move', 'image.flip-vertical', 'image.rotate-180', 'window.toggle-layers-panel',
    'window.toggle-history-panel', 'help.keyboard-shortcuts', 'filter.oil-paint', 'preset.look.pencil-sketch', 'image.denoise-non-local-means',
    'layer.change-text', 'layer.words-on-photo', 'image.auto-levels',
  ]],
];
/** Hardly anybody asks for these; in doubt it is the everyday command with nearly the same words. */
const RARELY_ASKED = /copy-.*(?:summary|status|css|html|svg|pack|prompt|tokens?|percent)|-percent$|palette|automation-recipe|try-sample|openraster|contrast-|snap-layer-to-selection|layer-to-selection|layer-bounds|sam2|copy-contrast|crop-to-box|crop-to-shape|rotate-by-angle|select\.rectangle/u;

export const timesAsked = (id: string): number => RARELY_ASKED.test(id) ? 0.5 : TIMES.find(([, ids]) => ids.includes(id.replace('editor.', '')))?.[0] ?? 1;
