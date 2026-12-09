import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import type { ToolOptionsState } from '@/model/EditorValueTypes';
import type { VectorContent } from '@/model/VectorContent';
import { createTextContent } from '@/model/Layer';
import { layerTypeLabel } from '@/lib/layer/layerMeta';
import { SPOT_HEAL_AUTOMATIC_MAX_RADIUS } from '@/tools/paint/spotHeal';
import { HEAL_AUTOMATIC_MAX_DIAMETER, HEAL_MAX_DIAMETER } from '@/lib/shell/healReadout';
import { TEXT_FONT_OPTIONS } from '@/lib/text/textOptions';
import {
  BRUSH_SIZE_MAX,
  BRUSH_SIZE_MIN,
  bucketConnectivityToggleItems,
  bucketEdgeToggleItems,
  bucketSampleSourceToggleItems,
  bucketScopeToggleItems,
  bucketToolGuideText,
  cloneAlignmentToggleItems,
  cloneSampleSourceToggleItems,
  compactToolNumberMeta,
  cloneToolGuideText,
  directSelectToolGuideText,
  healToolGuideText,
  geometryControlMeta,
  geometryToolGuideIsSizeOnly,
  geometryToolGuideText,
  geometryToolGuideTooltip,
  gradientBlendSpaceToggleItems,
  gradientDitherToggleItems,
  gradientReverseToggleItems,
  lassoModeToggleItems,
  marqueeShapeToggleItems,
  marqueeStyleToggleItems,
  paintToolFixedBehavior,
  paintToolGuideText,
  paintToolStatusLabel,
  paintToolStatusText,
  pickerIntentMeta,
  pickerLayerSampleWarningMeta,
  pickerSampleSizeToggleItems,
  pickerSourceToggleItems,
  pickerToolGuideText,
  pickerTargetToggleItems,
  selectionModeToggleItems,
  selectionToolGuideText,
  statusBarFieldClass,
  statusBarFieldIds,
  statusBarFieldMeta,
  textAlignToggleItems,
  textStyleToggleMeta,
  textToolGuideText,
  toolSliderMeta,
  wandConnectivityToggleItems,
  wandEdgeToggleItems,
  wandSampleSourceToggleItems,
  wandScopeToggleItems,
  shapeKindToggleItems,
  shapeKindUsesSides,
  shapeToolGuideText,
  penToolGuideText,
  vectorFillToggleItems,
  vectorStrokeToggleItems,
  vectorStyleGuideText,
  vectorToolGuideText,
  wandToolGuideText,
} from './toolStatus';
import { pickerLastPickMeta } from './pickerLastPickMeta';

const paintOptions: Pick<
  ToolOptionsState,
  'brushFlow' | 'brushHardness' | 'brushOpacity' | 'brushSize' | 'brushSpacing' | 'cloneAligned' | 'cloneSampleMerged' | 'paintBlendMode'
> = {
  brushFlow: 35,
  brushHardness: 80,
  brushOpacity: 100,
  brushSize: 48,
  brushSpacing: 10,
  cloneAligned: false,
  cloneSampleMerged: false,
  paintBlendMode: 'normal',
};

describe('compactToolNumberMeta', () => {
  it('uses whole numeric labels and keeps contextual accessible names', () => {
    expect(compactToolNumberMeta('wand-threshold')).toEqual({
      ariaLabel: 'Magic wand threshold',
      defaultValue: 15,
      label: 'Threshold',
      tooltip: 'Magic wand threshold controls how similar pixels must be to the clicked color',
    });
    expect(compactToolNumberMeta('paint-spacing')).toEqual({
      ariaLabel: 'Brush spacing',
      defaultValue: 10,
      label: 'Spacing',
      tooltip: 'Brush spacing sets the distance between paint dabs as a percentage of brush size',
    });
  });

  it('distinguishes shared labels by tool context', () => {
    expect(compactToolNumberMeta('selection-feather')).toEqual({
      ariaLabel: 'Selection feather radius',
      defaultValue: 0,
      label: 'Feather',
      tooltip: 'Selection feather radius softens marquee and lasso edges in pixels',
    });
    expect(compactToolNumberMeta('wand-feather')).toEqual({
      ariaLabel: 'Magic wand feather radius',
      defaultValue: 0,
      label: 'Feather',
      tooltip: 'Magic wand feather radius softens the selected edge after matching pixels',
    });
  });

  it('names the fixed-size marquee dimension fields', () => {
    expect(compactToolNumberMeta('marquee-fixed-width')).toEqual({
      ariaLabel: 'Fixed size marquee width',
      defaultValue: 200,
      label: 'Width',
      tooltip: 'Exact width in pixels for the Fixed Size marquee placed on click',
    });
    expect(compactToolNumberMeta('marquee-fixed-height')).toEqual({
      ariaLabel: 'Fixed size marquee height',
      defaultValue: 200,
      label: 'Height',
      tooltip: 'Exact height in pixels for the Fixed Size marquee placed on click',
    });
  });

  it('names text numeric fields by typography role', () => {
    expect(compactToolNumberMeta('text-font-size')).toEqual({
      ariaLabel: 'Text font size',
      defaultValue: 48,
      label: 'Size',
      tooltip: 'Text font size sets the inserted text size in pixels',
    });
    expect(compactToolNumberMeta('text-line-height')).toEqual({
      ariaLabel: 'Text line height',
      defaultValue: 1.25,
      label: 'Line height',
      tooltip: 'Text line height controls vertical spacing between text lines',
    });
    expect(compactToolNumberMeta('text-letter-spacing')).toEqual({
      ariaLabel: 'Text tracking',
      defaultValue: 0,
      label: 'Tracking',
      tooltip: 'Text tracking controls extra space between letters in pixels',
    });
  });

  it('resets each compact field to its store default', () => {
    expect(compactToolNumberMeta('bucket-threshold').defaultValue).toBe(15);
    expect(compactToolNumberMeta('paint-spacing').defaultValue).toBe(10);
    expect(compactToolNumberMeta('wand-threshold').defaultValue).toBe(15);
    expect(compactToolNumberMeta('wand-feather').defaultValue).toBe(0);
    expect(compactToolNumberMeta('selection-feather').defaultValue).toBe(0);
    expect(compactToolNumberMeta('text-font-size').defaultValue).toBe(48);
    expect(compactToolNumberMeta('text-line-height').defaultValue).toBe(1.25);
    expect(compactToolNumberMeta('text-letter-spacing').defaultValue).toBe(0);
  });
});

describe('toolSliderMeta', () => {
  it('uses whole paint slider labels and keeps contextual accessible names', () => {
    expect(toolSliderMeta('brush-size')).toEqual({
      ariaLabel: 'Brush size',
      defaultValue: 48,
      label: 'Size',
      tooltip: 'Brush size controls the paint diameter in pixels',
    });
    expect(toolSliderMeta('brush-hardness')).toEqual({
      ariaLabel: 'Brush hardness',
      defaultValue: 80,
      label: 'Hardness',
      tooltip: 'Brush hardness controls edge softness; 100% is a crisp edge',
    });
  });

  it('distinguishes brush opacity from shared fill opacity', () => {
    expect(toolSliderMeta('brush-opacity')).toEqual({
      ariaLabel: 'Brush opacity',
      defaultValue: 100,
      label: 'Opacity',
      tooltip: 'Brush opacity controls the maximum transparency of each stroke',
    });
    expect(toolSliderMeta('fill-opacity')).toEqual({
      ariaLabel: 'Fill opacity',
      defaultValue: 100,
      label: 'Opacity',
      tooltip: 'Fill opacity controls transparency for bucket fills and gradients',
    });
  });

  it('explains brush flow as paint buildup rather than opacity', () => {
    expect(toolSliderMeta('brush-flow')).toEqual({
      ariaLabel: 'Brush flow',
      defaultValue: 35,
      label: 'Flow',
      tooltip: 'Brush flow controls how quickly paint builds up while dragging',
    });
  });

  // One range, two callers: `keymap.ts`'s `[`/`]` clamp and ToolOptionsBar's
  // Size slider. They used to be written out separately and disagreed by 256 px.
  it('publishes one brush-size range for the keys and the slider to share', () => {
    expect(BRUSH_SIZE_MIN).toBe(1);
    expect(BRUSH_SIZE_MAX).toBe(1000);
    expect(BRUSH_SIZE_MAX).toBeGreaterThan(toolSliderMeta('brush-size').defaultValue);
  });

  it('resets each paint/fill slider to its store default', () => {
    expect(toolSliderMeta('brush-size').defaultValue).toBe(48);
    expect(toolSliderMeta('brush-hardness').defaultValue).toBe(80);
    expect(toolSliderMeta('brush-opacity').defaultValue).toBe(100);
    expect(toolSliderMeta('brush-flow').defaultValue).toBe(35);
    expect(toolSliderMeta('fill-opacity').defaultValue).toBe(100);
  });
});

