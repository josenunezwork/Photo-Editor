/*
 * What a person keeps when they open the installed app with no connection.
 *
 * Every file the offline build ships is in one of four places, and this table is where the decision is written:
 *
 * - install: stored before the app reports itself installed. Anything that protects work (autosave, recovery, save,
 *   open, export) and small tools used every day. It counts against the install budget in check-bundle-budget.ts.
 * - background: fetched by the service worker once the app has been idle for a while, into the same cache and under
 *   the same digest rules as the install set (public/sw.js, `GIMPSHOP_WARM`). Larger everyday tools. Skipped under
 *   data saver; a failed or cut-off download stores nothing and is tried again on the next visit.
 * - online-once: fetched the first time it is used, and kept. Very large models and their runtimes, and what needs a
 *   connection anyway. A person offline sees that it needs a connection once.
 * - unused: shipped for others (link previews, licence text); the app itself never asks for it.
 *
 * Files the install manifest already lists by root (`assets/`) need no line here. Everything else does:
 * `offlineDecisionErrors` fails the bundle check for any emitted file this table does not decide, so a new worker or
 * lazy part cannot reach people with its offline behaviour left to chance.
 *
 * Paths are matched without Vite's content hash. A `root/*` line decides every file of a root that holds one
 * feature, so a chunk that feature splits off later shares its fate. The two roots that gather many features
 * (`worker-lazy/`, `segmentation-lazy/`) and the `assets/` exceptions are named file by file instead: there a new
 * name is a new feature, and must be decided.
 */

export type OfflineTier = 'install' | 'background' | 'online-once' | 'unused';

export interface OfflineDecision {
  readonly tier: OfflineTier;
  /** What a person cannot do offline until this file is stored. */
  readonly loses: string;
}

const install = (loses: string): OfflineDecision => ({ tier: 'install', loses });
const background = (loses: string): OfflineDecision => ({ tier: 'background', loses });
const onlineOnce = (loses: string): OfflineDecision => ({ tier: 'online-once', loses });
const unused = (loses: string): OfflineDecision => ({ tier: 'unused', loses });

const SEGMENTATION_MODEL = 'Select Subject, Point and on-device cut-outs (a model of about 15 MB, and a 2.8 MB runtime)';
const SAMPLE_PROJECT = 'making the sample project (one already made stays)';

