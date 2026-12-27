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

import { APP_NAME } from '@/lib/brand';
import { RECENT_TOOL_ALIASES, RECENT_TOOL_PHRASES } from './recentToolWords';
import { stripConversationalEdgesV1 } from './requestNormalizer';

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeAliasTitle(title: string): string {
  return normalizeTitle(title).replace(/^export (?:as|image)$/u, 'export for web');
}

function mergeAliases(base: Readonly<Record<string, string>>, extra: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const merged: Record<string, string> = { ...base };
  for (const [key, value] of Object.entries(extra)) merged[key] = merged[key] ? `${merged[key]} ${value}` : value;
  return merged;
}

function mergePhrases(base: Readonly<Record<string, readonly string[]>>, extra: Readonly<Record<string, readonly string[]>>): Readonly<Record<string, readonly string[]>> {
  const merged: Record<string, readonly string[]> = { ...base };
  for (const [key, list] of Object.entries(extra)) merged[key] = merged[key] ? [...merged[key]!, ...list] : list;
  return merged;
}

export const COMMAND_ALIASES: Readonly<Record<string, string>> = mergeAliases({
  // File
  new: 'new document new canvas create blank document canvas start',
  'new collage from photos': 'collage grid layout side by side before and after mood board diptych triptych',
  open: 'import load file browse',
  'place as layer': 'import embed insert picture photo logo watermark',
  'brand kits': 'brand kit colors fonts logo my brand house style',
  'try sample': 'demo example layered sample showcase tour',
  'try sample: editable type': 'editable type demo text typography properties headline sample tour',
  'try sample: live stack': 'live stack mask demo layers group effects styles sample tour',
  'try sample: handoff': 'try sample: try sample text as code handoff css sample demo text html svg export code tour',
  'open recent': 'history previous files',
  'open folder in tabs': 'directory batch photos catalogue catalog browse folder',
  'duplicate document': 'duplicate copy clone photo image tab second version',
  'close photo': 'quit exit leave tab file document image',
  'save project': 'store gates gimpshop archive',
  'save project as': 'save project store gates gimpshop archive rename',
  'revert to saved': 'revert go back last saved version restore original discard changes start over',
  'quick export': 'fast download last format image render publish',
  'quick export png': 'save download image png render export for web publish share social fast',
  'export for web': 'save download render image png jpg jpeg webp avif tiff pdf bmp export for web publish optimize quality share social print compress',
  'copy to clipboard': 'clipboard copy composite',

  // Help
  'what’s new': 'whats new features tour updates changes news release notes',

  // Edit
  'command palette': 'commands search actions launcher run',
  undo: 'revert back step history',
  redo: 'forward again step history',
  'step backward': 'undo back history',
  'step forward': 'redo forward history',
  'clear history': 'reset undo purge',
  'cut pixels': 'clipboard remove delete',
  copy: 'clipboard layer layers chosen selected area',
  'copy merged': 'clipboard composite visible flat flatten flattened picture',
  'paste photo': 'clipboard import insert place image',
  'copy adjustments': 'copy edits settings corrections look sync same photos',
  'paste adjustments': 'paste edits settings corrections look sync same photo',
  'paste adjustments to other photos': 'sync apply same edits settings all open photos tabs batch every photo',
  'copy editor handoff pack': 'copy full editor report review complete snapshot context workspace document navigator stack selection timeline status summary all copy clipboard',
  'copy automation recipe pack': 'copy recipes automation actions recipes batch repeat workflow designer loop llm json tool manifest agent bridge self-test clipboard',
  'copy llm automation prompt': 'copy ai prompt automation agent llm tool manifest prompt json schema recipe browser bridge self-test clipboard',
  'download automation recipe pack': 'download recipes automation actions recipes batch repeat workflow designer loop llm json manifest agent bridge self-test download',
  'copy document status': 'document status stats summary dimensions structure memory handoff copy clipboard',
  'copy history summary': 'history timeline undo redo states commands memory handoff copy clipboard',
  'copy active layer status': 'active layer status state summary geometry opacity blend effects styles handoff copy clipboard',
  'copy selection status': 'selection status bounds feather coverage mask handoff copy clipboard',
  'free transform': 'scale rotate skew distort resize warp straighten level horizon perspective',
  preferences: 'settings options configuration config storage disk space accounts api key sign in providers',

  // Image — auto enhance
  'auto levels': 'enhance automatic correct tone',
  'auto color': 'enhance automatic correct white balance cast',
  'auto contrast': 'enhance automatic correct tone brighten photo fix lighting improve photo punch',
  'auto white balance': 'enhance automatic correct temperature cast',

  // Image — geometry
  'image size': 'resize scale resample dimensions resolution dpi shrink enlarge',
  'convert photos': 'heic to jpg heic to jpeg heif convert batch convert compress make smaller reduce file size shrink photos zip pdf avif webp png jpeg metadata exif strip gps',
  'prepare image sizes': 'social instagram facebook pinterest web email platform sizes size pack batch',
  'make marketplace-ready images': 'marketplace amazon etsy ebay walmart shopify product listing catalog packshot white background batch',
  'canvas size': 'resize extend border dimensions padding',
  'same in another size': 'banner story square portrait post other sizes resize for social instagram adapt layout magic',
  'update sizes': 'sync linked sizes bring change to all square story banner everywhere same change propagate',
  'flip horizontal': 'mirror reflect',
  'flip vertical': 'mirror reflect',
  'rotate 90° cw': 'turn orientation clockwise right cw',
  'rotate 90° ccw': 'turn orientation counterclockwise left ccw',
  'rotate 180°': 'turn upside down half turn 180 degrees',
  'content-aware scale': 'seam carving smart stretch liquid rescale protect subject',
  'rotate image by angle': 'arbitrary free degrees tilt custom',
  'reveal all': 'uncrop show hidden outside canvas grow',
  trim: 'autocrop auto crop remove empty border whitespace blank edges',
  'crop to selection': 'trim cut frame crop photo framing selected area',
  'flatten image': 'merge combine collapse single',

  // Tone / Color adjustments
  'brightness-contrast': 'brightness and contrast exposure brighten darken light tone',
  levels: 'tone histogram input output black white point whites blacks gamma',
  curves: 'tone contrast adjustment',
  exposure: 'brightness stops light tone',
  threshold: 'black white cutoff binary',
  invert: 'negative reverse opposite inverse selection selected area',
  posterize: 'reduce levels banding poster',
  'hue-saturation': 'hue and saturation hsl colorize vibrance lightness color',
  'color balance': 'cast tint shadows midtones highlights color',
  vibrance: 'saturation vivid pop color',
  'color temperature': 'warm cool white balance kelvin tint',
  'black & white': 'black and white grayscale greyscale monochrome bw desaturate mono',
  'channel mixer': 'rgb channels mono',
  solarize: 'invert effect tone',
  // The joined phrase trails here and leads under `black & white`, so the command
  // actually named "Black & White" wins the query that spells it out.
  desaturate: 'grayscale greyscale monochrome bw gray mono black and white',
  'gradient map': 'duotone tone gradient colorize',
  'photo filter': 'warm cool tint color cast',
  'color fill': 'solid overlay flood',
  clarity: 'midtone contrast sharpen punch local',
  'split toning': 'shadows highlights tone color grade',
  'shadows-highlights': 'lift shadows recover highlights fill light dynamic range',
  'selective color': 'color shift cmyk reds yellows greens cyans blues magentas tint',
  dehaze: 'haze fog mist atmosphere',
  'match color to reference': 'color match consistent color match look sample color',

  // Layer workflows
  'choose layer': 'select layer active layer activate layer switch layer pick layer focus layer',
  'choose layers': 'select layers select multiple layers choose multiple layers layer range pick layers',
  'new layer': 'create add raster pixel blank transparent layer',
  'new group': 'create folder group layers organize',
  'add text layer': 'create type font caption label text add headline title overlay words watermark',
  'add badge': 'badge price sale sticker label tag new discount percent off offer ribbon burst seal pill flag promo',
  'add contact shadow': 'drop shadow ground shadow floor shadow product shadow',
  'new curves adjustment layer': 'create adjustment layer curves tone contrast nondestructive',
  'new levels adjustment layer': 'histogram adjustment create adjustment layer levels black white point nondestructive',
  'new exposure adjustment layer': 'create adjustment layer exposure brightness stops nondestructive',
  'new hue-saturation adjustment layer': 'create adjustment layer hsl saturation lightness color nondestructive',
  'new white balance adjustment layer': 'create adjustment layer temperature tint warm cool kelvin color cast nondestructive',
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
  'center layer in canvas': 'center layer canvas position middle both axes',
  'center layer in selection': 'center layer selection position middle both axes',
  'fit layer to canvas': 'fit scale resize pixel layer canvas bounds inside',
  'fit layer to selection': 'fit scale resize pixel layer selection bounds inside',
  'fill layer to canvas': 'fill cover crop scale pixel layer canvas bounds background hero full bleed',
  'fill layer to selection': 'fill cover crop scale pixel layer selection bounds full bleed',
  'crop layer to canvas': 'crop trim pixel layer canvas bounds clip layer visible image size',
  'crop layer to selection': 'crop trim pixel layer selection bounds clip layer',
  'reset layer transform': 'reset layer position rotation offset zero restore default clear transform',
  'rotate layer 90° ccw': 'rotate layer counterclockwise anticlockwise left negative ninety 90 90° degrees transform',
  'rotate layer 90° cw': 'rotate layer clockwise right positive ninety 90 90° degrees transform',
  'set layer opacity': 'opacity transparency alpha fade translucent percent layer',
  'set layer blend mode': 'blend mode blending multiply screen overlay soft light hard light darken lighten layer',
  'place layer': 'place move position coordinates pixels width resize scale size transform layer',
  'turn layer': 'turn rotate angle degrees clockwise tilt spin transform layer',
  'flip layer horizontal': 'mirror layer horizontal reflect left right flip pixels transform',
  'flip layer vertical': 'mirror layer vertical reflect top bottom flip pixels transform',
  'align layer left': 'align layer position canvas left edge',
  'align layer horizontal center': 'center align layer position canvas horizontal middle',
  'align layer right': 'align layer position canvas right edge',
  'align layer top': 'align layer position canvas top edge',
  'align layer vertical center': 'center align layer position canvas vertical middle',
  'align layer bottom': 'align layer position canvas bottom edge',
  'align layer to selection left': 'align layer position selection left edge',
  'align layer to selection horizontal center': 'center align layer position selection horizontal middle',
  'align layer to selection right': 'align layer position selection right edge',
  'align layer to selection top': 'align layer position selection top edge',
  'align layer to selection vertical center': 'center align layer position selection vertical middle',
  'align layer to selection bottom': 'align layer position selection bottom edge',
  'snap layer to canvas top left': 'anchor pin place position layer canvas top left corner',
  'snap layer to canvas top center': 'anchor pin place position layer canvas top middle edge',
  'snap layer to canvas top right': 'anchor pin place position layer canvas top right corner',
  'snap layer to canvas center left': 'anchor pin place position layer canvas middle left edge',
  'snap layer to canvas center': 'anchor pin place position layer canvas middle center',
  'snap layer to canvas center right': 'anchor pin place position layer canvas middle right edge',
  'snap layer to canvas bottom left': 'anchor pin place position layer canvas bottom left corner',
  'snap layer to canvas bottom center': 'anchor pin place position layer canvas bottom middle edge',
  'snap layer to canvas bottom right': 'anchor pin place position layer canvas bottom right corner',
  'snap layer to selection top left': 'anchor pin place position layer selection top left corner',
  'snap layer to selection top center': 'anchor pin place position layer selection top middle edge',
  'snap layer to selection top right': 'anchor pin place position layer selection top right corner',
  'snap layer to selection center left': 'anchor pin place position layer selection middle left edge',
  'snap layer to selection center': 'anchor pin place position layer selection middle center',
  'snap layer to selection center right': 'anchor pin place position layer selection middle right edge',
  'snap layer to selection bottom left': 'anchor pin place position layer selection bottom left corner',
  'snap layer to selection bottom center': 'anchor pin place position layer selection bottom middle edge',
  'snap layer to selection bottom right': 'anchor pin place position layer selection bottom right corner',
  'group layer': 'wrap folder group organize',
  'ungroup layer': 'remove folder ungroup release',
  'set group pass-through': 'pass through passthrough default group mode blend compositing folder backdrop',
  'set group normal': 'normal isolated isolate group mode blend compositing folder',
  'collapse all groups': 'fold close hide children folders layer stack',
  'expand all groups': 'unfold open show children folders layer stack',
  'layer bounds to selection': 'select layer bounds rectangle outline extent footprint marching ants',
  'add layer bounds to selection': 'add union layer bounds rectangle outline extent footprint marching ants',
  'subtract layer bounds from selection': 'subtract remove difference layer bounds rectangle outline extent footprint marching ants',
  'intersect layer bounds with selection': 'intersect overlap layer bounds rectangle outline extent footprint marching ants',
  'copy text css': 'css handoff clipboard type font web handoff developer style export',
  'copy text content': 'plain text content copy clipboard type words label caption handoff',
  'copy text html': 'markup export html handoff clipboard type font web handoff developer',
  'copy text html and css': 'snippet embed html css handoff clipboard type font web handoff developer export',
  'copy text svg': 'vector type export svg handoff clipboard font web handoff developer',
  'copy layer position css': 'layer css handoff geometry position absolute web developer style export clipboard',
  'copy layer position html': 'layer html handoff geometry position markup web developer export clipboard',
  'copy layer position html and css': 'layer html css handoff geometry position snippet embed absolute web developer export clipboard',
  'copy layer stack summary': 'layer stack layers hierarchy list structure groups visible hidden locked active handoff copy clipboard',
  'merge down': 'combine flatten layer below',
  'merge layers': 'combine selected join',
  'merge group': 'combine flatten join',
  'merge visible': 'combine flatten all layers keep hidden',
  'line up photos': 'align photos align layers auto align register before after compare match overlay stack handheld old photo',
  'merge selected as hdr (exposure fusion)': 'photographic merge hdr merge exposure blend bracketed bracket fusion mertens tone map dynamic range combine photos handheld align',
  'focus stack selected layers': 'photographic merge focus stack sharpness depth of field macro bracket combine photos all in focus handheld align',
  'take people away': 'photographic merge remove people remove tourists remove crowd remove moving objects clean street median stack empty street pedestrians',
  'less noise': 'photographic merge multi shot denoise stack denoise average frames noise reduction clean low light grain handheld burst',
  'stamp visible': 'merge visible composite snapshot new layer flatten copy',
  'add mask': 'add white layer mask create reveal all mask white visible',
  'hide all': 'add black layer mask create hide mask black concealed',
  'reveal selection': 'add mask from selection mask selection create selection mask reveal selected',
  'hide selection': 'hide mask selection inverted conceal selected',
  'enable layer mask': 'turn on mask activate enable the mask',
  'disable layer mask': 'turn off mask deactivate hide the mask',
  'apply layer mask': 'commit bake mask pixels',
  'delete layer mask': 'remove discard mask',

  // Outcome-oriented edit intents
  'content-aware fill': 'remove selected object erase selected object heal selection inpaint cleanup unwanted content',

  // Blur / Sharpen
  'all filters': 'filter gallery effects browse previews pictures thumbnails artistic look at every filter',
  'gaussian blur': 'soften smooth defocus',
  'box blur': 'soften smooth blur fast',
  'motion blur': 'directional speed streak blur',
  'smooth skin': 'skin face portrait retouch soften blotches redness shine pores blemish beauty',
  'touch up portrait': 'retouch face skin spots blemish pimple acne shine shiny oily tired under eyes dark circles bags',
  'background blur': 'soft background portrait mode depth of field bokeh lens blur out of focus behind person product',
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
  'scanlines (crt)': 'crt scanlines retro tv monitor screen',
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
  'pinch / bulge': 'pinch and bulge distort warp spherize punch',
  'lens distortion': 'distort lens barrel pincushion fisheye geometry warp',
  'lens correction': 'fix correct auto barrel pincushion bent walls curved walls fisheye wide lens bend profile de-fringe defringe purple fringing chromatic aberration vignette fall-off optical center photography lens',
  'polar coordinates': 'distort warp polar wrap',
  'chromatic aberration': 'rgb shift fringe lens dispersion',
  kaleidoscope: 'mirror symmetry repeat',

  // From-scratch whole-layer algorithm ops (Image menu)
  'ink sketch (xdog)': 'ink charcoal line art drawing outline pen xdog difference of gaussians stylize',
  'denoise (non-local means)': 'denoise noise reduction clean grain nlm non local means smooth jpeg jpg compression artifacts artefacts squares blocks blocky blockiness pixelation pixelated unpixelate deblock',
  'retinex (msrcr)': 'even out light even out lighting retinex msrcr shadow lift dynamic range color constancy enhance haze contrast tone',
  'edge-preserving smooth (anisotropic)': 'smooth keep edges smooth denoise edge preserving anisotropic diffusion perona malik blur',
  'stipple (weighted voronoi)': 'pen dots stipple dots pointillism pen ink voronoi stippling dotwork',
  'painterly (anisotropic kuwahara)': 'brush painting oil paint painterly kuwahara brush strokes artistic painting',
  'cmyk halftone': 'color halftone halftone dots print newspaper comic cmyk rosette process color screen',
  'canny edges': 'thin outlines edge detect outline contour canny lines edges',
  'normal map': 'normal map bump relief height displacement tangent 3d game texture',
  'total variation denoise': 'smooth out noise flatten noise denoise noise total variation rof cartoon flatten smooth chambolle',
  'crosshatch sketch': 'crosshatch hatching pencil pen ink sketch engraving lines drawing',
  'median filter': 'median remove specks denoise salt pepper impulse noise dust hot pixel rank despeckle',
  'quantize colors': 'fewer colors reduce colors quantize palette',
  'dither (floyd–steinberg)': 'dither colors floyd steinberg error diffusion retro reduce',
  'superpixel mosaic': 'cell mosaic superpixel slic regions cells',
  'adaptive equalize (clahe)': 'local contrast adaptive equalize clahe',
  'pixel art': 'pixel art retro 8 bit 8bit lo-fi lofi blocky sprite nintendo arcade mosaic',
  equalize: 'equalize histogram contrast auto enhance spread tone',

  // Select
  all: 'select everything whole',
  none: 'deselect clear drop',
  feather: 'soften blur selection edge',
  grow: 'expand enlarge selection',
  shrink: 'contract reduce selection',
  border: 'outline ring selection edge',
  'color range': 'select by color similar sample range fuzziness tolerance threshold hue swatch global by colour',
  'alpha to selection': 'alpha transparency opaque pixels layer to selection cut out silhouette outline marching ants opacity mask non transparent',
  'save selection': 'store keep remember named selection channel park stash reuse selection library save to channel',
  'load selection': 'restore recall reuse stored saved selection channel replace add subtract intersect invert combine from channel',
  'delete saved selection': 'remove discard drop stored saved selection channel free slot purge selection library',
  luminosity: 'brightness mask highlights shadows tone selection luma',
  'toggle quick mask': 'quick mask paint selection ruby red overlay',
  'replace background': 'remove background white background transparent background cutout cut out backdrop change background',
  'sam 3.1 object': 'select object click to select smart select',
  'refine edge': 'hair fringe matte decontaminate cutout edge',
  // Remove-background wording finds Subject and Background; their ordinary selections can create a layer mask.
  // Gaussian Blur owns background-blur wording. Bare words also match ("blur" would list Background), so
  // check ordinary searches as well as complete request phrases.
  subject: 'select the subject person people product object foreground main cut out cutout isolate remove the background',
  background: 'select the background behind backdrop remove the background replace background',
  sky: 'select the sky replace the sky',

  // View
  'zoom in': 'magnify enlarge closer',
  'zoom out': 'shrink reduce farther',
  'fit on screen': 'zoom fit window whole',
  'fit selection': 'fit zoom selection selected bounds target navigator viewport frame',
  'fit active layer': 'fit zoom layer active bounds target navigator viewport frame',
  'copy navigator view summary': 'navigator view zoom viewport visible range coverage percent area pan minimap overview handoff copy clipboard',
  'actual size': 'zoom 100 reset pixels',
  'show rulers': 'guides measure ruler',
  'hide rulers': 'guides measure ruler',
  'show pixel grid': 'grid pixels overlay',
  'hide pixel grid': 'grid pixels overlay',
  'show panels': 'workspace docks ui',
  'hide panels': 'workspace docks ui',
  'show performance hud': 'run benchmark fps performance frame timing profiler overlay',
  'hide performance hud': 'run benchmark fps performance frame timing profiler overlay',
  'show before and after': 'before after effects compare edit split preview preview without effects peek before original view live adjustments styles',
  'zen mode': 'fullscreen full screen focus distraction free hide chrome',
  'use essentials workspace': 'simple focused beginner normal easy clean minimal workspace mode experience mode',
  'use pro workspace': 'advanced expert professional full precision automation workspace mode experience mode',

  // Window / Help
  'project hub': 'projects home library gallery start screen workspace',
  'open documents': 'tabs switcher open files window list',
  'focus layers panel': 'dock layer stack reveal panels',
  'focus adjust panel': 'dock inspector settings controls text handoff solo reveal panels',
  'focus history panel': 'dock undo timeline edits solo reveal panels',
  'focus color panel': 'dock swatches palette colors solo reveal panels',
  'focus scopes panel': 'dock histogram waveform rgb parade vectorscope scopes analysis solo reveal panels',
  'focus navigator panel': 'dock overview preview minimap pan zoom coverage solo reveal panels',
  'hide scopes panel': 'dock histogram waveform rgb parade vectorscope scopes analysis show hide reveal panels',
  'hide navigator panel': 'dock overview preview minimap pan zoom coverage show hide reveal panels',
  'copy workspace summary': 'workspace summary layout panels dock width collapsed expanded focused single panel reset drift defaults rulers pixel grid handoff copy clipboard',
  'reset workspace': 'default layout panels docks restore panel defaults scopes navigator collapse reset performance hud overlay',
  'keyboard shortcuts': 'keybindings hotkeys keys cheatsheet help',
  // The old name still finds it: a person who knew the app by it looks for it here.
  [`about ${APP_NAME.toLowerCase()}`]: 'version info credits license licence gimpshop web',

  // Tools
  move: 'arrange position select',
  marquee: 'rectangle select region box marquee',
  lasso: 'freehand select draw remove object remove selected object select object first isolate unwanted object',
  'magnetic lasso': 'intelligent scissors edge snap magnetic livewire trace outline subject cut out select object',
  'magic wand': 'select similar contiguous wand auto',
  'quick selection': 'select paint object edge grow smart auto',
  crop: 'trim cut frame crop photo reframe straighten level horizon composition',
  straighten: 'straighten horizon level tilt crooked align vertical edge crop',
  brush: 'paint draw stroke airbrush spray',
  pencil: 'paint draw hard edge stroke',
  eraser: 'delete remove rub clear',
  'bucket fill': 'flood paint fill bucket',
  gradient: 'blend ramp fade gradient',
  clone: 'stamp heal retouch duplicate clone',
  'healing brush': 'heal spot repair blemish fix retouch seamless poisson healing brush',
  'history brush': 'bring back restore undo here revert recover put back original as opened before this place part',
  // Both labels are spoken with "and" and written with a slash, so the spelled-out
  // phrase leads the value: it is the only route from what a user types to the tool.
  'dodge / burn': 'dodge and burn lighten darken exposure range highlights midtones shadows',
  sponge: 'saturate desaturate color intensity brush',
  'blur / sharpen brush': 'blur and sharpen brush local soften crisp detail rate',
  smudge: 'blend smear finger paint push pixels brush',
  liquify: 'push warp bulge bloat pucker reshape distort sculpt slim',
  text: 'type font label caption write',
  pen: 'pen path bezier vector shape rectangle ellipse polygon anchor curve outline draw',
  'direct selection': 'path anchor node handles bezier vector edit points',
  shape: 'pen path bezier vector shape rectangle ellipse polygon square circle line arrow pointer star primitive draw',
  'rasterize vector layer': 'pen path bezier vector shape rectangle ellipse polygon flatten bake pixels detach convert',
  'vector path to selection': 'pen path bezier vector shape rectangle ellipse polygon selection marching ants convert outline alpha',
  'color picker': 'eyedropper sample pick dropper',
  'color picker: sample foreground': 'eyedropper picker target fg foreground swatch click primary sample into foreground',
  'color picker: sample background': 'eyedropper picker target bg background swatch click primary sample into background',
  'color picker: source merged': 'eyedropper picker merged composite visible all layers sample source',
  'color picker: source layer': 'eyedropper picker active layer sample source layer only',
  'color picker: point sample': 'eyedropper picker one pixel 1x1 point sample footprint',
  // The ASCII `3x3` / `5x5` stay in the VALUES: the title is now spelled with `×`, and a
  // keyboard cannot type that. Dropping them would make the two commands unsearchable.
  'color picker: 3×3 average': 'eyedropper picker average area sample footprint three by three 3 by 3 3x3',
  'color picker: 5×5 average': 'eyedropper picker average area sample footprint five by five 5 by 5 5x5',
  'copy last picked color': 'eyedropper picker sampled sample hex clipboard copy last color',
  'save last picked color': 'eyedropper picker sampled sample hex palette swatch save last color',
  'send last pick to opposite swatch': 'eyedropper picker sampled sample hex transfer send to fg bg foreground background opposite swatch',
  'set readable foreground': 'contrast wcag accessible readable foreground text color black white auto fix',
  'set readable background': 'contrast wcag accessible readable background backdrop canvas color black white auto fix',
  'copy contrast summary': 'contrast wcag ratio accessible foreground background handoff copy clipboard',
  'copy color css tokens': 'css color variables tokens foreground background contrast theme handoff developer copy clipboard',
  'copy foreground css token': 'css variable token foreground fg color theme handoff developer copy clipboard',
  'copy background css token': 'css variable token background bg color theme handoff developer copy clipboard',
  'save contrast pair': 'save palette swatch pair foreground background contrast wcag accessible colors',
  'paste saved palette': 'paste import saved palette swatches css tokens variables hex clipboard',
  'copy saved palette': 'saved palette swatches hex colors copy clipboard handoff',
  'copy saved palette css tokens': 'saved palette css variables tokens swatches theme handoff developer copy clipboard',
  'sort saved palette by hue': 'saved palette swatches sort hue arrange organize colors',
  'copy recent colors': 'recent colors swatches history hex copy clipboard handoff',
  'copy recent colors css tokens': 'recent colors css variables tokens swatches history theme handoff developer copy clipboard',
  'save recent colors to palette': 'recent colors swatches save palette persist reusable',
  'clear recent colors': 'recent colors swatches history clear reset remove',
  zoom: 'magnify scale view',
  hand: 'pan scroll grab view',
}, RECENT_TOOL_ALIASES);