describe('picker toggle metadata', () => {
  it('keeps foreground/background labels compact while explaining Alt behavior', () => {
    expect(pickerTargetToggleItems()).toEqual([
      {
        ariaLabel: 'Sample into foreground swatch',
        label: 'FG',
        tooltip: 'Click samples into the foreground swatch; Alt samples the background swatch',
        value: 'foreground',
      },
      {
        ariaLabel: 'Sample into background swatch',
        label: 'BG',
        tooltip: 'Click samples into the background swatch; Alt samples the foreground swatch',
        value: 'background',
      },
    ]);
  });

  it('distinguishes merged composite sampling from active-layer sampling', () => {
    expect(pickerSourceToggleItems()).toEqual([
      {
        ariaLabel: 'Sample merged composite color',
        label: 'Merged',
        tooltip: 'Sample the visible merged composite at the pointer',
        value: 'merged',
      },
      {
        ariaLabel: 'Sample active layer color',
        label: 'Layer',
        tooltip: 'Sample only the active raster layer at the pointer',
        value: 'layer',
      },
    ]);
  });

  it('describes point and averaged sample footprints', () => {
    expect(pickerSampleSizeToggleItems()).toEqual([
      {
        ariaLabel: 'Point color sample',
        label: 'Point',
        tooltip: 'Sample one pixel under the pointer',
        value: '1',
      },
      {
        ariaLabel: '3 by 3 average color sample',
        label: '3×3',
        tooltip: 'Average a 3 by 3 pixel area around the pointer',
        value: '3',
      },
      {
        ariaLabel: '5 by 5 average color sample',
        label: '5×5',
        tooltip: 'Average a 5 by 5 pixel area around the pointer',
        value: '5',
      },
    ]);
  });
});

describe('selection toggle metadata', () => {
  it('names selection combine modes in whole words', () => {
    expect(selectionModeToggleItems()).toEqual([
      {
        ariaLabel: 'Replace the current selection',
        label: 'New',
        tooltip: 'Start a new selection and replace the current selection mask',
        value: 'replace',
      },
      {
        ariaLabel: 'Add to the current selection',
        label: 'Add',
        tooltip: 'Add the new shape to the current selection mask',
        value: 'add',
      },
      {
        ariaLabel: 'Subtract from the current selection',
        label: 'Subtract',
        tooltip: 'Remove the new shape from the current selection mask',
        value: 'subtract',
      },
      {
        ariaLabel: 'Intersect with the current selection',
        label: 'Intersect',
        tooltip: 'Keep only the overlap between the new shape and current selection mask',
        value: 'intersect',
      },
    ]);
  });

  it('describes marquee shape segments', () => {
    expect(marqueeShapeToggleItems()).toEqual([
      {
        ariaLabel: 'Rectangle marquee shape',
        label: 'Rectangle',
        tooltip: 'Draw rectangular selections',
        value: 'rectangle',
      },
      {
        ariaLabel: 'Ellipse marquee shape',
        label: 'Ellipse',
        tooltip: 'Draw elliptical selections',
        value: 'ellipse',
      },
    ]);
  });

  it('describes normal and fixed-size marquee styles', () => {
    expect(marqueeStyleToggleItems()).toEqual([
      {
        ariaLabel: 'Normal marquee style',
        label: 'Normal',
        tooltip: 'Drag to draw the selection; the aspect ratio preset constrains the drag',
        value: 'normal',
      },
      {
        ariaLabel: 'Fixed size marquee style',
        label: 'Fixed',
        tooltip: 'Click to place a selection of the exact width and height set below',
        value: 'fixed-size',
      },
    ]);
  });

  it('describes freehand, polygon, and Circle Region lasso modes', () => {
    expect(lassoModeToggleItems()).toEqual([
      {
        ariaLabel: 'Freehand lasso mode',
        label: 'Free',
        tooltip: 'Drag to draw a freehand selection outline',
        value: 'freehand',
      },
      {
        ariaLabel: 'Polygon lasso mode',
        label: 'Polygonal',
        tooltip: 'Click points to build a straight-edge polygon selection',
        value: 'polygon',
      },
      {
        ariaLabel: 'Circle Region lasso mode',
        label: 'Circle',
        tooltip: 'Draw a ring around the area to match it locally; the ring is reviewed before it becomes a selection',
        value: 'ring-assist',
      },
    ]);
  });

  it('names the ring mode in the status line without claiming it selects', () => {
    // CR6c / north-star § 11.39. The status line is read at a glance while the
    // Lasso is active, and the one thing it must not imply is that a released
    // ring has already changed the selection: it stages a candidate, and only
    // `Use Selected Region` accepts one.
    const line = selectionToolGuideText('lasso', {
      featherRadius: 0,
      lassoMode: 'ring-assist',
      magneticContrast: 50,
      magneticSampleMerged: true,
      marqueeAspectRatio: 'free',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'rectangle',
      marqueeStyle: 'normal',
      selectionMode: 'replace',
    });
    expect(line).toContain('Circle Region lasso');
    for (const claim of ['selected', 'applied', 'Selected', 'Applied'])
      expect(line, `the status line may not claim the ring ${claim} anything`).not.toContain(claim);
  });
});

describe('wand toggle metadata', () => {
  it('explains contiguous versus all matching selection scope', () => {
    expect(wandScopeToggleItems()).toEqual([
      {
        ariaLabel: 'Select only contiguous matching pixels',
        label: 'Contiguous',
        tooltip: 'Limit the wand to matching pixels connected to the click point',
        value: 'on',
      },
      {
        ariaLabel: 'Select all matching pixels',
        label: 'All',
        tooltip: 'Select every matching pixel in the sampled source, even if separated',
        value: 'off',
      },
    ]);
  });

  it('describes contiguous connectivity choices', () => {
    expect(wandConnectivityToggleItems()).toEqual([
      {
        ariaLabel: 'Use 4-way connected neighbors',
        label: '4-way',
        tooltip: 'Match only pixels connected horizontally or vertically',
        value: 'orthogonal',
      },
      {
        ariaLabel: 'Use 8-way diagonal connectivity',
        label: '8-way',
        tooltip: 'Also treat diagonally touching pixels as connected',
        value: 'diagonal',
      },
    ]);
  });

  it('distinguishes merged-composite and active-layer sampling', () => {
    expect(wandSampleSourceToggleItems()).toEqual([
      {
        ariaLabel: 'Sample the merged visible image',
        label: 'Merged',
        tooltip: 'Compare against the visible merged composite when finding matching pixels',
        value: 'on',
      },
      {
        ariaLabel: 'Sample only the active layer',
        label: 'Layer',
        tooltip: 'Compare against pixels from the active layer only',
        value: 'off',
      },
    ]);
  });

  it('explains smooth and hard wand edge modes', () => {
    expect(wandEdgeToggleItems()).toEqual([
      {
        ariaLabel: 'Smooth magic wand selection edge',
        label: 'Smooth',
        tooltip: 'Antialias the wand edge for smoother selection boundaries',
        value: 'on',
      },
      {
        ariaLabel: 'Use hard magic wand selection edge',
        label: 'Hard',
        tooltip: 'Keep the wand edge hard without antialias smoothing',
        value: 'off',
      },
    ]);
  });
});

describe('bucket toggle metadata', () => {
  it('explains contiguous versus all-similar fill scope', () => {
    expect(bucketScopeToggleItems()).toEqual([
      {
        ariaLabel: 'Fill only contiguous matching pixels',
        label: 'Contiguous',
        tooltip: 'Limit the fill to matching pixels connected to the click point',
        value: 'on',
      },
      {
        ariaLabel: 'Fill all similar pixels',
        label: 'Similar',
        tooltip: 'Fill every matching pixel in the sampled source, even if separated',
        value: 'off',
      },
    ]);
  });

  it('describes contiguous fill connectivity choices', () => {
    expect(bucketConnectivityToggleItems()).toEqual([
      {
        ariaLabel: 'Use 4-way connected fill neighbors',
        label: '4-way',
        tooltip: 'Fill only pixels connected horizontally or vertically',
        value: 'orthogonal',
      },
      {
        ariaLabel: 'Use 8-way diagonal fill connectivity',
        label: '8-way',
        tooltip: 'Also fill diagonally touching matching pixels',
        value: 'diagonal',
      },
    ]);
  });

  it('distinguishes merged-composite and active-layer fill sampling', () => {
    expect(bucketSampleSourceToggleItems()).toEqual([
      {
        ariaLabel: 'Sample the merged visible image for fill',
        label: 'Merged',
        tooltip: 'Compare against the visible merged composite when finding pixels to fill',
        value: 'on',
      },
      {
        ariaLabel: 'Sample only the active layer for fill',
        label: 'Layer',
        tooltip: 'Compare against pixels from the active layer only when filling',
        value: 'off',
      },
    ]);
  });

  it('explains smooth and hard bucket fill edge modes', () => {
    expect(bucketEdgeToggleItems()).toEqual([
      {
        ariaLabel: 'Smooth bucket fill edge',
        label: 'Smooth',
        tooltip: 'Antialias the fill edge for smoother boundaries',
        value: 'on',
      },
      {
        ariaLabel: 'Use hard bucket fill edge',
        label: 'Hard',
        tooltip: 'Keep the fill edge hard without antialias smoothing',
        value: 'off',
      },
    ]);
  });
});