/** Keyed by the emitted path without its content hash (`offlineStem`). */
export const OFFLINE_DECISIONS: Readonly<Record<string, OfflineDecision>> = {
  'theme.js': install('starting in the saved theme, without a flash of the other one'),
  // Work that must never be lost, and the tools a photo is edited with every day.
  'worker-lazy/codec-worker-decode.js': install('opening a photo'),
  'worker-lazy/codec-worker-recovery.js': install('crash recovery: autosave and restore'),
  'worker-lazy/resourcePageFile.worker.js': install('changing quickly between large photos of many layers'),
  'worker-lazy/codec-worker-export.js': install('export'),
  'worker-lazy/jpeg_encoder.wasm': install('JPEG export'),
  'worker-lazy/selectionFill.worker.js': install('Content-Aware Fill and Smooth Fill'),
  'worker-lazy/wandSelect.worker.js': install('the Magic Wand'),
  'worker-lazy/maskSelection.worker.js': install('the selection outline'),
  'worker-lazy/livewire.worker.js': install('Intelligent Scissors'),
  'worker-lazy/filters.wasm': install('resizing a photo for export'),
  'export-dialog-lazy/*': install('the Export dialog'),
  'image-codecs-lazy/*': install('opening and exporting PNG, JPEG and WebP'),
  'project-photo-conflict-lazy/*': install('saving a project photo that changed elsewhere'),
  'document-close-review-lazy/*': install('closing tabs with unsaved work'),
  'library-snapshot-open-lazy/*': install('opening a saved version'),
  'library-source-recovery-lazy/*': install('recovering a project photo’s source'),
  'wand-select-host-lazy/*': install('the Magic Wand'),
  'native-selection-lazy/*': install('the selection tools'),
  'gpu-paint-lazy/*': install('the brush'),
  'text-format-lazy/*': install('the Text tool'),

  // Larger everyday tools, fetched once the app is idle.
  'agent-lazy/*': background('Ask'),
  'agent-provider-lazy/*': background('Ask (its provider settings and the no-provider path)'),
  'agent-brief-lazy/*': background('Ask briefs'),
  'agent-review-lazy/*': background('Ask review'),
  'agent-project-lazy/*': background('Ask across a project'),
  'agent-learn-lazy/*': background('Ask learning from edits'),
  'agent-look-lazy/*': background('Ask looks'),
  'editor-coach-lazy/*': background('the editor coach and the sample project’s tips'),
  'worker-lazy/askStarterThumbnailEncode.worker.js': background('Ask starter thumbnails'),
  // Only Ask and the refinement panel reach these three, so an installed copy would be code no offline start can run.
  'worker-lazy/areaMask.worker.js': background('marking an area in Ask'),
  'worker-lazy/cover.worker.js': background('cutting a thing out in Ask'),
  'worker-lazy/clearAway.worker.js': background('taking a thing away in Ask'),
  'worker-lazy/overLook.worker.js': background('looking over a finished picture in Ask'),
  'worker-lazy/compareGiven.worker.js': background('holding a finished picture against its photo in Ask'),
  'worker-lazy/cutOut.worker.js': background('cutting a thing out in Ask'),
  'worker-lazy/findThings.worker.js': background('finding what stands in a photo for Ask'),
  'worker-lazy/knowCut.worker.js': background('cutting out the photos of a set in Ask'),
  'worker-lazy/plainCut.worker.js': background('cutting out the photos of a set in Ask'),
  'canvas-extension-lazy/*': background('Ask edits that reach past the canvas edge'),
  'worker-lazy/refinement.worker.js': background('the selection refinement panel'),
  'worker-lazy/quickSelect.worker.js': background('Quick Selection'),
  'worker-lazy/steady.worker.js': background('Steady Lasso and Keep to the edge'),
  'worker-lazy/findSpecks.worker.js': background('Find Specks'),
  'worker-lazy/findCables.worker.js': background('Find Cables and Wires'),
  'worker-lazy/cleanPage.worker.js': background('Clean Up a Page'),
  'worker-lazy/learnFromPair.worker.js': background('Learn From a Pair'),
  'worker-lazy/lookFromPhotos.worker.js': background('Make a Look from Photos'),
  'worker-lazy/changeWords.worker.js': background('Change Words in Photo'),
  'worker-lazy/regionTileSpillFile.worker.js': background('fast Undo of large changes; without it Undo writes the slower way'),
  'worker-lazy/lightField.worker.js': background('Add Light'),
  'worker-lazy/paintByNumbers.worker.js': background('Paint by Numbers'),
  'worker-lazy/backgroundBlur.worker.js': background('Background Blur'),
  'worker-lazy/touchUpPortrait.worker.js': background('Touch Up Portrait'),
  'worker-lazy/surface.worker.js': background('Put on a Surface'),
  'worker-lazy/restoreOldPhoto.worker.js': background('Restore Old Photo'),
  'worker-lazy/colorOldPhoto.worker.js': background('Color an Old Photo'),
  'worker-lazy/photoMap.worker.js': background('the numbered map of a photo'),
  'worker-lazy/skyMask.worker.js': background('Select Sky and Sky'),
  'worker-lazy/quietThingMask.worker.js': background('Quiet a Thing'),
  'worker-lazy/traceShapes.worker.js': background('Turn into Shapes'),
  'worker-lazy/combineGroupPhotos.worker.js': background('Combine Group Photos'),
  'worker-lazy/photoMosaic.worker.js': background('Photo Mosaic'),
  'worker-lazy/printRender.worker.js': background('Print and print-shop PDFs'),
  'worker-lazy/movingPictureEncode.worker.js': background('Export Moving Picture'),
  'worker-lazy/hidePrivateDetails.worker.js': background('Hide Private Details'),
  'worker-lazy/hidePrivateFind.worker.js': background('Hide Private Details'),
  'worker-lazy/panorama.worker.js': background('Join into a Panorama'),
  'worker-lazy/otherPhoto.worker.js': background('Add from Another Photo'),
  'worker-lazy/openRasterLooksDifferent.worker.js': background('checking opened OpenRaster files'),
  'worker-lazy/autoLensCorrection.worker.js': background('Lens Correction Auto'),
  'worker-lazy/quickPhotoEdit.worker.js': background('quick photo edits'),
  'worker-lazy/matchColorCube.worker.js': background('Match Color to Reference'),
  'heic-lazy/*': background('opening HEIC photos'),
  'photoshop-lazy/*': background('opening Photoshop files'),
  'photoshop-vendor-lazy/*': background('opening Photoshop files'),
  'blob-ai-mark-lazy/*': background('reading the AI note of a whole file'),
  'lut-lazy/*': background('loading a .cube color lookup'),
  // The filters that rewrite a layer's pixels. Adjustments, blurs and everything else drawn by the graphics card is installed.
  'photo-action-preview-lazy/*': background('the filters’ windows and their live preview'),
  'worker-lazy/wholeLayerFilter.worker.js': background('the filters'),
  'worker-lazy/photoLayerFilter.worker.js': background('the light and surface-blur filters'),
  'worker-lazy/photoNoiseFilter.worker.js': background('noise reduction and JPEG square repair'),
  'whole-layer-filters-lazy/*': background('the filters'),
  'content-aware-scale-lazy/*': background('Content-Aware Scale'),
  'selection-refinement-lazy/*': background('the selection refinement panel, Quick Selection and Transform Selection'),
  'shape-selection-lazy/*': background('shape selection'),
  'layer-style-selection-lazy/*': background('selecting by layer style'),
  'vector-anchor-geometry-lazy/*': background('editing path anchors'),
  'saved-selection-reuse-lazy/*': background('reusing a saved selection'),
  'saved-selection-management-lazy/*': background('managing saved selections'),
  'mask-reuse-lazy/*': background('reusing a mask and the notice while one is on view'),
  'gradient-ramp-lazy/*': background('gradient ramps, moving a drawn gradient and dragging its stops'),
  'palette-extraction-lazy/*': background('extracting a palette'),
  'color-comparison-lazy/*': background('comparing colors'),
  'channel-mixer-review-lazy/*': background('the Channel Mixer review'),
  'effect-color-review-lazy/*': background('the effect color review'),
  'effect-settings-reuse-lazy/*': background('reusing effect settings'),
  'blend-if-review-lazy/*': background('the Blend If review'),
  'layer-clipping-lazy/*': background('layer clipping'),
  'layer-grouping-lazy/*': background('grouping layers'),
  'layer-naming-lazy/*': background('naming layers'),
  // Its two methods' code is `menu-rare-photographic-merge`. Merge Down, Merge Layers, Stamp and Flatten need none of this.
  'layer-photographic-merge-lazy/*': background('Exposure Fusion and Focus Stack'),
  'worker-lazy/multiLayerMerge.worker.js': background('Exposure Fusion, Focus Stack, Take People Away, Less Noise, and Line Up Photos'),
  'worker-lazy/detailUpscale.worker.js': background('Image Size Detail'),
  'clear-history-lazy/*': background('clearing History'),
  'history-return-lazy/*': background('returning to an earlier History state'),
  'history-recorder-lazy/*': background('recorded edits'),
  'menu-rare-lazy/*': background('Search Commands, the crash copy of words being typed on a photo, saving a photo too large to hold at once, running a project’s jobs, the automation API for scripts, opening TIFF photos and OpenRaster files, opening part of a document that is too large, badges and the words in them, comparing with the photo as it was opened, the small pictures of Looks and adjusted layers, the marks of a suggested step, contact shadows, the pictures of type styles, Layered Export, saved selections, Color Range, Match Color, replacing a background, Exposure Fusion and Focus Stack, All Filters, running a filter that rewrites a layer’s pixels, Replace Contents, Duplicate, the Scopes, Channels and Navigator panels, the settings of shapes and paths, the Canvas Size, New Guide, Rotate Image, Trim, Text Layer and Duplicate Layer dialogs, the sample project’s pictures, approved masks in Ask, mending the line and the shade under a whole healing stroke, framing a scanned print, cropping to the shape of a paper, the keyboard shortcuts list, tool hints, the status bar’s gestures and photo facts, the list of fonts, the example pictures of adjustments, About, Preferences, the editor handoff, annotations, Two Up, icons only background screens draw, preparing shaders before their first use, and the photo measurements, export reads and messages that several Look and Ask screens share'),
  'guide-workflow-lazy/*': background('guides'),
  'export-comparison-lazy/*': background('comparing export encodings'),
  'export-size-set-lazy/*': background('export size sets'),
  'export-delivery-review-lazy/*': background('the export delivery review'),
  'image-size-pack-lazy/*': background('image size packs'),
  'worker-lazy/codec-worker-pack.js': background('image size packs'),
  'worker-lazy/convertPhotos.worker.js': background('Convert Photos'),
  'batch-export-review-lazy/*': background('the batch export review'),
  'library-organization-lazy/*': background('organizing the library'),
  'library-version-review-lazy/*': background('reviewing saved versions'),
  'project-duplicates-lazy/*': background('finding duplicate project photos'),
  'project-deliverables-lazy/*': background('exporting a project to its destinations'),
  'project-home-lazy/*': background('project templates and the long projects list'),
  'project-families-lazy/*': background('project photo families'),
  'project-overview-lazy/*': background('the project overview'),
  'project-products-lazy/*': background('a project’s products, product list import and shot list'),
  'project-automation-lazy/*': background('running a recipe on a project, and the desktop app’s scheduled runs'),
  'project-method-lazy/*': background('project Methods'),
  'project-methods-lazy/*': background('project Methods'),
  'catalogue-check-lazy/*': background('the catalog check'),
  'marketplace-batch-lazy/*': background('marketplace batches'),
  'automation-panel-lazy/*': background('the Automation panel'),
  'automation-jobs-dialog-lazy/*': background('Jobs'),
  'job-history-lazy/*': background('Jobs history'),
  'target-review-lazy/*': background('Jobs result review'),
  'creative-studio-lazy/*': background('Creative Studio'),
  'cull-lazy/*': background('culling'),
  'cull-preview-lazy/*': background('cull previews'),
  'provenance-lazy/*': background('the pixel provenance inspector'),
  'worker-lazy/projectThumbnail.worker.js': background('project grid thumbnails'),
  'worker-lazy/projectPhotoPrep.worker.js': background('preparing project photos'),
  'worker-lazy/projectMethodBatch.worker.js': background('running a Method over a project'),
  'worker-lazy/projectMethodKeep.worker.js': background('keeping Method results'),
  'worker-lazy/walkView.worker.js': background('going through the results of a run at full size'),
  'worker-lazy/projectMethodSampleTrial.worker.js': background('trying a Method on samples'),
  'worker-lazy/projectMethodSampleSubject.worker.js': background('checking Method samples'),
  'worker-lazy/projectMethodBrandMarks.worker.js': background('Method brand marks'),
  'worker-lazy/projectMethodResultMeasure.worker.js': background('measuring Method results'),
  'worker-lazy/savedSelectionMove.worker.js': background('turning or resizing a large photo with saved selections without a pause'),
  'worker-lazy/showProduct.worker.js': background('showing the product of a held photo'),
  // Without it a run in a hidden window renews its lease on the page's slowed timer, as it did before this worker.
  'worker-lazy/steadyTimer.worker.js': background('keeping a project run on time while its window is hidden'),
  'worker-lazy/similarShots.worker.js': background('grouping similar shots'),
  'design-grammar-lazy/*': background('Designer Team'),
  'design-council-lazy/*': background('Designer Team'),
  'design-evaluators-lazy/*': background('Designer Team'),
  'design-substrate-lazy/*': background('Designer Team'),
  'design-delivery-lazy/*': background('Designer Team'),

  // Fetched on first use and kept: very large models and their runtime, and what needs a connection anyway.
  'litert-wasm/litert_wasm_internal.js': onlineOnce(SEGMENTATION_MODEL),
  'litert-wasm/litert_wasm_internal.wasm': onlineOnce(SEGMENTATION_MODEL),
  'litert-wasm/litert_wasm_compat_internal.js': onlineOnce(SEGMENTATION_MODEL),
  'litert-wasm/litert_wasm_compat_internal.wasm': onlineOnce(SEGMENTATION_MODEL),
  'litert-wasm/litert_wasm_threaded_internal.js': onlineOnce(SEGMENTATION_MODEL),
  'litert-wasm/litert_wasm_threaded_internal.wasm': onlineOnce(SEGMENTATION_MODEL),
  'assets/selfie_multiclass_256x256.tflite': onlineOnce(SEGMENTATION_MODEL),
  'worker-lazy/selfie_multiclass_256x256.tflite': onlineOnce(SEGMENTATION_MODEL),
  'assets/fsrcnn-x4-160.tflite': onlineOnce('on-device upscaling (its model needs the 2.8 MB runtime)'),
  // The model's host, which Ask and marketplace batches import before any model is asked for.
  'segmentation-lazy/local-segmentation.js': background('Ask and marketplace batches'),
  'segmentation-lazy/litert-runtime.js': onlineOnce(SEGMENTATION_MODEL),
  // Image math that Methods, marketplace batches and project families import too; it holds no model.
  'segmentation-lazy/segmentation-worker-math.js': background('project Methods, marketplace batches and project families'),
  'worker-lazy/lab-color.js': background('project Methods, marketplace batches and project families'),
  'segmentation-lazy/objectSegmentation.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/promptSegmentation.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/largeFill.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/strong-cutter.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/strongCutter.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/projectPhotoPrepObject.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'segmentation-lazy/local-upscale.js': onlineOnce('on-device upscaling (its model needs the 2.8 MB runtime)'),
  'worker-lazy/subjectCutout.worker.js': onlineOnce(SEGMENTATION_MODEL),
  'worker-lazy/hand.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/handFind.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/handFold.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/handLight.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/handLook.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/handPush.worker.js': onlineOnce('Ask working with the brushes; Ask needs a connection anyway'),
  'worker-lazy/upscale.worker.js': onlineOnce('on-device upscaling (its model needs the 2.8 MB runtime)'),
  // Not in the background with the rest of its root: 275 kB that only people who shoot RAW ever need.
  'heic-lazy/raw_decoder.wasm': onlineOnce('opening camera RAW photos'),
  // Nor these: 134 kB that only a browser whose canvas cannot write WebP needs. Every other browser never asks for them.
  'heic-lazy/export-webp.js': onlineOnce('saving WebP below 100% quality in Safari'),
  'heic-lazy/webp_enc_simd.wasm': onlineOnce('saving WebP below 100% quality in Safari'),
  // The samples: 95 to 580 kB a picture, and most people open them once or never.
  'menu-rare-lazy/menu-rare-fill-rest.js': onlineOnce(SEGMENTATION_MODEL),
  'menu-rare-lazy/sample-photo-dog.jpg': onlineOnce('the sample photo'),
  'menu-rare-lazy/sample-product-backpack.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-product-bowl.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-product-lamp.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-product-mug.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-product-shoe.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-product-vase.jpg': onlineOnce(SAMPLE_PROJECT),
  'menu-rare-lazy/sample-lake.jpg': onlineOnce('the sample document, and the second photo in What’s New'),
  'menu-rare-lazy/sample-lake-land.png': onlineOnce('the sample document'),
  'performance-lazy/*': onlineOnce('the performance diagnostics panel'),
  // The desktop shell loads from its own package and registers no service worker.
  'desktop-host-lazy/*': onlineOnce('nothing: only the desktop app uses it'),
  'menu-rare-lazy/menu-rare-ask-desk.js': onlineOnce('nothing: only the desktop app has the Python desk'),
  'worker-lazy/deskPicture.worker.js': onlineOnce('nothing: only the desktop app has the Python desk'),

  // The browser reads these itself when it installs the app, not through the worker.
  'manifest.webmanifest': unused('nothing: the browser’s own install prompt'),
  'icon.svg': unused('nothing: the browser’s own install prompt'),
  'icon-192.png': unused('nothing: the browser’s own install prompt'),
  'apple-touch-icon.png': unused('nothing: a phone’s own home-screen prompt'),
  'icon-512.png': unused('nothing: the browser’s own install prompt'),
  'icon-maskable-512.png': unused('nothing: the browser’s own install prompt'),
  'og-image.jpg': unused('nothing: link previews on other sites'),
  'og-image.svg': unused('nothing: link previews on other sites'),
  'litert-wasm/NOTICE.txt': unused('nothing: the runtime’s license text'),
};

