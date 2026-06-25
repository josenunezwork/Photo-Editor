/**
 * Curated search synonyms for the command palette.
 *
 * The palette already fuzzy-matches a command's title plus its group/keywords,
 * but a title alone misses the words people actually type ("resize", "grayscale",
 * "soften"). This module maps a command's normalized title to extra, never-rendered
 * search terms so those queries surface the right action. It is pure data + a
 * lookup helper with no React/store dependencies and is unit-tested in isolation.
 *
 * Keys are normalized titles (lower-cased, trimmed, internal whitespace collapsed)
 * matching the title the palette builds after stripping check marks and trailing
 * ellipses. Tool and menu/adjustment/filter commands share this one table; their
 * titles do not collide.
 */

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

const COMMAND_ALIASES: Record<string, string> = {
  // File
  new: 'new document new canvas create blank document canvas start',
  open: 'import load file browse',
  'place as layer': 'import embed insert picture photo',
  'try sample': 'demo example placeholder',
  'open recent': 'history previous files',
  'save project': 'store gimpshop archive',
  'save project as': 'store gimpshop archive rename',
  'quick export png': 'save download image png render',
  'export as': 'save download render image png jpg jpeg webp',
  'copy to clipboard': 'clipboard copy composite',

  // Edit
  'command palette': 'commands search actions launcher run',
  undo: 'revert back step history',
  redo: 'forward again step history',
  'step backward': 'undo back history',
  'step forward': 'redo forward history',
  'clear history': 'reset undo purge',
  'cut pixels': 'clipboard remove delete',
  'copy composite': 'clipboard copy flatten',
  'paste / place image': 'clipboard import insert',
  'free transform': 'scale rotate skew distort resize warp',
  preferences: 'settings options configuration config',

  // Image — auto enhance
  'auto levels': 'enhance automatic correct tone',
  'auto color': 'enhance automatic correct white balance cast',
  'auto contrast': 'enhance automatic correct tone',
  'auto white balance': 'enhance automatic correct temperature cast',

  // Image — geometry
  'image size': 'resize scale resample dimensions resolution dpi shrink enlarge',
  'canvas size': 'resize extend border dimensions padding',
  'flip horizontal': 'mirror reflect',
  'flip vertical': 'mirror reflect',
  'rotate 90° cw': 'turn orientation clockwise',
  'rotate 90° ccw': 'turn orientation counterclockwise',
  'crop to selection': 'trim cut frame',
  'flatten image': 'merge combine collapse single',

  // Tone / Color adjustments
  'brightness-contrast': 'exposure brighten darken light tone',
  levels: 'tone histogram input output black white point',
  curves: 'tone contrast adjustment',
  exposure: 'brightness stops light tone',
  threshold: 'black white cutoff binary',
  invert: 'negative reverse opposite',
  posterize: 'reduce levels banding poster',
  'hue-saturation': 'hsl colorize vibrance hue saturation lightness color',
  'color balance': 'cast tint shadows midtones highlights color',
  vibrance: 'saturation vivid pop color',
  'color temperature': 'warm cool white balance kelvin tint',
  'black & white': 'grayscale greyscale monochrome bw desaturate mono',
  'channel mixer': 'rgb channels mono',
  solarize: 'invert effect tone',
  desaturate: 'grayscale greyscale black white monochrome bw gray mono',
  'gradient map': 'duotone tone gradient colorize',
  'photo filter': 'warm cool tint color cast',
  'color fill': 'solid overlay flood',
  clarity: 'midtone contrast sharpen punch local',
  'split toning': 'shadows highlights tone color grade',

  // Layer workflows
  'new layer': 'create add raster pixel blank transparent layer',
  'new group': 'create folder group layers organize',
  'add text layer': 'create type font caption label text',
  'new curves adjustment layer': 'create adjustment layer curves tone contrast nondestructive',
  'new levels adjustment layer': 'histogram adjustment create adjustment layer levels black white point nondestructive',
  'duplicate layer': 'copy clone layer repeat',
  'delete layer': 'remove trash discard layer',
  'rename layer': 'name label title layer',
  'show layer': 'visible unhide reveal layer',
  'hide layer': 'invisible hide layer',
  'show only this layer': 'solo isolate layer visibility',
  'show all layers': 'reveal unhide all visibility layers',
  'lock layer': 'protect prevent edit layer',
  'unlock layer': 'editable allow edit layer',
  'move layer to top': 'bring forward front stack order',
  'move layer up': 'raise forward stack order',
  'move layer down': 'lower backward stack order',
  'move layer to bottom': 'send back bottom stack order',
  'group layer': 'wrap folder group organize',
  'ungroup layer': 'remove folder ungroup release',
  'merge down': 'combine flatten layer below',
  'add white layer mask': 'create reveal mask white visible',
  'add black layer mask': 'create hide mask black concealed',
  'add mask from selection': 'mask selection create selection mask reveal selected',
  'enable layer mask': 'turn on mask activate',
  'disable layer mask': 'turn off mask deactivate',
  'apply layer mask': 'commit bake mask pixels',
  'delete layer mask': 'remove discard mask',

  // Blur / Sharpen
  'gaussian blur': 'soften smooth defocus blur',
  'box blur': 'soften smooth blur fast',
  'motion blur': 'directional speed streak blur',
  'tilt-shift': 'miniature depth of field bokeh blur',
  'unsharp mask': 'sharpen clarity crisp detail usm',
  sharpen: 'crisp clarity detail',
  'high pass': 'sharpen detail frequency edges',

  // Noise / Pixel
  'rgb noise': 'grain static speckle',
  'hsv noise': 'grain static speckle',
  'film grain': 'noise analog texture grain',
  pixelize: 'mosaic pixelate blocks censor pixel',

  // Stylize
  vignette: 'darken edges corners frame',
  emboss: 'relief 3d engrave',
  'edge detect': 'outline contour sobel lines',
  glow: 'bloom soft light dreamy',
  halftone: 'dots print comic newspaper',
  'oil paint': 'painterly artistic brush',
  'scanlines (crt)': 'retro tv monitor screen',
  comic: 'cartoon posterize ink toon',
  sketch: 'pencil drawing line hand',
  dither: 'retro reduce pixel bayer',
  'lens flare': 'sun light glare bloom',
  'light leak': 'analog film glow leak',
  clouds: 'noise fog render generate',
  glitch: 'distort digital rgb shift datamosh',

  // Distort
  twirl: 'swirl rotate distort spin',
  ripple: 'wave distort water',
  'pinch / bulge': 'distort warp spherize punch',
  'polar coordinates': 'distort warp polar wrap',
  'chromatic aberration': 'rgb shift fringe lens dispersion',
  kaleidoscope: 'mirror symmetry repeat',

  // From-scratch whole-layer algorithm ops (Image menu)
  'ink sketch (xdog)': 'ink charcoal line art drawing outline pen xdog difference of gaussians stylize',
  'denoise (non-local means)': 'denoise noise reduction clean grain nlm non local means smooth',
  'retinex (msrcr)': 'retinex msrcr shadow lift dynamic range color constancy enhance haze contrast tone',
  'edge-preserving smooth (anisotropic)': 'smooth denoise edge preserving anisotropic diffusion perona malik blur',
  'stipple (weighted voronoi)': 'stipple dots pointillism pen ink voronoi stippling dotwork',
  'painterly (anisotropic kuwahara)': 'oil paint painterly kuwahara brush strokes artistic painting',
  'cmyk halftone': 'halftone dots print newspaper comic cmyk rosette process color screen',
  'canny edges': 'edge detect outline contour canny lines edges',
  'normal map': 'normal map bump relief height displacement tangent 3d game texture',
  'total variation denoise': 'denoise noise total variation rof cartoon flatten smooth chambolle',
  'crosshatch sketch': 'crosshatch hatching pencil pen ink sketch engraving lines drawing',
  'median filter': 'median denoise salt pepper impulse noise dust hot pixel rank despeckle',
  'pixel art': 'pixel art retro 8 bit 8bit lo-fi lofi blocky sprite nintendo arcade mosaic',
  equalize: 'equalize histogram contrast auto enhance spread tone',

  // Select
  all: 'select everything whole',
  none: 'deselect clear drop',
  feather: 'soften blur selection edge',
  grow: 'expand enlarge selection',
  shrink: 'contract reduce selection',
  border: 'outline ring selection edge',

  // View
  'zoom in': 'magnify enlarge closer',
  'zoom out': 'shrink reduce farther',
  'fit on screen': 'zoom fit window whole',
  'actual size': 'zoom 100 reset pixels',
  'show rulers': 'guides measure ruler',
  'hide rulers': 'guides measure ruler',
  'show pixel grid': 'grid pixels overlay',
  'hide pixel grid': 'grid pixels overlay',
  'show panels': 'workspace docks ui',
  'hide panels': 'workspace docks ui',

  // Window / Help
  'reset workspace': 'default layout panels docks restore',
  'keyboard shortcuts': 'keybindings hotkeys keys cheatsheet help',
  'about gimpshop web': 'version info credits',

  // Tools
  move: 'arrange position select',
  marquee: 'rectangle select region box marquee',
  lasso: 'freehand select draw',
  'magic wand': 'select similar contiguous wand auto',
  crop: 'trim cut frame',
  brush: 'paint draw stroke',
  pencil: 'paint draw hard edge stroke',
  eraser: 'delete remove rub clear',
  'bucket fill': 'flood paint fill bucket',
  gradient: 'blend ramp fade gradient',
  clone: 'stamp heal retouch duplicate clone',
  text: 'type font label caption write',
  'color picker': 'eyedropper sample pick dropper',
  zoom: 'magnify scale view',
  hand: 'pan scroll grab view',
};

/**
 * Extra search keywords for a command title, or `undefined` when none are
 * curated. Matching is case-insensitive and whitespace-insensitive.
 */
export function commandAliasKeywords(title: string): string | undefined {
  return COMMAND_ALIASES[normalizeTitle(title)];
}

/**
 * Merge curated aliases with any base keywords (e.g. a tool's generic terms),
 * de-duplicated and space-joined. Returns `undefined` when nothing applies so
 * callers can leave `PaletteCommand.keywords` unset.
 */
export function mergeCommandKeywords(title: string, base?: string): string | undefined {
  const aliases = commandAliasKeywords(title);
  const parts = `${base ?? ''} ${aliases ?? ''}`.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return undefined;
  }

  return [...new Set(parts)].join(' ');
}