describe('gradient toggle metadata', () => {
  it('explains perceptual and linear-light blend spaces', () => {
    expect(gradientBlendSpaceToggleItems()).toEqual([
      {
        ariaLabel: 'Blend gradient colors in sRGB space',
        label: 'sRGB',
        tooltip: 'Interpolate gradient colors in perceptual sRGB space',
        value: 'perceptual',
      },
      {
        ariaLabel: 'Blend gradient colors in linear light',
        label: 'Linear',
        tooltip: 'Interpolate gradient colors in linear-light RGB for smoother light ramps',
        value: 'linear',
      },
    ]);
  });

  it('describes normal and reversed gradient direction', () => {
    expect(gradientReverseToggleItems()).toEqual([
      {
        ariaLabel: 'Use normal gradient direction',
        label: 'Normal',
        tooltip: 'Use the gradient direction as dragged from start to end',
        value: 'off',
      },
      {
        ariaLabel: 'Reverse gradient direction',
        label: 'Reverse',
        tooltip: 'Swap the gradient start and end colors for the next drag',
        value: 'on',
      },
    ]);
  });

  it('explains dithered and clean gradient ramps', () => {
    expect(gradientDitherToggleItems()).toEqual([
      {
        ariaLabel: 'Dither gradient ramp',
        label: 'Dither',
        tooltip: 'Add subtle noise to reduce visible banding in smooth gradients',
        value: 'on',
      },
      {
        ariaLabel: 'Use clean gradient ramp',
        label: 'Clean',
        tooltip: 'Disable dithering for an untextured gradient ramp',
        value: 'off',
      },
    ]);
  });
});

describe('clone toggle metadata', () => {
  it('explains fixed and aligned clone source behavior', () => {
    expect(cloneAlignmentToggleItems()).toEqual([
      {
        ariaLabel: 'Use fixed clone source',
        label: 'Fixed',
        tooltip: 'Each clone stroke starts from the original Alt-click source point',
        value: 'fixed',
      },
      {
        ariaLabel: 'Use aligned clone source',
        label: 'Aligned',
        tooltip: 'Keep the clone source offset aligned as you paint across strokes',
        value: 'aligned',
      },
    ]);
  });

  it('distinguishes active-layer and merged clone sampling', () => {
    expect(cloneSampleSourceToggleItems()).toEqual([
      {
        ariaLabel: 'Clone from the active layer',
        label: 'Layer',
        tooltip: 'Sample clone pixels from the active raster layer only',
        value: 'layer',
      },
      {
        ariaLabel: 'Clone from the merged visible image',
        label: 'Merged',
        tooltip: 'Sample clone pixels from the visible merged composite',
        value: 'merged',
      },
    ]);
  });
});

describe('text option metadata', () => {
  it('describes text alignment segments', () => {
    expect(textAlignToggleItems()).toEqual([
      {
        ariaLabel: 'Align text left',
        label: 'Left',
        tooltip: 'Align text to the left edge of the text box',
        value: 'left',
      },
      {
        ariaLabel: 'Center text',
        label: 'Center',
        tooltip: 'Center text within the text box',
        value: 'center',
      },
      {
        ariaLabel: 'Align text right',
        label: 'Right',
        tooltip: 'Align text to the right edge of the text box',
        value: 'right',
      },
      {
        ariaLabel: 'Justify text',
        label: 'Justify',
        tooltip: 'Spread each line to both edges of the text box by widening its word spaces. Needs a fixed text box; the last line of a paragraph stays ragged.',
        value: 'justify',
      },
    ]);
  });

  it('explains the next underline and strikethrough toggle action from active state', () => {
    expect(textStyleToggleMeta('underline', false).ariaLabel).toBe('Turn underline on');
    expect(textStyleToggleMeta('underline', true).ariaLabel).toBe('Turn underline off');
    expect(textStyleToggleMeta('strikethrough', false).ariaLabel).toBe('Turn strikethrough on');
    expect(textStyleToggleMeta('strikethrough', true).ariaLabel).toBe('Turn strikethrough off');
  });

  it('explains the next bold toggle action from active state', () => {
    expect(textStyleToggleMeta('bold', false)).toEqual({
      ariaLabel: 'Turn bold text on',
      tooltip: 'Apply bold weight to new text',
    });
    expect(textStyleToggleMeta('bold', true)).toEqual({
      ariaLabel: 'Turn bold text off',
      tooltip: 'Bold is enabled; click to return text to regular weight',
    });
  });

  it('explains the next italic toggle action from active state', () => {
    expect(textStyleToggleMeta('italic', false)).toEqual({
      ariaLabel: 'Turn italic text on',
      tooltip: 'Apply italic style to new text',
    });
    expect(textStyleToggleMeta('italic', true)).toEqual({
      ariaLabel: 'Turn italic text off',
      tooltip: 'Italic is enabled; click to return text to upright style',
    });
  });
});

describe('paintToolStatusText', () => {
  it('formats brush settings with pixel size and percentages', () => {
    expect(paintToolStatusText('brush', paintOptions)).toBe('Size 48 px · Hard 80% · Opac 100% · Flow 35% · Spc 10%');
  });

  it('shows pencil as hard-edged regardless of the shared hardness option', () => {
    expect(paintToolStatusText('pencil', { ...paintOptions, brushHardness: 12 })).toBe('Size 48 px · Hard 100% · Opac 100% · Flow 35% · Spc 10%');
  });

  it('includes clone alignment and source mode', () => {
    expect(paintToolStatusText('clone', { ...paintOptions, cloneAligned: true, cloneSampleMerged: true })).toBe(
      'Size 48 px · Hard 80% · Opac 100% · Flow 35% · Spc 10% · Aligned · Merged',
    );
  });

  // Heal used to ride clone's branch and inherited four readouts it does not
  // have: Flow and Spacing (hidden in the Heal bar) and the alignment toggle
  // (never rendered there, never read by the bounded-spot path).
  it('gives heal its own chip without clone’s alignment, flow or spacing', () => {
    expect(paintToolStatusText('heal', { ...paintOptions, cloneAligned: true, cloneSampleMerged: true })).toBe(
      'Size 48 px · Hard 80% · Opac 100% · Merged',
    );
    expect(paintToolStatusText('heal', { ...paintOptions, cloneAligned: true })).toBe(
      'Size 48 px · Hard 80% · Opac 100% · Layer',
    );
    expect(paintToolStatusText('heal', paintOptions)).not.toBe(paintToolStatusText('clone', paintOptions));
  });

  it('states the diameter heal repairs, not the one the size slider is parked on', () => {
    expect(paintToolStatusText('heal', { ...paintOptions, brushSize: HEAL_MAX_DIAMETER })).toContain(
      'Size ' + HEAL_MAX_DIAMETER.toString() + ' px',
    );
    expect(paintToolStatusText('heal', { ...paintOptions, brushSize: 256 })).toContain(
      'Size ' + HEAL_MAX_DIAMETER.toString() + ' px',
    );
    expect(paintToolStatusText('brush', { ...paintOptions, brushSize: 256 })).toContain('Size 256 px');
  });

  it('summarizes tonal modes and keeps smudge controls honest', () => {
    expect(paintToolStatusText('dodgeBurn', { ...paintOptions, dodgeBurnMode: 'burn', dodgeBurnRange: 'shadows', dodgeBurnExposure: 60 })).toContain('Burn · Shadows · Exp 60%');
    expect(paintToolStatusText('sponge', { ...paintOptions, spongeMode: 'desaturate', spongeRate: 40 })).toContain('Desaturate · Rate 40%');
    expect(paintToolStatusText('blurSharpen', { ...paintOptions, blurSharpenMode: 'sharpen', blurSharpenRate: 70 })).toContain('Sharpen · Rate 70%');
    expect(paintToolStatusText('smudge', { ...paintOptions, smudgeRate: 80 })).toBe('Smudge · Rate 80% · Size 48 px · Hard 80% · Spc 10%');
  });

  it('names the tonal range in the words its own toggle renders', () => {
    // The chip and the pill both used to print the stored enum, so a Dodge user
    // read `highlights` beside a ToggleGroup that says `Highlights`.
    expect(paintToolStatusText('dodgeBurn', { ...paintOptions, dodgeBurnMode: 'dodge', dodgeBurnRange: 'highlights', dodgeBurnExposure: 50 })).toContain('Dodge · Highlights · Exp 50%');
    expect(paintToolGuideText('dodgeBurn', { ...paintOptions, dodgeBurnMode: 'dodge', dodgeBurnRange: 'highlights', dodgeBurnExposure: 50 })).toContain('Dodge · Highlights · Exp 50%');
    expect(paintToolStatusText('dodgeBurn', { ...paintOptions, dodgeBurnMode: 'dodge', dodgeBurnRange: 'highlights', dodgeBurnExposure: 50 })).not.toContain('highlights');
  });

  it('returns null for tools that do not use brush settings', () => {
    expect(paintToolStatusText('crop', paintOptions)).toBeNull();
  });
});