/** Blocking scripts index.html names in its head: copied from public/ as they are, outside every chunk root. */
export const HEAD_SCRIPTS: readonly string[] = ['theme.js'];

/** A path as emitted, with Vite's `-<hash>` before the extension removed. */
export function offlineStem(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/-[\w-]{8}(\.[a-z0-9]+)$/i, '$1');
}

/** The decision for an emitted file, or undefined when this table has none. */
export function offlineDecision(path: string): OfflineDecision | undefined {
  const stem = offlineStem(path);
  const slash = stem.indexOf('/');
  return OFFLINE_DECISIONS[stem] ?? (slash > 0 ? OFFLINE_DECISIONS[`${stem.slice(0, slash)}/*`] : undefined);
}

export const offlineTier = (path: string): OfflineTier | undefined => offlineDecision(path)?.tier;

/** Files a person never asks the worker for. sw-build.ts lists none of them in the worker either. */
export const isUnservedBuildFile = (path: string) =>
  path.startsWith('.') || path.endsWith('.map') || !path.slice(path.lastIndexOf('/') + 1).includes('.')
  || ['_headers', 'sw.js', 'precache-manifest.json'].includes(path);

/** Static `import`/`export … from` specifiers of an emitted JavaScript file. Dynamic `import()` is a choice, not a need. */
function staticImports(source: string): string[] {
  return [...source.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g)].map((match) => match[1]).filter((value) => value.startsWith('.'));
}