/**
 * Exact requests share one preference order across Search Commands and Ask, so a phrase here also gives Ask a tool
 * offer, and an offer stops the engine opening by itself for those words. Leave out what the engine or On-Device
 * Upscale answers ("upscale", "whiten teeth") and any phrase Ask already answers with another command.
 */
export const COMMAND_PHRASES: Readonly<Record<string, readonly string[]>> = mergePhrases({
  'gaussian blur': ['blur'],
  'blur / sharpen brush': ['blur brush', 'sharpen brush', 'blur and sharpen', 'blur sharpen brush', 'sharpen the eyes', 'sharpen eyes'],
  'denoise (non-local means)': ['reduce noise', 'remove noise', 'less noise', 'denoise', 'fix noise', 'clean up noise', 'make it less grainy', 'less grainy', 'less grain', 'reduce grain', 'remove jpeg artifacts', 'remove jpeg artefacts', 'fix jpeg artifacts', 'fix jpeg squares', 'remove jpeg squares', 'jpeg artifacts', 'jpeg artefacts', 'jpeg squares', 'jpeg blocks', 'remove jpeg blocks', 'fix jpeg blocks', 'compression artifacts', 'compression artefacts', 'compression squares', 'compression blocks', 'remove compression artifacts', 'fix compression artifacts', 'blocky', 'its pixelated', "it's pixelated", 'pixelated', 'fix pixelation', 'remove pixelation', 'unpixelate', 'deblock'],
  straighten: ['straighten', 'straighten it', 'level the horizon', 'straighten the horizon', 'fix the horizon', 'fix the tilt', 'level it', 'straighten image', 'straighten picture'],
  'free transform': ['transform', 'straighten it', 'level the horizon', 'perspective', 'fix perspective', 'correct perspective', 'perspective correction'],
  'crop: square (1:1)': ['crop to square', 'square crop', 'crop 1:1', 'make it square', 'crop for instagram'],
  'crop: 4:3': ['crop 4:3'],
  'crop: 4:5': ['crop 4:5', 'instagram portrait'],
  'crop: 3:2': ['crop 3:2'],
  'crop: 13 × 18 cm (18:13)': ['crop 18:13', 'crop 13×18'],
  'crop: 16:9': ['crop 16:9', 'widescreen crop'],
  'crop: 9:16': ['crop 9:16', 'story', 'reel'],
  'crop: original ratio': ['crop to original ratio'],
  crop: ['crop to square', 'square crop', 'crop 1:1', 'make it square', 'crop for instagram', 'crop 4:3', 'crop 4:5', 'instagram portrait', 'crop 3:2', 'crop 18:13', 'crop 13×18', 'crop 16:9', 'widescreen crop', 'crop 9:16', 'story', 'reel', 'crop to original ratio', 'straighten it', 'level the horizon', 'crop picture', 'aspect ratio', 'change aspect ratio'],
  'flip horizontal': ['flip it', 'flip', 'mirror it', 'flip image', 'flip photo', 'flip picture', 'mirror image', 'mirror photo', 'flip horizontally'],
  'flip vertical': ['flip it', 'flip', 'mirror it', 'flip image', 'flip photo', 'flip picture', 'mirror image', 'mirror photo', 'flip vertically', 'flip upside down'],
  'prepare image sizes': ['resize for instagram', 'resize for facebook', 'resize for web', 'resize for email', 'social media'],
  'export for web': ['export as jpeg', 'export as jpg', 'export as png', 'export as webp', 'save as jpeg', 'download as jpg', 'save photo', 'save picture', 'download photo', 'download picture', 'save as png', 'save as jpg', 'save as webp', 'save as pdf', 'export as pdf', 'convert to jpg', 'convert to jpeg', 'convert to png', 'convert to webp', 'convert to pdf', 'file format', 'change file format', 'file size', 'reduce file size', 'smaller file', 'compress image', 'compress photo'],
  'rotate 90° ccw': ['rotate left', 'turn left'],
  // Bare "rotate" keeps meaning the quarter turn now that the shorter-titled Rotate 180° sits beside it.
  'rotate 90° cw': ['rotate right', 'turn it', 'rotate', 'turn right', 'rotate image', 'rotate photo', 'rotate picture', 'turn image', 'turn photo'],
  'rotate layer 90° ccw': ['rotate left'],
  'rotate layer 90° cw': ['rotate right', 'turn it'],
  'add text layer': ['add text', 'write on it', 'text box', 'add text box', 'insert text', 'write text', 'watermark', 'add watermark'],
  'canvas size': ['add a border', 'frame it', 'white border', 'add white border', 'add frame', 'add padding', 'change canvas size'],
  'image size': ['bigger', 'smaller', 'make it bigger', 'make it smaller', 'shrink it', 'resize image', 'resize photo', 'resize picture', 'change size', 'change image size', 'change photo size', 'change dimensions', 'scale image', 'scale photo', 'scale down', 'reduce size', 'make image smaller', 'make photo smaller', 'make bigger', 'make image bigger', 'make photo bigger', 'scale up'],
  'fit on screen': ['fit to screen', 'fit image', 'fit photo'],
  // Enabled actions rank ahead of disabled creation rows when the active layer already has a mask.
  'add mask': ['mask', 'add mask', 'layer mask'],
  'hide all': ['mask', 'add mask', 'layer mask'],
  'reveal selection': ['mask', 'add mask', 'layer mask'],
  'hide selection': ['mask', 'add mask', 'layer mask'],
  'show mask alone': ['mask', 'view mask', 'show the mask'],
  'invert mask': ['mask', 'invert the mask'],
  'disable layer mask': ['mask', 'hide the mask', 'disable the mask'],
  'enable layer mask': ['mask', 'enable the mask'],
  'mask to selection': ['turn the mask into a selection', 'select the mask'],
  'copy mask to layer': ['copy the mask to this layer', 'copy mask to another layer'],
  'copy mask': ['copy the mask'],
  'paste mask': ['paste the mask'],
  'feather mask': ['feather the mask'],
  'mask density': ['change mask density'],
  'show before and after': ['compare', 'before and after', 'show original', 'toggle before after'],
  'hide before and after': ['compare', 'before and after', 'toggle before after'],
  new: ['new file', 'new image', 'new picture'],
  open: ['open image', 'open photo', 'open picture', 'upload', 'upload image', 'upload photo', 'upload picture', 'load photo'],
  'open recent': ['recent files', 'recent photos', 'recent images', 'recent documents', 'remove recent', 'remove from recents', 'clear recent'],
  'place as layer': ['logo', 'add logo', 'insert logo', 'watermark', 'add watermark', 'add image', 'add photo', 'add picture'],
  'close photo': ['close file', 'close tab', 'close image', 'close document', 'close picture'],
  'save project': ['save file', 'save work', 'save my work'],
  'export svg (.svg)': ['export as svg', 'save as svg', 'vector export', 'export logo'],
  'export photoshop (.psd)': ['export psd', 'export as psd', 'save as psd'],
  'copy to clipboard': ['copy image', 'copy photo', 'copy picture'],
  undo: ['go back', 'undo last step', 'undo last change'],
  'paste photo': ['paste image', 'paste picture'],
  'remove red-eye': ['red eye', 'redeye', 'red eyes', 'remove red eye', 'remove red eyes', 'fix red eye', 'fix red eyes', 'red eye removal', 'red eye correction'],
  'find specks': ['dust', 'specks', 'speck', 'spots', 'lint', 'scratches', 'clean', 'remove dust', 'dust removal', 'dust and scratches', 'clean dust', 'clean specks', 'remove specks', 'remove spots', 'remove lint', 'remove scratches', 'spot removal'],
  'auto levels': ['auto fix', 'auto enhance', 'auto adjust'],
  'auto color': ['color correction', 'correct color', 'auto adjust'],
  'auto contrast': ['auto fix', 'auto enhance', 'auto adjust'],
  'black & white': ['bw'],
  'hue-saturation': ['change color', 'change colors', 'replace color', 'recolor'],
  'selective color': ['change color', 'change colors', 'replace color'],
  'flatten image': ['flatten layers', 'merge all layers', 'combine all layers'],
  'new layer': ['add new layer'],
  'merge down': ['combine layers'],
  'apply outline fx': ['add stroke'],
  'rgb noise': ['add noise'],
  'film grain': ['add noise'],
  none: ['deselect', 'unselect', 'deselect all', 'unselect all', 'clear selection', 'cancel selection', 'select none'],
  grow: ['grow selection'],
  shrink: ['shrink selection'],
  feather: ['feather edges'],
  'refine edge': ['refine selection'],
  'replace background': ['change background', 'delete background', 'erase background', 'background removal', 'remove bg'],
  'actual size': ['full size', 'view full size', '100 percent'],
  'show rulers': ['hide rulers', 'toggle rulers'],
  'hide rulers': ['show rulers', 'toggle rulers'],
  'show guides': ['hide guides', 'toggle guides'],
  'hide guides': ['show guides', 'toggle guides'],
  'new guide': ['add guide', 'add guides', 'create guide', 'show guides'],
  'clear guides': ['remove guides', 'delete guides'],
  'enable snap to guides': ['snapping', 'toggle snapping', 'turn on snapping'],
  'disable snap to guides': ['snapping', 'toggle snapping', 'turn off snapping'],
  'show pixel grid': ['grid', 'gridlines', 'show gridlines', 'toggle grid', 'hide grid', 'hide gridlines'],
  'hide pixel grid': ['grid', 'gridlines', 'hide gridlines', 'toggle grid', 'hide grid', 'show grid', 'show gridlines'],
  'show panels': ['toggle panels'],
  'hide panels': ['toggle panels', 'close panels'],
  'zen mode': ['enter full screen', 'exit full screen', 'full screen mode'],
  'project hub': ['my projects', 'all projects', 'back to projects', 'open project', 'go home'],
  preferences: ['log in', 'login'],
  'keyboard shortcuts': ['hot keys', 'shortcut keys'],
  move: ['move tool', 'selection tool', 'pointer', 'pointer tool', 'cursor', 'arrow tool'],
  hand: ['pan', 'pan around', 'pan canvas', 'pan image', 'pan photo', 'move canvas', 'drag canvas', 'move around'],
  lasso: ['lasso tool'],
  'magic wand': ['magic wand tool'],
  'quick selection': ['quick selection tool', 'quick select', 'smart select'],
  pencil: ['pencil tool'],
  eraser: ['eraser tool'],
  smudge: ['smudge tool'],
  sponge: ['sponge tool'],
  liquify: ['liquify tool'],
  text: ['text tool'],
  zoom: ['zoom tool'],
  'color picker': ['color picker tool'],
  'healing brush': ['spot removal', 'spot remover', 'patch', 'patch tool', 'touch up', 'touch up photo'],
  'content-aware fill': ['magic eraser', 'object removal'],
  shape: ['shapes', 'add shape', 'insert shape', 'add circle', 'add square', 'add line'],
  invert: ['invert colors', 'invert image', 'invert photo'],
  'add contact shadow': ['add drop shadow'],
  'browse looks': ['browse effect presets', 'effect presets', 'save effect preset', 'filters', 'photo filters', 'effects', 'presets'],
}, RECENT_TOOL_PHRASES);