describe('paintToolStatusLabel', () => {
  it('uses the active paint tool name for shared paint settings', () => {
    expect(paintToolStatusLabel('brush')).toBe('Brush');
    expect(paintToolStatusLabel('pencil')).toBe('Pencil');
    expect(paintToolStatusLabel('eraser')).toBe('Eraser');
    expect(paintToolStatusLabel('clone')).toBe('Clone');
    expect(paintToolStatusLabel('dodgeBurn')).toBe('Dodge / Burn');
    expect(paintToolStatusLabel('smudge')).toBe('Smudge');
  });

  it('returns null for tools that do not use paint status settings', () => {
    expect(paintToolStatusLabel('crop')).toBeNull();
  });
});

describe('paintToolFixedBehavior', () => {
  it('explains why pencil hardness is fixed', () => {
    expect(paintToolFixedBehavior('pencil')).toEqual({
      label: 'Hard edge',
      tooltip: 'Pencil always paints with a hard edge; hardness is locked at 100%',
    });
  });

  it('explains why eraser does not expose a paint blend mode', () => {
    expect(paintToolFixedBehavior('eraser')).toEqual({
      label: 'Erases alpha',
      tooltip: 'Eraser removes layer alpha instead of applying a paint blend mode',
    });
  });

  it('does not add fixed-behavior copy to ordinary paint controls', () => {
    expect(paintToolFixedBehavior('brush')).toBeNull();
    expect(paintToolFixedBehavior('clone')).toBeNull();
  });

  it('explains the smudge pickup model', () => {
    expect(paintToolFixedBehavior('smudge')).toEqual({
      label: 'Iterative pickup',
      tooltip: 'Smudge uses a persistent pickup buffer; opacity and paint flow do not apply',
    });
  });
});

describe('cloneToolGuideText', () => {
  it('summarizes the default fixed clone recipe', () => {
    expect(cloneToolGuideText(paintOptions)).toBe(
      'Alt-click or Set source · Fixed source · Layer sample · 48 px · Hard 80% · Opac 100% · Flow 35% · Spc 10%',
    );
  });

  it('summarizes aligned clone sampling from the merged composite', () => {
    expect(cloneToolGuideText({
      ...paintOptions,
      brushFlow: 72,
      brushHardness: 35,
      brushOpacity: 64,
      brushSize: 18,
      brushSpacing: 24,
      cloneAligned: true,
      cloneSampleMerged: true,
    })).toBe('Alt-click or Set source · Aligned source · Merged sample · 18 px · Hard 35% · Opac 64% · Flow 72% · Spc 24%');
  });
});

describe('healToolGuideText', () => {
  // The pill was a copy of clone's. Aligned/Fixed is a toggle the Heal bar never
  // renders and the heal path never reads; Flow and Spc are two controls the
  // Heal bar deliberately hides. All three described a stroke heal has no code
  // for — its begin handler applies one bounded spot and returns 'handled'.
  it('states nothing heal does not read', () => {
    for (const options of [paintOptions, { ...paintOptions, cloneAligned: true, cloneSampleMerged: true }]) {
      const text = healToolGuideText(options);

      expect(text).not.toContain('Aligned');
      expect(text).not.toContain('Fixed');
      expect(text).not.toContain('Flow');
      expect(text).not.toContain('Spc');
    }
  });

  it('says whether this brush size finds its own source', () => {
    expect(healToolGuideText({ ...paintOptions, brushSize: HEAL_AUTOMATIC_MAX_DIAMETER })).toContain('Finds its own source');
    expect(healToolGuideText({ ...paintOptions, brushSize: HEAL_AUTOMATIC_MAX_DIAMETER + 1 })).toContain('Alt-click or Set source');
  });

  // The threshold and the cap belong to the heal tool, not to this string: the
  // assertions read the shared constants so a change in `spotHeal.ts` reaches
  // the pill through `healReadout.test.ts` rather than silently disagreeing.
  it('derives its threshold and its diameter from heal’s own limits', () => {
    expect(HEAL_AUTOMATIC_MAX_DIAMETER).toBe(SPOT_HEAL_AUTOMATIC_MAX_RADIUS * 2);
    expect(healToolGuideText({ ...paintOptions, brushSize: 12 })).toBe(
      'Finds its own source · Layer sample · Blends texture · 12 px · Hard 80% · Opac 100%',
    );
    expect(healToolGuideText({ ...paintOptions, brushSize: 256, cloneSampleMerged: true })).toBe(
      'Alt-click or Set source · Merged sample · Blends texture · ' + HEAL_MAX_DIAMETER.toString() + ' px · Hard 80% · Opac 100%',
    );
  });
});

describe('paintToolGuideText', () => {
  it('summarizes brush paint mode and brush dynamics', () => {
    expect(paintToolGuideText('brush', { ...paintOptions, paintBlendMode: 'multiply' })).toBe(
      'Brush pixels · Multiply mode · 48 px · Hard 80% · Opac 100% · Flow 35% · Spc 10%',
    );
  });

  it('shows pencil as a hard-edge paint tool with its active blend mode', () => {
    expect(paintToolGuideText('pencil', { ...paintOptions, brushHardness: 12, paintBlendMode: 'screen' })).toBe(
      'Pencil pixels · Screen mode · 48 px · Hard edge · Opac 100% · Flow 35% · Spc 10%',
    );
  });

  it('shows eraser behavior without implying a blend mode applies', () => {
    expect(paintToolGuideText('eraser', paintOptions)).toBe(
      'Erase alpha · 48 px · Hard 80% · Opac 100% · Flow 35% · Spc 10%',
    );
  });

  it('leaves clone and non-paint guide copy to their dedicated helpers', () => {
    expect(paintToolGuideText('clone', paintOptions)).toBeNull();
    expect(paintToolGuideText('crop', paintOptions)).toBeNull();
  });

  it('summarizes each tonal and effect brush recipe', () => {
    expect(paintToolGuideText('dodgeBurn', { ...paintOptions, dodgeBurnMode: 'dodge', dodgeBurnRange: 'midtones', dodgeBurnExposure: 50 })).toContain('Dodge · Midtones · Exp 50%');
    expect(paintToolGuideText('sponge', { ...paintOptions, spongeMode: 'saturate', spongeRate: 50 })).toContain('Saturate · Rate 50%');
    expect(paintToolGuideText('blurSharpen', { ...paintOptions, blurSharpenMode: 'blur', blurSharpenRate: 50 })).toContain('Blur · Rate 50%');
    expect(paintToolGuideText('smudge', { ...paintOptions, smudgeRate: 50 })).toContain('Smudge · Rate 50%');
  });
});

describe('pickerToolGuideText', () => {
  it('shows that normal clicks sample the foreground swatch and Alt samples background by default', () => {
    expect(pickerToolGuideText({
      pickerSampleMerged: true,
      pickerSampleSize: 1,
      pickerTarget: 'foreground',
    })).toBe('Click samples Foreground swatch · Alt samples Background swatch · Merged composite · Point sample');
  });

  it('flips the Alt target when background is the primary picker target', () => {
    expect(pickerToolGuideText({
      pickerSampleMerged: false,
      pickerSampleSize: 5,
      pickerTarget: 'background',
    })).toBe('Click samples Background swatch · Alt samples Foreground swatch · Active layer · 5×5 average');
  });
});

