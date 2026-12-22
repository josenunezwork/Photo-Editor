import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/*
 * A colour typed into a component is right in the appearance it was judged in and a guess in the other one: a white
 * hairline disappears on a light panel. Components take their colours from src/theme/tokens.css. The exceptions are
 * listed below, file by file and colour by colour, under the reason the colour does not depend on the appearance.
 */

const ROOT = resolve(import.meta.dirname, '../..');

/** Tailwind utilities with a fixed colour: `bg-white/20`, `text-black`, `border-[#ff7a50]`. */
const FIXED_UTILITY = /(?<![\w-])(?:bg|text|border(?:-[trblxy])?|ring(?:-offset)?|fill|stroke|from|via|to|outline|divide|decoration|caret|placeholder|accent)-(?:(?:white|black)(?:\/\d+)?(?![\w-])|\[(?:#|rgb|hsl)[^\]]*\](?:\/\d+)?)/gu;
const LITERAL = /(?<![&\w])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{3,4})(?![\w-])|(?<![A-Za-z\d])(?:rgb|hsl)a?\([\s\d][^)]*\)|(?<=(?:fill|stroke|stopColor|color|background(?:Color)?)[=:]\s*["'])(?:white|black)(?=["'])/giu;
/** A soft black shadow reads on both appearances; a heavier one is a decision and gets listed. */
const SOFT_SHADOW_MAX_ALPHA = 0.35;

function isSoftShadow(color: string): boolean {
  const alpha = /^rgba?\(0[, ]+0[, ]+0[ ]*[,/][ ]*([\d.]+)\)$/u.exec(color)?.[1];
  return alpha !== undefined && Number(alpha) <= SOFT_SHADOW_MAX_ALPHA;
}

/** White words are safe on the two fills that are dark in both appearances, when the fill is on the same line. */
function sitsOnItsOwnFill(utility: string, line: string): boolean {
  return utility === 'text-white' && /(?<![\w-])bg-(?:danger-action|black\/\d+)/u.test(line);
}

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//gu, comment => comment.replace(/[^\n]/gu, ' '))
    .replace(/(^|\s)\/\/.*$/gmu, '$1');
}

/** Class constants also live in `.ts` files, so those are read for utilities; their literals are painters and data. */
function fixedColorsIn(source: string, file: string): string[] {
  const found = new Set<string>();
  for (const line of withoutComments(source).split('\n')) {
    for (const [utility] of line.matchAll(FIXED_UTILITY)) {
      if (!sitsOnItsOwnFill(utility, line)) found.add(utility);
    }
    if (!file.endsWith('.tsx')) continue;
    for (const [literal] of line.replace(FIXED_UTILITY, '').matchAll(LITERAL)) {
      const color = literal.toLowerCase().replace(/_/gu, ' ');
      if (!isSoftShadow(color)) found.add(color);
    }
  }
  return [...found].sort();
}

interface Exception { readonly why: string; readonly files: Readonly<Record<string, readonly string[]>> }

const EXCEPTIONS: readonly Exception[] = [
  {
    why: 'A mark, label or light over the photo, which looks the same in both appearances.',
    files: {
      'automation/agentRun/creative/partner/AskBeforePreview.tsx': ['bg-white/80'],
      'automation/agentRun/creative/partner/AskCropDraftOverlay.tsx': ['rgb(18 18 24 / .55)', 'rgba(0, 0, 0, 0.52)', 'rgba(0, 0, 0, 0.55)', 'rgba(255, 255, 255, 0.92)', 'white'],
      'automation/agentRun/creative/partner/area/AskAreaCanvasOverlay.tsx': ['#000', '#ffffff', 'rgb(18 18 24 / 0.55)', 'rgb(18 18 24 / 0.85)', 'rgb(255 255 255 / 0.85)', 'rgb(255 255 255/.7)'],
      'automation/agentRun/creative/partner/area/AskAreaCursor.tsx': ['#ffffff', 'rgb(18 18 24 / 0.85)'],
      'automation/agentRun/creative/partner/area/AskAreaPhotoTag.tsx': ['#ffffff', 'rgb(18 18 24 / 0.85)'],
      'automation/agentRun/creative/partner/area/AskAreaVectorEdge.tsx': ['#fff', 'rgb(18 18 24 / 0.85)', 'rgb(255 255 255 / 0.85)'],
      'automation/agentRun/creative/partner/regions/RegionMaskOverlay.tsx': ['black', 'white'],
      'automation/agentRun/generalImage/GeneralImageCanvasResult.tsx': ['bg-black/70', 'bg-white', 'border-white', 'rgba(0,0,0,0.6)', 'rgba(0,0,0,0.65)', 'rgba(0,0,0,0.75)', 'white'],
      'automation/agentRun/generalImage/GeneralImageCompareView.tsx': ['bg-black/70', 'bg-white', 'rgba(0,0,0,0.6)'],
      'automation/agentRun/generalImage/GeneralImageRegionSpotlight.tsx': ['rgb(18 18 24 / .85)', 'text-white', 'white'],
      'canvas/CanvasView.tsx': ['#1f1f22', '#a6a6b0', '#ececf0', '#ffffff', 'bg-black/50', 'bg-white/90', 'border-white/60', 'rgba(0,0,0,0.7)', 'rgba(14,14,16,0.9)', 'rgba(236, 236, 240, 0.38)', 'rgba(236,236,240,0.11)', 'rgba(236,236,240,0.12)', 'rgba(236,236,240,0.18)', 'rgba(236,236,240,0.55)', 'rgba(236,236,240,0.85)', 'rgba(236,236,240,0.95)', 'rgba(239,68,68,0.55)', 'rgba(239,68,68,0.95)', 'rgba(31,31,34,0.94)', 'rgba(58,58,66,0.95)', 'rgba(58,58,66,0.98)'],
      'canvas/overlay/GradientLineOverlay.tsx': ['border-white'],
      'canvas/overlay/ResultSplitCompare.tsx': ['bg-black/70', 'bg-white', 'rgba(0,0,0,0.6)'],
      'canvas/overlay/overlayPainters.tsx': ['#8b8b90', '#ffffff', 'rgba(0,0,0,0.7)', 'rgba(236,236,240,0.95)'],
      'canvas/segmentation-lazy/SamSelectionHost.tsx': ['#181818', '#34d399', '#ef4444', '#fbbf24'],
      'panels/NavigatorPanel.tsx': ['rgba(0, 0, 0, 0.4)', 'rgba(0, 0, 0, 0.55)'],
      'panels/palette-extraction-lazy/ExtractedPaletteReview.tsx': ['bg-black/30', 'ring-white/60'],
      'primitives/beforeCompare.tsx': ['bg-black/70'],
      'primitives/compareSplit.tsx': ['bg-white', 'rgba(0,0,0,0.6)'],
      'projects/ProjectGridThumbnail.tsx': ['bg-white', 'rgba(255,255,255,0.75)'],
      'projects/project-methods-lazy/ProjectMethodInspectorViewport.tsx': ['border-white/80'],
      'projects/project-methods-lazy/ProjectMethodNeedCheckGroups.tsx': ['bg-black', 'border-white'],
      'projects/project-methods-lazy/ProjectMethodStorefrontTile.tsx': ['bg-black/70'],
      'projects/project-methods-lazy/ProjectMethodsDialog.tsx': ['bg-black/25', 'border-white', 'ring-white'],
    },
  },
  {
    why: 'The backdrop a picture, logo or mask is judged on, or a drawing of one.',
    files: {
      'automation/agentRun/creative/partner/AskSetReviewSurface.tsx': ['bg-white'],
      'canvas/overlay/BackgroundReplacementDialog.tsx': ['#b4b4be', '#e8ecf2', '#ffffff', 'rgba(116,120,130,0.78)', 'rgba(255,255,255,0.72)'],
      'dialogs/ExportDialog.tsx': ['#050505', '#d5d5d8', '#f7f7f8', '#ffffff', 'bg-black/30'],
      'dialogs/LayerFillChoice.tsx': ['#b8b8b8', '#ffffff', 'rgba(255,255,255,0.18)'],
      'dialogs/MaskCommandDialog.tsx': ['#18181b', '#ffffff', 'bg-white'],
      'dialogs/TextLayerDialog.tsx': ['#232326', '#f3f3f5', 'rgba(255,255,255,0.055)'],
      'projects/batch-export-review-lazy/ProjectBatchExportReviewDialog.tsx': ['white'],
      'projects/marketplace-batch-lazy/MarketplaceBatchDialog.tsx': ['#000', '#636366', '#8e8e93', '#e5e5ea', 'bg-white'],
      'projects/project-methods-lazy/ProjectMethodLogoControl.tsx': ['bg-black/90', 'bg-white'],
      'projects/project-methods-lazy/ProjectMethodProofSheetDialog.tsx': ['ring-black/10'],
      'projects/project-methods-lazy/ProjectMethodRequest.tsx': ['#f2f2f2', '#ffffff'],
    },
  },
  {
    why: 'A brush tip drawn on the canvas surround, which is dark in both appearances, in the ink its mask tips use.',
    files: {
      'layout/ToolOptionsBar.tsx': ['#ececf0'],
    },
  },
  {
    why: 'A colour the person picks, types or edits, and the picker that shows it.',
    files: {
      'creativeStudio/CreativeStudioRoot.tsx': ['#1a2b3c', '#f0f0f2'],
      'hub/BrandKitsDialog.tsx': ['#808080', '#f4f3ef', '#ffffff'],
      'layout/MenuBar.tsx': ['#f2f2f4'],
      'layout/ToolOptionsBar.tsx': ['#000000', 'bg-black', 'bg-white'],
      'panels/ColorPanel.tsx': ['#000', '#000000', '#0000ff', '#00ff00', '#00ffff', '#14b8a6', '#17171a', '#22c55e', '#3a3a44', '#3b82f6', '#404040', '#6366f1', '#808080', '#a855f7', '#ec4899', '#ef4444', '#f2f2f4', '#f97316', '#facc15', '#ff0000', '#ff00ff', '#fff', '#ffff00', '#ffffff', 'border-white', 'rgba(0,0,0,0.85)', 'rgba(255,255,255,0)'],
      'panels/LayersPanel.tsx': ['#22c55e', '#3b82f6', '#8b8b96', '#a855f7', '#eab308', '#ef4444', '#f97316'],
      'panels/PropertiesPanel.tsx': ['#000000'],
      'panels/effect-color-review-lazy/EffectColorReview.tsx': ['rgba(128,128,128,0.35)'],
      'panels/layer-style-selection-lazy/LayerStyleSelectionWorkspace.tsx': ['#000000', '#101014', '#22e0ff', '#6b8afd', '#8b9099', '#c9ccd3', '#f472b6', '#fff3b0', 'rgba(0,0,0,.45)', 'rgba(255,255,255,.7)'],
      'panels/properties/VectorShapeStyleSection.tsx': ['#000000', '#3b82f6', '#ececf0'],
      'panels/text-format-lazy/SelectedTextFormatEditor.tsx': ['#000000'],
      'primitives/ColorPickerPopover.tsx': ['#000', '#000000ff', '#00f', '#0f0', '#0ff', '#3366cc', '#f00', '#f0f', '#ff0', '#fff', 'border-white', 'rgba(0,0,0,0.45)'],
    },
  },
  {
    why: 'A control that names a hue, a channel or a tone, so the colour is the information.',
    files: {
      'panels/channel-mixer-review-lazy/ChannelMixerReview.tsx': ['bg-[#22c55e]', 'bg-[#3b82f6]', 'bg-[#ef4444]'],
      'panels/properties/ParamControl.tsx': ['#00dce5', '#38cd65', '#4d7bfa', '#777777', '#e2ce35', '#e84bc8', '#f04444'],
      'panels/properties/ToneWidgets.tsx': ['#16161a', '#808088', '#fafafa'],
      'panels/properties/custom/HistogramThresholdTrack.tsx': ['fill-black', 'fill-white'],
      'panels/properties/custom/HueRangeRing.tsx': ['#000', 'hsl(0 85% 55%)', 'hsl(120 85% 55%)', 'hsl(180 85% 55%)', 'hsl(240 85% 55%)', 'hsl(300 85% 55%)', 'hsl(360 85% 55%)', 'hsl(60 85% 55%)'],
      'panels/properties/custom/WhiteBalancePad.tsx': ['bg-white', 'rgba(255, 255, 255, 0.25)', 'text-white'],
    },
  },
  {
    why: 'A white thumb or knob, set off from its track by --thumb-shadow or a shadow of its own.',
    files: {
      'dialogs/accounts/DesktopAccountsDialog.tsx': ['bg-white'],
      'panels/blend-if-review-lazy/BlendIfReview.tsx': ['bg-white'],
      'primitives/Slider.tsx': ['bg-white'],
      'projects/SyncControls.tsx': ['bg-white'],
      'projects/project-methods-lazy/ProjectMethodCapabilitySteps.tsx': ['bg-white'],
    },
  },
  {
    why: 'A scrim. It dims whatever is behind it in both appearances (docs/design/dialog-language.md).',
    files: {
      'canvas/GeometryProgressDialog.tsx': ['bg-black/15'],
      'layout/AppShell.tsx': ['bg-black/20', 'bg-black/45'],
      'panels/recorded-lazy/RecordedAutomationSheet.tsx': ['bg-black/15'],
    },
  },
  {
    why: "Light on a solid action fill, or that fill's own words.",
    files: {
      'automation/agentRun/creative/partner/AskDraftBarGlyphs.tsx': ['bg-white'],
      'automation/agentRun/creative/partner/AskStrength.tsx': ['#fff'],
      'dialogs/SizeOnlyDialog.tsx': ['rgba(255,255,255,0.22)'],
      'dialogs/saved-selection-management-lazy/SavedSelectionManagementReview.tsx': ['rgba(255,255,255,0.18)'],
      'projects/duplicates-lazy/ProjectDuplicatesDialog.tsx': ['text-white'],
    },
  },
  {
    why: 'A dialog scrim, and the lit top edge of its solid action.',
    files: {
      'primitives/dialogLayout.tsx': ['bg-black/55', 'rgba(255,255,255,0.18)'],
    },
  },
  {
    why: 'A sweep with one colour for each appearance.',
    files: {
      'automation/agentRun/generalImage/GeneralImageCandidateFilmstrip.tsx': ['text-black', 'text-white'],
      'projects/catalogue-flow/CatalogueLookProposal.tsx': ['#f2f2f2', '#ffffff', 'bg-white/90', 'via-black/10', 'via-white/20'],
    },
  },
  {
    why: 'A mask, where only the opacity counts, or a sweep over a solid bar.',
    files: {
      'automation/agentRun/creative/partner/AskConversation.tsx': ['#000'],
      'projects/catalogue-flow/CatalogueBand.tsx': ['black', 'white'],
    },
  },
  {
    why: 'Grey words inside an image, which cannot read a token; the light theme darkens the image.',
    files: {
      'projects/project-methods-lazy/ProjectMethodShareList.tsx': ['#9ca3af'],
    },
  },
];

function componentFiles(): string[] {
  return execFileSync('git', ['ls-files', '-co', '--exclude-standard', 'src/*.tsx', 'src/ui/*.ts', 'src/automationRuntime/*.ts'], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter(file => file !== '' && !/\.test\.|\/testing\/|^src\/test\//u.test(file));
}

describe('component colours come from the theme', () => {
  it('sees fixed utilities and literals, and lets tokens, comments and soft shadows through', () => {
    const seen = (source: string, file = 'a.tsx') => fixedColorsIn(source, file);
    expect(seen('className="bg-white/20 border-[#ff7a50] text-primary"')).toEqual(['bg-white/20', 'border-[#ff7a50]']);
    expect(seen('className="shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]"')).toEqual(['rgba(255,255,255,0.1)']);
    expect(seen('<path stroke="white" fill="#1f1f22" />')).toEqual(['#1f1f22', 'white']);
    expect(seen('className="text-white"')).toEqual(['text-white']);
    expect(seen('className="bg-danger-action text-white shadow-[0_1px_2px_rgba(0,0,0,0.2)]"')).toEqual([]);
    expect(seen('// was #ffffff\n/* bg-white */ className="bg-panel fill-[var(--ask)]"')).toEqual([]);
    expect(seen("export const LABEL = 'bg-white'; const INK = '#ffffff';", 'a.ts')).toEqual(['bg-white']);
  });

  it('finds no fixed colour outside the listed exceptions, and no exception that is no longer used', () => {
    const allowed: Record<string, string[]> = {};
    for (const { files } of EXCEPTIONS) {
      for (const [file, colors] of Object.entries(files)) allowed[`src/ui/${file}`] = [...(allowed[`src/ui/${file}`] ?? []), ...colors];
    }
    const problems: string[] = [];
    const files = componentFiles();
    expect(files.length).toBeGreaterThan(500);
    for (const file of files) {
      const found = fixedColorsIn(readFileSync(resolve(ROOT, file), 'utf8'), file);
      const listed = allowed[file] ?? [];
      problems.push(...found.filter(color => !listed.includes(color)).map(color => `${file}: ${color} is fixed; use a token from src/theme/tokens.css`));
      problems.push(...listed.filter(color => !found.includes(color)).map(color => `${file}: ${color} is gone; remove its exception`));
      delete allowed[file];
    }
    problems.push(...Object.keys(allowed).map(file => `${file}: no such file; remove its exceptions`));
    expect(problems).toEqual([]);
  });
});
