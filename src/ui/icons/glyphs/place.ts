import { CORNERS, FRAME, box, disc, glyph, mirrored } from './draw';

/** Where a layer sits on the canvas, and which way it faces. The frame is the canvas. */
export const CenterOnCanvas = glyph('center-on-canvas', FRAME + 'M8 2.25V4.25M8 11.75V13.75M2.25 8H4.25M11.75 8H13.75', box(6.25, 6.25, 3.5, 3.5, 0.75));
export const FitToCanvas = glyph('fit-to-canvas', FRAME + 'M5.5 10.5L10.5 5.5M7.75 5.25H10.75V8.25M5.25 7.75V10.75H8.25');
export const FitWidth = glyph('fit-width', 'M2.25 2.25V13.75M13.75 2.25V13.75M5 8H11M6.75 5.75L4.75 8L6.75 10.25M9.25 5.75L11.25 8L9.25 10.25');
/** A line drawn across the photo by its two ends, above the level it will be turned to. */
export const DrawHorizon = glyph('draw-horizon', 'M3.5 8L12.5 4M2.25 12.75H4.25M7 12.75H9M11.75 12.75H13.75', disc(3.25, 8.1, 1.75) + disc(12.75, 3.9, 1.75));
/** The page, and the line its words keep to on every side. */
export const Margins = glyph('margins', FRAME + box(5, 5, 6, 6, 0.5));
export const FitView = glyph('fit-view', CORNERS + box(5.25, 5.75, 5.5, 4.5, 1));
const TURN = box(1.75, 6.75, 7, 7, 1.5) + 'M5.75 2.75H9.5A3.25 3.25 0 0 1 12.75 6V9.25M10.5 7.25L12.75 9.5L15 7.25';
export const RotateRight = glyph('rotate-right', TURN);
export const RotateLeft = mirrored('rotate-left', TURN);
export const FlipHorizontal = glyph('flip-horizontal', 'M8 1.75V3.25M8 6V7.25M8 10V11.25M8 13.75V14.25M10.75 4.25V11.75H14.25Z', 'M6 3.5V12.5H1.25Z');
export const FlipVertical = glyph('flip-vertical', 'M1.75 8H3.25M6 8H7.25M10 8H11.25M13.75 8H14.25M4.25 10.75H11.75V14.25Z', 'M3.5 6H12.5V1.25Z');
/** A shop's bag: the photo made ready to sell with. */
export const ShopReady = glyph('shop-ready', 'M3.25 5.25H12.75L13.75 13.75H2.25ZM5.5 7.75V4.75A2.5 2.5 0 0 1 10.5 4.75V7.75');
/** A thin neutral window frame inside a canvas: a screenshot made presentable. */
export const ScreenshotFrame = glyph('screenshot-frame', box(2, 2.5, 12, 11, 2) + 'M2 5.75H14', disc(4.25, 4.15, 0.55) + disc(6, 4.15, 0.55));