describe('pickerIntentMeta', () => {
  it('shows click and Alt-click swatch targets with current colors', () => {
    expect(pickerIntentMeta({
      pickerSampleMerged: true,
      pickerSampleSize: 1,
      pickerTarget: 'foreground',
    }, '#f2f2f4', '#17171a')).toEqual({
      alternate: {
        color: '#17171A',
        gesture: 'Alt-click',
        label: 'BG',
        target: 'background',
      },
      ariaLabel: 'Color picker intent: Click samples into Foreground swatch #F2F2F4; Alt-click samples into Background swatch #17171A; using merged composite and point sample.',
      primary: {
        color: '#F2F2F4',
        gesture: 'Click',
        label: 'FG',
        target: 'foreground',
      },
      tooltip: 'Click updates Foreground swatch (#F2F2F4); Alt-click updates Background swatch (#17171A) using merged composite and point sample.',
    });
  });

  it('flips the visible intent when background is the primary target', () => {
    expect(pickerIntentMeta({
      pickerSampleMerged: false,
      pickerSampleSize: 5,
      pickerTarget: 'background',
    }, '#abcdef', '#123456')).toEqual({
      alternate: {
        color: '#ABCDEF',
        gesture: 'Alt-click',
        label: 'FG',
        target: 'foreground',
      },
      ariaLabel: 'Color picker intent: Click samples into Background swatch #123456; Alt-click samples into Foreground swatch #ABCDEF; using active layer and 5×5 average.',
      primary: {
        color: '#123456',
        gesture: 'Click',
        label: 'BG',
        target: 'background',
      },
      tooltip: 'Click updates Background swatch (#123456); Alt-click updates Foreground swatch (#ABCDEF) using active layer and 5×5 average.',
    });
  });
});

describe('pickerLastPickMeta', () => {
  it('keeps the eager Menu Bar seam out of the broader tool-status catalog', () => {
    const toolStatusSource = readFileSync(
      fileURLToPath(new URL('./toolStatus.ts', import.meta.url)),
      'utf8',
    );
    const menuBarSource = readFileSync(
      fileURLToPath(new URL('../../ui/layout/MenuBar.tsx', import.meta.url)),
      'utf8',
    );
    expect(toolStatusSource).not.toContain('pickerLastPickMeta');
    expect(menuBarSource).toContain("from '@/lib/shell/pickerLastPickMeta'");
  });

  it('stays hidden until a color has been sampled', () => {
    expect(pickerLastPickMeta(null)).toBeNull();
  });

  it('summarizes the last sampled color, target, source, footprint, and position', () => {
    expect(pickerLastPickMeta({
      hex: '#aabbcc',
      sampleSize: 5,
      source: 'layer',
      target: 'background',
      x: 42,
      y: 17,
    })).toEqual({
      ariaLabel: 'Last color picker sample: #AABBCC into Background swatch from active layer using 5×5 average at x 42, y 17',
      color: '#AABBCC',
      copyAriaLabel: 'Copy last picked color #AABBCC to clipboard',
      copyTooltip: 'Copy #AABBCC to clipboard',
      detail: 'BG · Layer · 5×5 · x 42, y 17',
      label: 'Last #AABBCC',
      oppositeAriaLabel: 'Send last picked color #AABBCC to the foreground swatch',
      oppositeTarget: 'foreground',
      oppositeTooltip: 'Send #AABBCC to the foreground swatch',
      saveAriaLabel: 'Save last picked color #AABBCC to the saved palette',
      saveTooltip: 'Save #AABBCC to the saved palette',
      tooltip: 'Last pick: #AABBCC - BG · Layer · 5×5 · x 42, y 17',
    });
  });

  it('points the quick-transfer action at the opposite swatch', () => {
    expect(pickerLastPickMeta({
      hex: '#123abc',
      sampleSize: 1,
      source: 'merged',
      target: 'foreground',
      x: 8,
      y: 9,
    })?.oppositeAriaLabel).toBe('Send last picked color #123ABC to the background swatch');
  });
});

describe('pickerLayerSampleWarningMeta', () => {
  it('stays hidden while sampling the merged composite', () => {
    expect(pickerLayerSampleWarningMeta({
      pickerSampleMerged: true,
      pickerSampleSize: 1,
      pickerTarget: 'foreground',
    }, 'missing')).toBeNull();
  });

  it('stays hidden when layer sampling has an active raster layer', () => {
    expect(pickerLayerSampleWarningMeta({
      pickerSampleMerged: false,
      pickerSampleSize: 3,
      pickerTarget: 'foreground',
    }, 'available')).toBeNull();
  });

  it('explains unavailable layer sampling without an active raster layer', () => {
    expect(pickerLayerSampleWarningMeta({
      pickerSampleMerged: false,
      pickerSampleSize: 5,
      pickerTarget: 'background',
    }, 'missing')).toEqual({
      actionAriaLabel: 'Switch Color Picker source to Merged composite',
      actionLabel: 'Use Merged',
      actionTooltip: 'Switch the Color Picker source to the visible merged composite.',
      ariaLabel: 'Color picker layer sampling is unavailable because no active raster layer is selected',
      label: 'Layer sample unavailable',
      tooltip: 'Select an active raster layer, or switch the Color Picker source back to Merged',
    });
  });

  it('explains locked active raster layers separately', () => {
    expect(pickerLayerSampleWarningMeta({
      pickerSampleMerged: false,
      pickerSampleSize: 1,
      pickerTarget: 'foreground',
    }, 'locked')).toEqual({
      actionAriaLabel: 'Switch Color Picker source to Merged composite',
      actionLabel: 'Use Merged',
      actionTooltip: 'Switch the Color Picker source to the visible merged composite.',
      ariaLabel: 'Color picker layer sampling is unavailable because the active raster layer is locked',
      label: 'Layer sample locked',
      tooltip: 'Unlock the active raster layer, choose another raster layer, or switch the Color Picker source back to Merged',
    });
  });
});

describe('selectionToolGuideText', () => {
  it('summarizes marquee shape, aspect ratio, combine mode, and feathering', () => {
    expect(selectionToolGuideText('marquee', {
      featherRadius: 12,
      lassoMode: 'freehand',
      magneticContrast: 50,
      magneticSampleMerged: true,
      marqueeAspectRatio: '16:9',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'ellipse',
      marqueeStyle: 'normal',
      selectionMode: 'add',
    })).toBe('Add · Ellipse marquee · 16:9 · Feather 12 px');
  });

  it('summarizes the fixed-size marquee dimensions in place of the aspect ratio', () => {
    expect(selectionToolGuideText('marquee', {
      featherRadius: 0,
      lassoMode: 'freehand',
      magneticContrast: 50,
      magneticSampleMerged: true,
      marqueeAspectRatio: '16:9',
      marqueeFixedHeight: 320,
      marqueeFixedWidth: 480,
      marqueeShape: 'rectangle',
      marqueeStyle: 'fixed-size',
      selectionMode: 'replace',
    })).toBe('New · Rectangle marquee · Fixed 480×320 px · Hard edge');
  });

  it('summarizes lasso mode, combine mode, and hard-edge selection', () => {
    expect(selectionToolGuideText('lasso', {
      featherRadius: 0,
      lassoMode: 'polygon',
      magneticContrast: 50,
      magneticSampleMerged: true,
      marqueeAspectRatio: 'free',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'rectangle',
      marqueeStyle: 'normal',
      selectionMode: 'subtract',
    })).toBe('Subtract · Polygon lasso · Hard edge');
  });

  it('summarizes magnetic lasso edge contrast, edge source, and feathering', () => {
    expect(selectionToolGuideText('magneticLasso', {
      featherRadius: 3,
      lassoMode: 'freehand',
      magneticContrast: 65,
      magneticSampleMerged: true,
      marqueeAspectRatio: 'free',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'rectangle',
      marqueeStyle: 'normal',
      selectionMode: 'add',
    })).toBe('Add · Edge contrast 65 · Merged · Feather 3 px');
  });

  it('names the active layer as the magnetic lasso edge source when sample-merged is off', () => {
    expect(selectionToolGuideText('magneticLasso', {
      featherRadius: 0,
      lassoMode: 'freehand',
      magneticContrast: 50,
      magneticSampleMerged: false,
      marqueeAspectRatio: 'free',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'rectangle',
      marqueeStyle: 'normal',
      selectionMode: 'replace',
    })).toBe('New · Edge contrast 50 · Layer · Hard edge');
  });

  it('returns null for selection tools with dedicated guidance', () => {
    expect(selectionToolGuideText('wand', {
      featherRadius: 0,
      lassoMode: 'freehand',
      magneticContrast: 50,
      magneticSampleMerged: true,
      marqueeAspectRatio: 'free',
      marqueeFixedHeight: 200,
      marqueeFixedWidth: 200,
      marqueeShape: 'rectangle',
      marqueeStyle: 'normal',
      selectionMode: 'replace',
    })).toBeNull();
  });
});

