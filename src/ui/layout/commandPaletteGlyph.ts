import type { LucideIcon } from 'lucide-react';

import * as g from '@/ui/icons/glyphs';
import { COMMAND_GLYPHS } from '@/ui/icons/glyphs/commandGlyphs';
import { QUICK_ADJUSTMENT_GLYPHS } from '@/ui/icons/glyphs/extra-slim-adjust';
import { FillCanvas, SmartObject, StampVisible } from '@/ui/icons/glyphs/extra-slim-layers';
import { Blur } from '@/ui/icons/glyphs/extra-slim-options';
import { Coolness, Warmth } from '@/ui/icons/glyphs/quickEdit';
import { TransformBox } from '@/ui/icons/toolIcons';
import type { PaletteCommand } from '@/lib/command/commandPaletteCore';
import { toolIcons } from './Toolbar';

/** Rows of Search Commands whose drawing the panels and the strip already use for the same thing. */
const SEARCH_GLYPHS: Readonly<Partial<Record<string, LucideIcon>>> = {
  'editor.edit.free-transform': TransformBox,
  'editor.image.image-size': g.ImageSizes,
  'editor.image.canvas-size': FillCanvas,
  'editor.image.brightness-contrast': QUICK_ADJUSTMENT_GLYPHS['brightness-contrast'],
  'editor.image.levels': QUICK_ADJUSTMENT_GLYPHS.levels,
  'editor.image.curves': QUICK_ADJUSTMENT_GLYPHS.curves,
  'editor.image.exposure': g.Lighten,
  'editor.image.make-it-brighter': g.Lighten,
  'editor.image.make-it-darker': g.Shadows,
  'editor.image.make-it-warmer': Warmth,
  'editor.image.make-it-cooler': Coolness,
  'editor.image.more-color': g.Saturate,
  'editor.image.less-color': g.Desaturate,
  'editor.image.more-contrast': QUICK_ADJUSTMENT_GLYPHS['brightness-contrast'],
  'editor.image.make-it-sharper': g.Sharpen,
  'editor.image.make-it-softer': Blur,
  'editor.image.shadows-highlights': g.Shadows,
  'editor.image.hue-saturation': g.Saturate,
  'editor.image.vibrance': g.Saturate,
  'editor.image.desaturate': g.Desaturate,
  'editor.image.black-white': g.Desaturate,
  'editor.image.color-temperature': g.AutoWhiteBalance,
  'editor.image.color-fill': toolIcons.bucket,
  'editor.image.gradient-map': toolIcons.gradient,
  'editor.image.surface-blur': Blur,
  'editor.filter.gaussian-blur': Blur,
  'editor.filter.smooth-skin': Blur,
  'editor.filter.box-blur': Blur,
  'editor.filter.sharpen': g.Sharpen,
  'editor.filter.unsharp-mask': g.Sharpen,
  'editor.file.export-photoshop-psd': g.Export,
  'editor.file.quick-export': g.Export,
  'editor.file.quick-export-png': g.Export,
  'editor.file.copy-to-clipboard': g.Copy,
  'editor.layer.stamp-visible': StampVisible,
  'editor.layer.convert-to-smart-object': SmartObject,
  'editor.view.zoom-in': toolIcons.zoom,
  'editor.view.zoom-out': toolIcons.zoom,
  'human:inspector:looks': g.Look,
  'human:darken:top': toolIcons.gradient,
  'human:darken:bottom': toolIcons.gradient,
  'human:darken:left': toolIcons.gradient,
  'human:darken:right': toolIcons.gradient,
  'human:paint:burn': toolIcons.dodgeBurn,
  'human:paint:dodge': toolIcons.dodgeBurn,
};

const GROUP_GLYPHS: Readonly<Partial<Record<string, LucideIcon>>> = {
  'Look Presets': g.Look,
  'Layer Effects Presets': g.LayerStyle,
  'Type Style Presets': g.EditText,
};

/** The small drawing beside a row, or null: a row without one of its own keeps the seat empty rather than borrow another's. */
export function commandPaletteGlyph(command: Pick<PaletteCommand, 'id' | 'group'>): LucideIcon | null {
  if (command.id.startsWith('tool:')) return (toolIcons as Readonly<Record<string, LucideIcon | undefined>>)[command.id.slice(5)] ?? null;
  if (command.id.startsWith('tool-options:crop:')) return toolIcons.crop;
  return SEARCH_GLYPHS[command.id] ?? COMMAND_GLYPHS[command.id] ?? GROUP_GLYPHS[command.group] ?? null;
}
