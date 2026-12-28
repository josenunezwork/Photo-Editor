import { getOpDefinition, opFindsItsArea } from '@/engine/ops/registry';
import { adjustmentOriginMenu } from '@/lib/effect/adjustmentLayerMenuRows';
import { openAddLight } from '@/lib/shell/addLightState';
import { openBackgroundBlur } from '@/lib/shell/backgroundBlurState';
import { openChooseByEye } from '@/lib/shell/chooseByEyeState';
import { openCleanPage } from '@/lib/shell/cleanPageState';
import { openColorOldPhoto } from '@/lib/shell/colorOldPhotoState';
import { openLearnFromPair } from '@/lib/shell/learnFromPairState';
import { openPaintByNumbers } from '@/lib/shell/paintByNumbersState';
import { invertActiveTarget, SHORTCUTS } from '@/lib/shell/keymap';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import type { useMenuEffectPreviewBindings } from '@/lib/shell/menuEffectPreview';
import { openQuietThing } from '@/lib/shell/quietThingState';
import { openRecoverDetail } from '@/lib/shell/recoverDetailState';
import { openRestoreOldPhoto } from '@/lib/shell/restoreOldPhotoState';
import { openSkyMood } from '@/lib/shell/skyMoodState';
import { NO_PHOTO_LAYER_REASON } from '@/lib/shell/smoothSkinRequest';
import { openToneAdjustmentOfType, untouchedTopEffectId } from '@/lib/shell/toneAdjustmentEntry';
import { openTouchUpPortrait } from '@/lib/shell/touchUpPortraitState';
import { DENOISE_FILTER_COPY } from '@/lib/wholeLayerFilterCopy';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type EditorState } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { openFindCables } from '@/ui/canvas/findSpecksState';
import type { WholeLayerFilterMethod } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { adjustmentValueCommand } from '@/ui/layout/menuBar/adjustmentValueCommand';
import { lookCommand } from '@/ui/layout/menuBar/lookCommand';
import { menuLeafPaletteId } from '@/ui/layout/menuBar/menuCommandTitle';
import { menuFilterCommand } from '@/ui/layout/menuFilterCommand';
import { menuRepairCommand } from '@/ui/layout/menuRepairCommand';
import type { DropdownItem } from '@/ui/primitives/Dropdown';

const EFFECT_SHORTCUTS: Partial<Record<AdjustmentOpType, string>> = {
  levels: SHORTCUTS.levels,
  curves: SHORTCUTS.curves,
  'hue-saturation': SHORTCUTS.hueSaturation,
  'color-balance': SHORTCUTS.colorBalance,
  'invert-perceptual': SHORTCUTS.invertColors,
  desaturate: SHORTCUTS.desaturate,
};

export interface LookMenuRowsContext extends Pick<EditorState,
  'addEffectToActiveLayer' | 'applyAutoColor' | 'applyAutoContrast' | 'applyAutoLevels' | 'applyAutoWhiteBalance'
> {
  actions: CanvasActions | null;
  activeLayer: Layer | null;
  bakedFilterAvailability: { disabled: boolean; disabledReason: string | undefined };
  bakedFilterRefusal: string | undefined;
  canAddEffect: boolean;
  canCutPixels: boolean;
  hasDocument: boolean;
  hasMatchColorReference: boolean;
  hasPhoto: boolean;
  hasRasterBelow: boolean;
  menuEffectPreview: ReturnType<typeof useMenuEffectPreviewBindings>;
  openFilterDialog: (method: string, label: string) => void;
  paletteDisabledReason: (menuLabel: string, title: string) => string;
}

/**
 * Builds the look and filter rows once so Image keeps the registered command ids (recipes, pins, Ask) in its
 * palette-only list while Filter displays every look adjustment and filter grouped by wish.
 */