describe('wandToolGuideText', () => {
  it('summarizes the default contiguous wand behavior', () => {
    expect(wandToolGuideText({
      selectionMode: 'replace',
      wandAntialias: true,
      wandContiguous: true,
      wandCriterion: 'composite',
      wandDiagonal: false,
      wandFeather: 0,
      wandSampleMerged: false,
      wandThreshold: 15,
    })).toBe('New · Composite <= 15 · Contiguous 4-way · Layer · Smooth');
  });

  it('summarizes all-similar wand selection with feathering', () => {
    expect(wandToolGuideText({
      selectionMode: 'intersect',
      wandAntialias: false,
      wandContiguous: false,
      wandCriterion: 'hue',
      wandDiagonal: true,
      wandFeather: 6,
      wandSampleMerged: true,
      wandThreshold: 28,
    })).toBe('Intersect · Hue <= 28 · All similar · Merged · Hard · Feather 6 px');
  });
});

describe('bucketToolGuideText', () => {
  it('summarizes contiguous bucket fill behavior', () => {
    expect(bucketToolGuideText({
      bucketAntialias: false,
      bucketContiguous: true,
      bucketCriterion: 'alpha',
      bucketDiagonal: true,
      bucketSampleMerged: true,
      bucketThreshold: 42,
    })).toBe('Fill Contiguous 8-way · Alpha <= 42 · Merged · Hard');
  });

  it('summarizes all-similar bucket fill behavior', () => {
    expect(bucketToolGuideText({
      bucketAntialias: true,
      bucketContiguous: false,
      bucketCriterion: 'value',
      bucketDiagonal: false,
      bucketSampleMerged: false,
      bucketThreshold: 9,
    })).toBe('Fill All similar · Value <= 9 · Layer · Smooth');
  });
});

describe('textToolGuideText', () => {
  it('summarizes regular text typography settings', () => {
    expect(textToolGuideText({
      textAlign: 'left',
      textBold: false,
      textFontFamily: 'Inter',
      textFontSize: 28,
      textItalic: false,
      textLetterSpacing: 0,
      textLineHeight: 1.2,
    })).toBe('Inter · 28 px · Regular · Left · Line 1.2 · Track 0');
  });

  it('summarizes styled text typography settings with rounded line height', () => {
    expect(textToolGuideText({
      textAlign: 'center',
      textBold: true,
      textFontFamily: 'Source Serif 4',
      textFontSize: 47.6,
      textItalic: true,
      textLetterSpacing: 1.25,
      textLineHeight: 1.255,
    })).toBe('Source Serif 4 · 48 px · Bold Italic · Center · Line 1.25 · Track 1.25');
  });

  it('reads a shipped font stack in product language, not CSS', () => {
    expect(textToolGuideText({
      textAlign: 'left',
      textBold: false,
      textFontFamily: TEXT_FONT_OPTIONS[0]?.value ?? '',
      textFontSize: 28,
      textItalic: false,
      textLetterSpacing: 0,
      textLineHeight: 1.2,
    })).toBe('Sans (Inter) · 28 px · Regular · Left · Line 1.2 · Track 0');
  });

  it('falls back to the first family of an unknown stack', () => {
    expect(textToolGuideText({
      textAlign: 'left',
      textBold: false,
      textFontFamily: 'Helvetica Neue, Arial, sans-serif',
      textFontSize: 28,
      textItalic: false,
      textLetterSpacing: 0,
      textLineHeight: 1.2,
    })).toBe('Helvetica Neue · 28 px · Regular · Left · Line 1.2 · Track 0');
  });
});

describe('geometryToolGuideText', () => {
  // UX11 B3: the tool chip names the tool and the X / Y (and Angle) fields show
  // the position, so for a layer the fields can edit, the visible readout is the
  // one fact nothing else in the bar states -- the layer's size. The tooltip
  // keeps the whole sentence.
  it('shows only the size when the fields can edit the layer, and keeps the sentence in the tooltip', () => {
    const layer = {
      locked: false,
      name: 'Editable headline text for the hero band',
      offset: { x: 12, y: -4 },
      rotation: 0,
      size: { h: 480, w: 640 },
      type: 'raster',
    } as const;

    expect(geometryToolGuideText('move', layer)).toBe('640 × 480 px');
    expect(geometryToolGuideText('transform', { ...layer, rotation: Math.PI / 6 })).toBe('640 × 480 px');
    expect(geometryToolGuideIsSizeOnly(layer)).toBe(true);
    expect(geometryToolGuideTooltip('move', layer)).toBe(
      'Move · Raster layer · ' + layer.name + ' · x 12, y -4 · 640 × 480 px',
    );
    expect(geometryToolGuideTooltip('transform', { ...layer, name: 'Hero', rotation: Math.PI / 6 })).toBe(
      'Transform · Raster layer · Hero · x 12, y -4 · 640 × 480 px · Angle 30 deg',
    );
  });

  it('never repeats the tool name or the position the fields show', () => {
    const visible = geometryToolGuideText('move', {
      locked: false,
      name: 'Retouch',
      offset: { x: 12.4, y: -3.6 },
      rotation: Math.PI / 8,
      size: { h: 480, w: 640 },
      type: 'raster',
    });

    expect(visible).not.toContain('Move');
    expect(visible).not.toContain('x 12');
    expect(visible).not.toContain('Retouch');
  });

  it('explains disabled geometry targets, bounding a long locked name', () => {
    expect(geometryToolGuideText('move', null)).toBe('No active layer');
    expect(geometryToolGuideIsSizeOnly(null)).toBe(false);
    const locked = {
      locked: true,
      name: 'Locked plate',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      type: 'raster',
    } as const;
    expect(geometryToolGuideText('transform', locked)).toBe('Locked Raster layer · Locked plate');
    expect(geometryToolGuideIsSizeOnly(locked)).toBe(false);
    expect(geometryToolGuideTooltip('transform', locked)).toBe('Transform · Locked Raster layer · Locked plate');
    const longName = 'Editable headline text for the hero band';
    const longLocked = geometryToolGuideText('move', { ...locked, name: longName });
    expect(longLocked).not.toContain(longName);
    expect(longLocked).toContain('…');
    expect(geometryToolGuideTooltip('move', { ...locked, name: longName })).toContain(longName);
    const adjustment = {
      locked: false,
      name: 'Look',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      type: 'adjustment',
    } as const;
    expect(geometryToolGuideText('move', adjustment)).toBe('Adjustment layer · numeric controls unavailable');
    expect(geometryToolGuideIsSizeOnly(adjustment)).toBe(false);
  });

  it('returns null for tools without geometry controls', () => {
    expect(geometryToolGuideText('brush', null)).toBeNull();
    expect(geometryToolGuideTooltip('brush', null)).toBeNull();
  });

  // A Smart Object is `type: 'raster'` carrying the placed-source marker, so it
  // reaches every branch a plain raster does. The Layers panel one panel away
  // has said `Smart Object layer` since round 5; this readout said `raster`.
  // Both now read the one ladder, `layerTypeLabel`.
  it('names a placed Smart Object in the move and transform tooltip and the locked reason', () => {
    const placed = {
      locked: false,
      name: 'Retouch',
      offset: { x: 12.4, y: -3.6 },
      rotation: Math.PI / 8,
      size: { h: 480, w: 640 },
      smartObject: { version: 1, name: 'hero.psd' },
      type: 'raster',
    } as const;

    expect(geometryToolGuideTooltip('move', placed)).toBe('Move · Smart Object layer · Retouch · x 12, y -4 · 640 × 480 px');
    expect(geometryToolGuideTooltip('transform', placed)).toBe('Transform · Smart Object layer · Retouch · x 12, y -4 · 640 × 480 px · Angle 22.5 deg');
    const locked = geometryToolGuideText('transform', { ...placed, locked: true, name: 'Locked plate' });
    expect(locked).toBe('Locked Smart Object layer · Locked plate');
    expect(locked).not.toContain('raster');
  });

  // A text layer and a vector layer are both `type: 'raster'` carrying content,
  // so the readout used to call them "raster" while the status bar called the
  // same layer a "Text layer". One ladder, `layerTypeLabel`, answers for both
  // surfaces: assert the token against the function rather than a literal.
  it('names a text layer and a vector layer through the single type ladder', () => {
    const geometry = { locked: false, offset: { x: 0, y: 0 }, rotation: 0, size: { h: 100, w: 100 } } as const;
    const shape: VectorContent = {
      shapes: [{
        id: 'shape-1',
        path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] }] },
        fill: { color: '#ff0000', alpha: 1, enabled: true },
        stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
      }],
    };
    const cases = [
      { ...geometry, name: 'Editable headline text', text: createTextContent(1600, 1000), type: 'raster' },
      { ...geometry, name: 'Badge', vector: shape, type: 'raster' },
    ] as const;

    for (const layer of cases) {
      const sentence = geometryToolGuideTooltip('move', layer);

      expect(sentence?.split(' · ')[1]).toBe(layerTypeLabel(layer));
      expect(sentence).not.toContain('raster');
      expect(geometryToolGuideText('move', { ...layer, locked: true })?.startsWith('Locked ' + layerTypeLabel(layer))).toBe(true);
    }
  });
});

