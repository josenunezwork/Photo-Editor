import { box, disc, glyph } from './draw';

/** The dock's own panels, where no other family has their drawing. */
export const ChannelsPanelGlyph = glyph('channels-panel', disc(8, 5.5, 3.25) + disc(5.5, 10, 3.25) + disc(10.5, 10, 3.25));
export const ProjectPanelGlyph = glyph('project-panel', box(2.25, 2.25, 4.5, 4.5, 1) + box(9.25, 2.25, 4.5, 4.5, 1) + box(2.25, 9.25, 4.5, 4.5, 1) + box(9.25, 9.25, 4.5, 4.5, 1));