/** Articles carry no command meaning; content words remain available to the coverage check. */
export function commandWordsWithoutArticles(query: string): string {
  return normalizeTitle(query).replace(/\b(?:the|a|an)\b/gu, ' ').replace(/\s+/gu, ' ').trim();
}

/**
 * Conversational edges ("now", "please", "can you"…) come off through Ask's one shared normaliser, then articles. No
 * keyboard has a `×`, so a size typed with an x, spaced or not, reads as the phrase tables spell it: 13×18.
 */
export function normalizeCommandPhrase(query: string): string {
  if (lastPhrase?.query !== query) lastPhrase = { query, phrase: readCommandPhrase(query) };
  return lastPhrase.phrase;
}

/** One search asks this of every command in turn, always with the same words. */
let lastPhrase: { readonly query: string; readonly phrase: string } | null = null;

function readCommandPhrase(query: string): string {
  return commandWordsWithoutArticles(stripConversationalEdgesV1(query)
    .replace(/\b(?:it|this|that|(?:my|this|the) (?:photo|image|picture)) /gu, '')
    .replace(/ (?:it|this|that|(?:my|this|the) (?:photo|image|picture))$/u, '')
    .replace(/(\d) ?[x×] ?(?=\d)/gu, '$1×')
  );
}

const PHRASE_TITLES = new Map<string, string[]>();
for (const [title, phrases] of Object.entries(COMMAND_PHRASES)) {
  for (const phrase of phrases) {
    const key = normalizeCommandPhrase(phrase);
    const titles = PHRASE_TITLES.get(key) ?? [];
    if (!titles.includes(title)) titles.push(title);
    PHRASE_TITLES.set(key, titles);
  }
}