describe('geometryControlMeta', () => {
  it('explains no-layer geometry fields', () => {
    expect(geometryControlMeta('x', null)).toEqual({
      ariaLabel: 'Select a raster layer to edit X position',
      tooltip: 'Select an unlocked raster layer to edit X position.',
    });
  });

  it('explains non-raster and locked geometry blockers', () => {
    expect(geometryControlMeta('y', {
      locked: false,
      name: 'Look',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      type: 'adjustment',
    })).toEqual({
      ariaLabel: 'Select a raster layer to edit Y position',
      tooltip: 'Look cannot use numeric geometry controls; select an unlocked raster layer to edit Y position.',
    });
    expect(geometryControlMeta('angle', {
      locked: true,
      name: 'Plate',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      type: 'raster',
    })).toEqual({
      ariaLabel: 'Unlock Plate to edit rotation angle',
      tooltip: 'Unlock Plate to edit rotation angle.',
    });
  });

  it('names editable geometry controls for the active raster layer', () => {
    expect(geometryControlMeta('angle', {
      locked: false,
      name: 'Retouch',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      type: 'raster',
    })).toEqual({
      ariaLabel: 'Set rotation angle for Retouch',
      tooltip: 'Set rotation angle for Retouch.',
    });
  });

  // The pill was the only geometry surface that named the layer's kind, so it
  // was the only one that could contradict the Layers panel. These sentences
  // name the layer, never its kind -- which is why a Smart Object never hears
  // the word `raster` from them, locked or not.
  it('never tells a Smart Object user to select a raster layer', () => {
    const placed = {
      locked: false,
      name: 'Retouch',
      offset: { x: 0, y: 0 },
      rotation: 0,
      size: { h: 100, w: 100 },
      smartObject: { version: 1, name: 'hero.psd' },
      type: 'raster',
    } as const;

    expect(geometryControlMeta('x', placed)).toEqual({
      ariaLabel: 'Set X position for Retouch',
      tooltip: 'Set X position for Retouch.',
    });
    expect(geometryControlMeta('angle', { ...placed, locked: true })).toEqual({
      ariaLabel: 'Unlock Retouch to edit rotation angle',
      tooltip: 'Unlock Retouch to edit rotation angle.',
    });
    for (const meta of [geometryControlMeta('x', placed), geometryControlMeta('angle', { ...placed, locked: true })]) {
      expect(meta.ariaLabel).not.toContain('raster');
      expect(meta.tooltip).not.toContain('raster');
    }
  });
});

const vectorOptions: Pick<
  ToolOptionsState,
  'shapeCornerRadius' | 'shapeKind' | 'shapeSides' | 'vectorFillEnabled' | 'vectorStrokeEnabled' | 'vectorStrokeWidth'
> = {
  shapeCornerRadius: 0,
  shapeKind: 'rect',
  shapeSides: 5,
  vectorFillEnabled: true,
  vectorStrokeEnabled: false,
  vectorStrokeWidth: 4,
};

describe('vector tool option toggles', () => {
  it('offers the five shape primitives in drawing order', () => {
    expect(shapeKindToggleItems().map((item) => item.value)).toEqual(['rect', 'ellipse', 'line', 'polygon', 'star']);
  });

  it('reads the side count for the kinds that have one, and only those', () => {
    expect(shapeKindToggleItems().filter((item) => shapeKindUsesSides(item.value as never)).map((item) => item.value))
      .toEqual(['polygon', 'star']);
  });

  it('gives every vector toggle a label, aria label, and tooltip', () => {
    for (const item of [...shapeKindToggleItems(), ...vectorFillToggleItems(), ...vectorStrokeToggleItems()]) {
      expect(item.label.length, item.value).toBeGreaterThan(0);
      expect(item.ariaLabel.length, item.value).toBeGreaterThan(0);
      expect(item.tooltip.length, item.value).toBeGreaterThan(0);
    }
  });

  it('names the fill and stroke swatch sources rather than the values', () => {
    expect(vectorFillToggleItems()[0]?.tooltip).toContain('foreground');
    expect(vectorStrokeToggleItems()[0]?.tooltip).toContain('background');
  });
});

describe('vectorStyleGuideText', () => {
  it('calls the default state fill-only, because stroke ships disabled', () => {
    expect(vectorStyleGuideText(vectorOptions)).toBe('Fill-only: foreground');
  });

  it('names both swatch sources and the stroke width once stroke is on', () => {
    expect(vectorStyleGuideText({ ...vectorOptions, vectorStrokeEnabled: true })).toBe(
      'Fill: foreground · Stroke: background 4 px',
    );
  });

  it('is explicit when neither is enabled', () => {
    expect(vectorStyleGuideText({ ...vectorOptions, vectorFillEnabled: false })).toBe('No fill · No stroke');
  });
});

describe('shapeToolGuideText', () => {
  it('names the primitive and the constrain modifier', () => {
    expect(shapeToolGuideText(vectorOptions)).toBe('Rectangle · Fill-only: foreground · Shift constrains');
    expect(shapeToolGuideText({ ...vectorOptions, shapeKind: 'ellipse' })).toContain('Ellipse');
    expect(shapeToolGuideText({ ...vectorOptions, shapeKind: 'line' })).toContain('Line');
  });

  it('reports the side count for polygons', () => {
    expect(shapeToolGuideText({ ...vectorOptions, shapeKind: 'polygon', shapeSides: 7 })).toContain('Polygon 7-gon');
  });

  it('reports the point count for stars and the radius for a rounded rect', () => {
    expect(shapeToolGuideText({ ...vectorOptions, shapeKind: 'star', shapeSides: 6 })).toContain('Star 6-point');
    expect(shapeToolGuideText({ ...vectorOptions, shapeCornerRadius: 12 })).toContain('Rectangle r12');
    // A square-cornered rect says nothing extra, so the chip does not grow a
    // field that reports a radius the shape does not have.
    expect(shapeToolGuideText(vectorOptions)).toContain('Rectangle ·');
    expect(shapeToolGuideText({ ...vectorOptions, shapeKind: 'star', shapeCornerRadius: 12 })).not.toContain('r12');
  });
});

describe('penToolGuideText', () => {
  it('states the click, close, and commit affordances', () => {
    const text = penToolGuideText(vectorOptions);

    expect(text).toContain('Click corner');
    expect(text).toContain('drag smooth');
    expect(text).toContain('Click first anchor closes');
    expect(text).toContain('Enter commits');
    expect(text).toContain('Esc cancels');
  });
});

describe('vectorToolGuideText', () => {
  it('routes each vector tool to its own guide and ignores the rest', () => {
    expect(vectorToolGuideText('shape', vectorOptions)).toBe(shapeToolGuideText(vectorOptions));
    expect(vectorToolGuideText('pen', vectorOptions)).toBe(penToolGuideText(vectorOptions));
    expect(vectorToolGuideText('brush', vectorOptions)).toBeNull();
    expect(vectorToolGuideText('text', vectorOptions)).toBeNull();
  });
});

/**
 * Direct Selection had no guide of any kind and fell through the Tool Options
 * exclusion list into the bare "Ready" fallback, while every refusal downstream
 * is silent. Modelled on `geometryToolGuideText`: the action, then either why it
 * cannot act or the live state it is acting on.
 */