export function buildLookMenuRows(context: LookMenuRowsContext): {
  readonly chooseByEyeMenuItem: DropdownItem;
  readonly filterWishGroups: DropdownItem[];
  readonly imageLookPaletteOnly: DropdownItem[];
} {
  const {
    actions, activeLayer, addEffectToActiveLayer, applyAutoColor, applyAutoContrast, applyAutoLevels,
    applyAutoWhiteBalance, bakedFilterAvailability, bakedFilterRefusal, canAddEffect, canCutPixels,
    hasDocument, hasMatchColorReference, hasPhoto, hasRasterBelow, menuEffectPreview, openFilterDialog, paletteDisabledReason,
  } = context;
  const noDocumentReason = menuCommandsCopy.openOrCreateDocument;

  const imageLookPaletteOnly: DropdownItem[] = [];

  /** Registers an Image-owned command in Image's paletteOnly list and returns its visual menuOnly row for Filter. */
  const fromImage = (item: DropdownItem): DropdownItem => {
    const id = menuLeafPaletteId('Image', item);
    const registered: DropdownItem = item.disabled && !item.disabledReason
      ? { ...item, disabledReason: paletteDisabledReason('Image', item.label.replace(/…$/u, '')) }
      : item;
    imageLookPaletteOnly.push(registered);
    return { ...registered, commandId: id, menuOnly: true, originalLabel: item.label };
  };

  const effectRow = (type: AdjustmentOpType): DropdownItem => {
    const def = getOpDefinition(type);
    const invertOnAdjustment = type === 'invert-perceptual' && activeLayer?.type === 'adjustment';
    const onApply = type === 'invert-perceptual'
      ? () => invertActiveTarget(useEditorStore.getState(), actions?.showToast)
      : () => addEffectToActiveLayer(type);
    const binding = invertOnAdjustment
      ? { onSelect: onApply }
      : menuEffectPreview({ type }, def.label, onApply);
    const findsPhoto = opFindsItsArea(type), refused = findsPhoto ? !hasPhoto : !canAddEffect;
    const base: DropdownItem = {
      label: def.label,
      shortcut: EFFECT_SHORTCUTS[type],
      disabled: refused,
      ...(findsPhoto && refused && hasDocument ? { disabledReason: NO_PHOTO_LAYER_REASON } : {}),
      ...binding,
    };
    const item: DropdownItem = def.params.length === 0 ? base : {
      ...base,
      managesFocusOnClose: true,
      onSelect: adjustmentValueCommand(type, 'effect', () => {
        if ('preview' in binding && untouchedTopEffectId(useEditorStore.getState().document, type)) binding.preview.hide();
        openToneAdjustmentOfType(type, binding.onSelect, true);
      }),
    };
    return adjustmentOriginMenu(def.category) === 'Image' ? fromImage(item) : item;
  };

  const bakedRow = (label: string, method: WholeLayerFilterMethod, title: string, extra?: Partial<DropdownItem>): DropdownItem =>
    fromImage({
      label,
      opensDialog: true,
      ...bakedFilterAvailability,
      ...extra,
      onSelect: menuFilterCommand(actions, openFilterDialog, method, title),
    });

  const chooseByEyeMenuItem = fromImage({
    label: 'Choose by Eye…',
    commandId: 'editor.image.choose-by-eye',
    opensDialog: true,
    sideEffect: 'reversible-edit',
    disabled: !hasDocument,
    disabledReason: noDocumentReason,
    onSelect: openChooseByEye,
  });

  const autoDisabled = !canAddEffect || activeLayer?.type !== 'raster';
  const autoReason = autoDisabled ? (!hasDocument ? noDocumentReason : 'Select a photo layer first') : undefined;
  const autoRows: DropdownItem[] = [
    fromImage({ label: 'Auto Levels', disabled: autoDisabled, disabledReason: autoReason, ...menuEffectPreview({ auto: 'levels' }, 'Auto Levels', applyAutoLevels) }),
    fromImage({ label: 'Auto Color', disabled: autoDisabled, disabledReason: autoReason, ...menuEffectPreview({ auto: 'color' }, 'Auto Color', applyAutoColor) }),
    fromImage({ label: 'Auto Contrast', disabled: autoDisabled, disabledReason: autoReason, ...menuEffectPreview({ auto: 'contrast' }, 'Auto Contrast', applyAutoContrast) }),
    fromImage({ label: 'Auto White Balance', disabled: autoDisabled, disabledReason: autoReason, ...menuEffectPreview({ auto: 'white-balance' }, 'Auto White Balance', applyAutoWhiteBalance) }),
  ];

  // Dither (Floyd–Steinberg) stays palette-only in Image; Filter ▸ Texture & Pixels ▸ Dither is the menu row.
  imageLookPaletteOnly.push({
    label: 'Dither (Floyd–Steinberg)…',
    opensDialog: true,
    ...bakedFilterAvailability,
    disabledReason: bakedFilterRefusal ?? paletteDisabledReason('Image', 'Dither (Floyd–Steinberg)'),
    onSelect: menuFilterCommand(actions, openFilterDialog, 'ditherImage', 'Dither (Floyd–Steinberg)'),
  });

  const sep: DropdownItem = { label: '-' };

  const filterWishGroups: DropdownItem[] = [
    { label: 'Auto Fix', children: autoRows },
    sep,
    {
      label: 'Light',
      children: [
        effectRow('brightness-contrast'),
        effectRow('exposure'),
        effectRow('levels'),
        effectRow('curves'),
        effectRow('shadows-highlights'),
        effectRow('clarity'),
        sep,
        bakedRow('Retinex (MSRCR)…', 'retinexImage', 'Retinex (MSRCR)'),
        bakedRow('Adaptive Equalize (CLAHE)…', 'adaptiveEqualize', 'Adaptive Equalize (CLAHE)'),
        bakedRow('Dehaze…', 'dehazeImage', 'Dehaze'),
        fromImage({
          label: 'Add Light…',
          commandId: 'editor.image.add-light',
          sideEffect: 'reversible-edit',
          opensDialog: true,
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: lookCommand('add-light', actions, () => openAddLight()),
        }),
        fromImage({
          label: 'Sky…',
          commandId: 'editor.image.sky',
          sideEffect: 'reversible-edit',
          opensDialog: true,
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: lookCommand('sky', actions, openSkyMood),
        }),
        fromImage({ label: 'Equalize', ...bakedFilterAvailability, onSelect: () => actions?.equalizeImage() }),
        sep,
        effectRow('vignette'),
        effectRow('glow'),
        effectRow('light-leak'),
        effectRow('lens-flare'),
      ],
    },
    {
      label: 'Color',
      children: [
        effectRow('color-temperature'),
        effectRow('vibrance'),
        effectRow('hue-saturation'),
        effectRow('color-balance'),
        effectRow('black-white'),
        effectRow('desaturate'),
        effectRow('selective-color'),
        effectRow('channel-mixer'),
        sep,
        fromImage({
          label: 'Quiet a Thing…',
          commandId: 'editor.image.quiet-a-thing',
          sideEffect: 'reversible-edit',
          opensDialog: true,
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: lookCommand('quiet-a-thing', actions, openQuietThing),
        }),
        fromImage({
          label: MATCH_COLOR_COPY.menu,
          commandId: 'editor.image.match-color-to-reference',
          sideEffect: 'reversible-edit',
          opensDialog: true,
          disabled: !canCutPixels || !hasMatchColorReference,
          disabledReason: !canCutPixels ? paletteDisabledReason('Image', 'Match Color to Layer Below') : !hasMatchColorReference ? MATCH_COLOR_COPY.needsReference : undefined,
          onSelect: lookCommand('match-color', actions, () => actions?.openMatchColorReference()),
        }),
        fromImage({
          label: 'Learn From a Pair…',
          commandId: 'editor.image.learn-from-pair',
          sideEffect: 'reversible-edit',
          opensDialog: true,
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: lookCommand('learn-from-pair', actions, openLearnFromPair),
        }),
        fromImage({
          label: 'Match Color to Layer Below',
          disabled: !canCutPixels || !hasRasterBelow,
          onSelect: () => actions?.matchColorToBelow(),
        }),
        sep,
        effectRow('split-toning'),
        effectRow('sepia'),
        effectRow('photo-filter'),
        effectRow('gradient-map'),
        effectRow('tritone'),
        effectRow('color-fill'),
        effectRow('invert-perceptual'),
        effectRow('invert-linear'),
      ],
    },
    {
      label: 'Sharp and Soft',
      children: [
        effectRow('sharpen'),
        {
          label: 'Recover Detail…',
          commandId: 'editor.filter.recover-detail',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument || bakedFilterAvailability.disabled,
          disabledReason: !hasDocument ? noDocumentReason
            : bakedFilterAvailability.disabledReason ?? (bakedFilterAvailability.disabled ? 'Select an unlocked raster layer first' : undefined),
          onSelect: lookCommand('recover-detail', actions, openRecoverDetail),
        },
        effectRow('unsharp-mask'),
        effectRow('high-pass'),
        sep,
        effectRow('gaussian-blur'),
        effectRow('box-blur'),
        effectRow('motion-blur'),
        effectRow('radial-blur'),
        effectRow('tilt-shift'),
        {
          label: 'Background Blur…',
          commandId: 'editor.filter.background-blur',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: lookCommand('background-blur', actions, openBackgroundBlur),
        },
        sep,
        bakedRow('Surface Blur…', 'surfaceBlur', 'Surface Blur'),
        bakedRow('Edge-Preserving Smooth (Anisotropic)…', 'anisotropicSmooth', 'Edge-Preserving Smooth (Anisotropic)'),
      ],
    },
    {
      label: 'Clean Up',
      children: [
        fromImage({
          label: 'Restore Old Photo…',
          commandId: 'editor.image.restore-old-photo',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasPhoto,
          disabledReason: !hasDocument ? noDocumentReason : NO_PHOTO_LAYER_REASON,
          onSelect: menuRepairCommand(actions, 'restore', openRestoreOldPhoto),
        }),
        fromImage({
          label: 'Color an Old Photo…',
          commandId: 'editor.image.color-old-photo',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasPhoto,
          disabledReason: !hasDocument ? noDocumentReason : NO_PHOTO_LAYER_REASON,
          onSelect: openColorOldPhoto,
        }),
        fromImage({
          label: 'Clean Up a Page…',
          commandId: 'editor.image.clean-up-page',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: menuRepairCommand(actions, 'page', openCleanPage),
        }),
        {
          label: 'Find Cables and Wires…',
          commandId: 'editor.filter.find-cables-and-wires',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument || bakedFilterAvailability.disabled,
          disabledReason: !hasDocument ? noDocumentReason
            : bakedFilterAvailability.disabledReason ?? (bakedFilterAvailability.disabled ? 'Select an unlocked raster layer first' : undefined),
          onSelect: menuRepairCommand(actions, 'cables', openFindCables),
        },
        sep,
        bakedRow(DENOISE_FILTER_COPY.title + '…', 'denoiseImage', DENOISE_FILTER_COPY.title, {
          disabledReason: bakedFilterRefusal ?? (canCutPixels ? undefined : paletteDisabledReason('Image', DENOISE_FILTER_COPY.title)),
        }),
        bakedRow('Total Variation Denoise…', 'tvDenoise', 'Total Variation Denoise'),
        bakedRow('Median Filter…', 'medianDenoise', 'Median Filter'),
        sep,
        {
          label: 'Touch Up Portrait…',
          commandId: 'editor.filter.touch-up-portrait',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: menuRepairCommand(actions, 'portrait', openTouchUpPortrait),
        },
        effectRow('smooth-skin'),
        sep,
        effectRow('lens-correction'),
      ],
    },
    {
      label: 'Make It Art',
      children: [
        effectRow('oil-paint'),
        bakedRow('Painterly (Anisotropic Kuwahara)…', 'oilPaintImage', 'Painterly (Anisotropic Kuwahara)'),
        effectRow('sketch'),
        bakedRow('Ink Sketch (XDoG)…', 'inkSketch', 'Ink Sketch (XDoG)'),
        bakedRow('Crosshatch Sketch…', 'crosshatchImage', 'Crosshatch Sketch'),
        bakedRow('Stipple (Weighted Voronoi)…', 'stippleImage', 'Stipple (Weighted Voronoi)'),
        effectRow('comic'),
        {
          label: 'Paint by Numbers…',
          commandId: 'editor.filter.paint-by-numbers',
          opensDialog: true,
          sideEffect: 'reversible-edit',
          disabled: !hasDocument,
          disabledReason: noDocumentReason,
          onSelect: openPaintByNumbers,
        },
        sep,
        effectRow('halftone'),
        bakedRow('CMYK Halftone…', 'halftoneImage', 'CMYK Halftone'),
        bakedRow('Low Poly…', 'lowPolyImage', 'Low Poly'),
        bakedRow('Superpixel Mosaic…', 'superpixelMosaic', 'Superpixel Mosaic'),
        bakedRow('Quantize Colors…', 'quantizeColors', 'Quantize Colors'),
        effectRow('posterize'),
        effectRow('threshold'),
        effectRow('solarize'),
      ],
    },
    {
      label: 'Texture & Pixels',
      children: [
        effectRow('film-grain'),
        effectRow('noise-rgb'),
        effectRow('noise-hsv'),
        effectRow('spread'),
        sep,
        effectRow('pixelize'),
        bakedRow('Pixel Art…', 'pixelArtImage', 'Pixel Art'),
        bakedRow('Pixel Sort…', 'pixelSortImage', 'Pixel Sort'),
        effectRow('dither'),
        effectRow('scanlines'),
        effectRow('glitch'),
        sep,
        effectRow('emboss'),
        effectRow('edge-detect'),
        effectRow('clouds'),
        bakedRow('Canny Edges…', 'cannyEdges', 'Canny Edges'),
        bakedRow('Normal Map…', 'generateNormalMap', 'Normal Map'),
      ],
    },
    {
      label: 'Distort',
      children: [
        effectRow('twirl'),
        effectRow('ripple'),
        effectRow('waves'),
        effectRow('pinch'),
        effectRow('kaleidoscope'),
        effectRow('polar-coords'),
        sep,
        effectRow('lens-distortion'),
        effectRow('chromatic-aberration'),
      ],
    },
  ];

  return { chooseByEyeMenuItem, filterWishGroups, imageLookPaletteOnly };
}