/** The titles a whole typed phrase names, the likeliest first, in the spelling `commandAliasTitle` gives. */
export function commandPhraseTitles(query: string): readonly string[] {
  return PHRASE_TITLES.get(normalizeCommandPhrase(query)) ?? [];
}

/** A command title as the phrase table spells it. */
export function commandAliasTitle(title: string): string {
  return normalizeAliasTitle(title);
}

/** Lower ranks name the photo before its individual layers, without changing command ids. */
export function commandPhraseRank(title: string, query: string): number | null {
  const rank = commandPhraseTitles(query).indexOf(commandAliasTitle(title));
  return rank < 0 ? null : rank;
}

/**
 * Extra search keywords for a command title, or `undefined` when none are
 * curated. Matching is case-insensitive and whitespace-insensitive.
 */
export function commandAliasKeywords(title: string): string | undefined {
  const key = normalizeAliasTitle(title)
    .replace(/^blur \/ sharpen$/, 'blur / sharpen brush')
    .replace(/^compare effects$/, 'show before and after')
    .replace(/^focus (properties|inspector) panel$/, 'focus adjust panel')
    .replace(/^toggle (scopes|navigator) panel$/, 'hide $1 panel');
  return COMMAND_ALIASES[key];
}

const JPEG_REPAIR_ACTION_RE = /^(?:remove|fix|clean|clean up|reduce|get rid of|smooth|smooth out|repair|clear|less) (?:(?:the|these|those|some|all|my) )?(?:(?:jpe?g )?(?:compression )?art[ei]facts?|(?:jpe?g |compression )(?:squares?|blocks?)|(?:jpe?g |compression )?blockiness|(?:jpe?g )?compression(?: noise| damage| issues?| problems?)?|pixel(?:l)?ation)(?: (?:on|in|from|of) (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic)))?$/u;
const JPEG_REPAIR_NOUN_RE = /^(?:(?:the|these|those) )?(?:jpe?g (?:art[ei]facts?|squares?|blocks?|blockiness|compression(?: art[ei]facts?| squares?| blocks?)?)|compression (?:art[ei]facts?|squares?|blocks?|blockiness))$/u;
const JPEG_REPAIR_BLOCKY_RE = /^(?:(?:(?:it(?:'s| is)|its|this is|that(?:'s| is)|(?:the|this|that|my) (?:photo|image|picture|pic) (?:is|looks?|seems?)|it (?:looks?|seems?)) )?(?:(?:a (?:bit|little)|slightly|too|so|very|really|super|kind of|kinda|sort of|quite|pretty|way|still) )?(?:blocky|pixel(?:l)?ated)(?:,? (?:fix(?: (?:it|this|that))?|clean(?: (?:it|this|that))? up))?|(?:make (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic)) )?less (?:blocky|pixel(?:l)?ated)|fix (?:the |this )?(?:blocky|pixel(?:l)?ated) (?:photo|image|picture|pic|look)|(?:un-?pixel(?:l)?ate|de-?pixel(?:l)?ate|de-?block)(?: (?:it|this|that|(?:the|this|that|my) (?:photo|image|picture|pic)))?)$/u;

/** JPEG-square, compression-artifact, blocky and pixelated-complaint requests (never "pixelate this"). */
export function isJpegRepairRequest(query: string): boolean {
  const spoken = stripConversationalEdgesV1(query);
  if (!spoken) return false;
  return JPEG_REPAIR_ACTION_RE.test(spoken) || JPEG_REPAIR_NOUN_RE.test(spoken) || JPEG_REPAIR_BLOCKY_RE.test(spoken);
}

/** True when the whole request or any clause of a compound request asks to clean up JPEG squares or artifacts. */
export function hasJpegRepairClause(query: string): boolean {
  if (isJpegRepairRequest(query)) return true;
  const clauses = query.split(/\s*(?:,|;|\band\b|\bthen\b|\balso\b)\s*/iu);
  return clauses.length > 1 && clauses.some((clause) => isJpegRepairRequest(clause));
}

/** Ask and Search Commands read noise wording through the same complete-phrase matcher. */
export function isNoiseReductionRequest(query: string): boolean {
  return commandPhraseRank('Denoise (Non-Local Means)', query) !== null || isJpegRepairRequest(query);
}