describe('directSelectToolGuideText', () => {
  const anchor = (x: number, y: number) => ({ x, y });
  const openPath: VectorContent = {
    shapes: [{
      id: 'shape-1',
      path: { subpaths: [{ closed: false, anchors: [anchor(0, 0), anchor(10, 0), anchor(20, 10)] }] },
      fill: { color: '#ff0000', alpha: 1, enabled: true },
      stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: true },
    }],
  };
  const closedShape: VectorContent = {
    shapes: [{
      id: 'shape-1',
      path: { subpaths: [{ closed: true, anchors: [anchor(0, 0), anchor(10, 0), anchor(10, 10), anchor(0, 10)] }] },
      fill: { color: '#ff0000', alpha: 1, enabled: true },
      stroke: { color: '#00ff00', alpha: 1, width: 2, enabled: false },
    }],
  };

  it('states the precondition when there is nothing to edit', () => {
    expect(directSelectToolGuideText(null, null)).toBe('Edit anchors · Select a shape or path layer first');
    expect(directSelectToolGuideText({ locked: false, name: 'Background', vector: undefined }, null))
      .toBe('Edit anchors · Select a shape or path layer first');
  });

  it('names the lock rather than the fill and stroke it does not edit', () => {
    const text = directSelectToolGuideText({ locked: true, name: 'Badge', vector: closedShape }, null);

    expect(text).toBe('Edit anchors · Unlock the active vector layer first');
    expect(text).not.toContain('fill and stroke');
  });

  it('names the layer it is acting on and the live anchor selection', () => {
    expect(directSelectToolGuideText({ locked: false, name: 'Badge', vector: closedShape }, null))
      .toBe('Edit anchors · Shape layer · Badge · 4 anchors · none selected');
    expect(directSelectToolGuideText(
      { locked: false, name: 'Badge', vector: closedShape },
      { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 },
    )).toBe('Edit anchors · Shape layer · Badge · Anchor 2 of 4 · corner');
  });

  it('distinguishes a path layer from a shape layer', () => {
    expect(directSelectToolGuideText({ locked: false, name: 'Outline', vector: openPath }, null))
      .toBe('Edit anchors · Path layer · Outline · 3 anchors · none selected');
  });

  it('retains a numbered copy suffix within the direct selection guide', () => {
    const name = 'An extremely long name for a product outline copy 2';
    const text = directSelectToolGuideText({ locked: false, name, vector: closedShape }, null);
    expect(text).toMatch(/….* copy 2 ·/);
    expect(text).not.toContain(name);
  });
});

/**
 * The Pro status bar's density contract.
 *
 * These are source-level checks on purpose. jsdom has no layout, so no
 * rendering test in this suite can catch a bar that overflows itself — the
 * shipped screenshot did, printing `Mem 52 MBayer:` where the memory readout
 * had overrun the `Layer:` label, and a Hint cut mid-word. What *is*
 * mechanically checkable is the thing that produced it: fields that each chose
 * a breakpoint on their own, with nothing reconciling the order.
 */
const STATUS_BAR_SOURCE = readFileSync(
  fileURLToPath(new URL('../../ui/layout/StatusBar.tsx', import.meta.url)),
  'utf8',
);

const CROWDED_THE_HINT = [
  'color-pipeline',
  'cursor',
  'document-dpi',
  'document-size',
  'geometry',
  'memory',
  'paint',
  'picker',
  'selection',
  'structure',
  'target',
] as const;

describe('status-bar field density', () => {
  const ids = statusBarFieldIds();

  it('ranks every gated field exactly once, with no gaps', () => {
    const ranks = ids.map((id) => statusBarFieldMeta(id).rank).sort((a, b) => a - b);

    expect(ranks).toEqual(ids.map((_unused, index) => index + 1));
  });

  it('spells each breakpoint as a literal class that matches its declared width', () => {
    for (const id of ids) {
      const meta = statusBarFieldMeta(id);

      // Literal, because Tailwind scans source text: a variant assembled at
      // runtime emits no CSS at all and the field would never appear.
      expect(meta.className).toMatch(/^hidden (?:shrink-0 )?min-\[\d+px\]:(?:inline|flex)$/);
      expect(Number(/min-\[(\d+)px\]:/.exec(meta.className)?.[1])).toBe(meta.minWidth);
      expect(statusBarFieldClass(id)).toBe(meta.className);
    }
  });

  // The selection label grew a word when the percentage was named for what it
  // measures. It is gated at 1536 px into a 220 px truncating cell, so a longer
  // string truncates into its own tooltip rather than crowding a neighbour --
  // but only while this gate is where it is.
  it('keeps the selection field gated where a longer label cannot crowd a neighbour', () => {
    expect(statusBarFieldMeta('selection')).toMatchObject({ minWidth: 1536, rank: 7 });
  });

  it('never asks a more important field for a wider window', () => {
    const widths = [...ids]
      .sort((a, b) => statusBarFieldMeta(a).rank - statusBarFieldMeta(b).rank)
      .map((id) => statusBarFieldMeta(id).minWidth);

    expect(widths).toEqual([...widths].sort((a, b) => a - b));
  });

  it('shows the Hint before every field that used to crowd it', () => {
    const hint = statusBarFieldMeta('hint');

    for (const id of CROWDED_THE_HINT) {
      expect(statusBarFieldMeta(id).minWidth).toBeGreaterThan(hint.minWidth);
      expect(statusBarFieldMeta(id).rank).toBeGreaterThan(hint.rank);
    }
  });

  // 1280 is the commonest laptop width, and the width at which this row first
  // broke: two shrink-0 expert readouts arrived there, and the Hint -- the one
  // field with a floor instead of a ceiling -- is what had to yield, so the
  // sentence was cut mid-word. A field that cannot give way may therefore
  // arrive before the Hint, or after 1280; never in between.
  it('lets the Hint sentence finish at 1280 by admitting no unshrinkable field between', () => {
    const hint = statusBarFieldMeta('hint');

    for (const id of ids) {
      const meta = statusBarFieldMeta(id);

      // The document size is the one deliberate exception: a short "W × H px" readout the owner wants
      // from 1280 px; the Hint's 380 px floor still fits beside it.
      if (!meta.className.includes('shrink-0') || id === 'document-size') {
        continue;
      }

      expect(
        meta.minWidth <= hint.minWidth || meta.minWidth > 1280,
        id + ' arrives at ' + meta.minWidth.toString() + 'px as a field that cannot give way, which crowds the Hint at 1280',
      ).toBe(true);
    }
  });

  it('shows the document size from 1280 and the pipeline and target only from 1536', () => {
    expect(statusBarFieldMeta('document-size').minWidth).toBe(1280);
    expect(statusBarFieldMeta('color-pipeline').minWidth).toBe(1536);
    expect(statusBarFieldMeta('target').minWidth).toBe(1536);
  });

  it('keeps the layer readout ahead of the Hint', () => {
    const hint = statusBarFieldMeta('hint');

    expect(statusBarFieldMeta('layer').minWidth).toBeLessThan(hint.minWidth);
  });

  // UX11 B1: the tool rail names the active tool, so the bar does not.
  it('has no tool field', () => {
    expect(ids).not.toContain('tool');
  });

  it('demotes the cursor and geometry readouts furthest', () => {
    const lastTwo = [...ids]
      .sort((a, b) => statusBarFieldMeta(b).rank - statusBarFieldMeta(a).rank)
      .slice(0, 2)
      .sort();
    const widest = Math.max(...ids.map((id) => statusBarFieldMeta(id).minWidth));

    expect(lastTwo).toEqual(['cursor', 'geometry']);
    expect(statusBarFieldMeta('cursor').minWidth).toBe(widest);
    expect(statusBarFieldMeta('geometry').minWidth).toBe(widest);
  });

  it('is the only thing gating a Pro status-bar field', () => {
    for (const id of ids) {
      expect(STATUS_BAR_SOURCE).toContain("statusBarFieldClass('" + id + "')");
    }

    // Named-breakpoint visibility variants are what drifted apart field by
    // field; the table replaces them, so none may come back.
    expect(STATUS_BAR_SOURCE).not.toMatch(/hidden[^"'`]*\b(?:sm|md|lg|xl|2xl):(?:inline|flex)\b/);
  });
});

it('reports quad position and dimensions after a handle transform', () => {
  const layer = { locked: false, name: 'Scaled', offset: { x: 0, y: 0 }, rotation: 0, size: { w: 100, h: 80 }, type: 'raster' as const,
    quad: { corners: [{ x: 120, y: 50 }, { x: 320, y: 50 }, { x: 320, y: 210 }, { x: 120, y: 210 }] as const } };
  expect(geometryToolGuideText('transform', layer)).toBe('200 × 160 px');
  expect(geometryToolGuideTooltip('transform', layer)).toContain('x 120, y 50 · 200 × 160 px');
});
