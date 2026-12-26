import type { LucideIcon } from 'lucide-react';

import { FRAME, box, disc, glyph } from './draw';
import { Lighten } from './option';

/** The first adjustments and styles the empty Adjust panel offers, keyed by type. */
export const QUICK_ADJUSTMENT_GLYPHS: Record<string, LucideIcon> = {
  'brightness-contrast': glyph('brightness-contrast', disc(8, 8, 5.75), 'M8 4.25a3.75 3.75 0 0 1 0 7.5Z'),
  exposure: Lighten,
  levels: glyph('levels', 'M2.25 13.25H13.75M3.75 10.25V8.25M6.75 10.25V2.75M9.75 10.25V5M12.75 10.25V7.5'),
  curves: glyph('curves', FRAME + 'M5 11C8.75 10.75 7.25 5.25 11 5'),
};

export const QUICK_STYLE_GLYPHS: Record<string, LucideIcon> = {
  'drop-shadow': glyph('drop-shadow', box(2.25, 2.25, 8.5, 8.5, 1.75),
    'M12.5 5.5H13.25A1 1 0 0 1 14.25 6.5V12.25A2 2 0 0 1 12.25 14.25H6.5A1 1 0 0 1 5.5 13.25V12.5H11A1.5 1.5 0 0 0 12.5 11Z'),
  stroke: glyph('stroke', '', box(1.5, 1.5, 13, 13, 3) + box(4.75, 4.75, 6.5, 6.5, 0.75)),
  'outer-glow': glyph('outer-glow',
    'M8 2h.01M12.25 3.75h.01M14 8h.01M12.25 12.25h.01M8 14h.01M3.75 12.25h.01M2 8h.01M3.75 3.75h.01', disc(8, 8, 3)),
};