function resolveRelative(from: string, specifier: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

const RANK: Readonly<Record<OfflineTier, number>> = { install: 0, background: 1, 'online-once': 2, unused: 3 };

/**
 * Holds a finished offline build to this table. `files` maps each emitted path to its bytes; `installUrls` is the
 * install manifest (`./`-relative). Returns one sentence per file that has no decision, or whose decision the build
 * does not keep: an installed file the manifest leaves out, or a file that cannot run before something it imports
 * has arrived.
 */
export function offlineDecisionErrors(files: ReadonlyMap<string, Uint8Array>, installUrls: readonly string[]): string[] {
  const installed = new Set(installUrls.map((url) => url.replace(/^\.\//, '')));
  const tierOf = (path: string): OfflineTier | undefined => (installed.has(path) ? 'install' : offlineTier(path));
  const errors: string[] = [];
  for (const path of [...files.keys()].sort()) {
    if (isUnservedBuildFile(path) || path === 'index.html') continue;
    const decision = offlineDecision(path);
    if (!installed.has(path) && !decision) {
      errors.push(`${path} has no offline decision. Add "${offlineStem(path)}" to OFFLINE_DECISIONS in scripts/offline-plan.ts: install if it protects work or is a small everyday tool, background if it is a larger everyday tool, online-once if it is a very large model or a rare tool, and say what a person cannot do offline without it.`);
      continue;
    }
    if (decision?.tier === 'install' && !installed.has(path)) {
      errors.push(`${path} is decided install (${decision.loses}) but the install manifest leaves it out, so ${decision.loses} fails offline. Check isInstallPrecachedImageDecodeAssetPath in scripts/sw-build.ts.`);
    }
    if (decision && decision.tier !== 'install' && installed.has(path)) {
      errors.push(`${path} is decided ${decision.tier} but the install manifest lists it. Change its decision to install, or stop listing it.`);
    }
    const tier = tierOf(path);
    if (tier === undefined || !path.endsWith('.js')) continue;
    for (const target of staticImports(new TextDecoder().decode(files.get(path)))) {
      const resolved = resolveRelative(path, target);
      const needed = tierOf(resolved);
      if (!files.has(resolved) || needed === undefined || RANK[needed] <= RANK[tier]) continue;
      errors.push(`${path} (${tier}) cannot start offline: it imports ${resolved}, which is ${needed}. Give ${offlineStem(resolved)} the same decision or an earlier one.`);
    }
  }
  return errors;
}
