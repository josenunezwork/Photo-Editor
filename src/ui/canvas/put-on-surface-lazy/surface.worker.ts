/** Dedicated Web Worker for Layer ▸ Put on a Surface: artwork trimming, detection, lighting, and cylindrical warping. */
import { detectSurfaceAtPress } from './detectSurface';
import { buildSurfaceLightMaps } from './surfaceLight';
import { scaleCylinder, trimTransparentArtwork, warpArtworkToCylinder, type CylinderPlacement, type RgbaBuffer, type SurfaceArtworkCrop, type SurfaceCylinder, type SurfacePoint, type SurfaceQuad, type WarpedCylinder } from './surfaceMath';

export type SurfaceWorkerRequest =
  | { readonly kind: 'init'; readonly backdrop: RgbaBuffer; readonly small: RgbaBuffer; readonly rawArtwork: RgbaBuffer; readonly artOrigW: number; readonly artOrigH: number; readonly docWidth: number; readonly docHeight: number }
  | { readonly kind: 'pick'; readonly id: number; readonly seedDoc: SurfacePoint }
  | { readonly kind: 'warp'; readonly id: number; readonly cylinder: SurfaceCylinder; readonly placement: CylinderPlacement; readonly fullRes: boolean };

export type SurfaceWorkerReply =
  | { readonly kind: 'inited'; readonly crop: SurfaceArtworkCrop; readonly artAspect: number }
  | { readonly kind: 'picked'; readonly id: number; readonly mode: 'cylinder' | 'quad'; readonly cylinder: SurfaceCylinder | null; readonly placement: CylinderPlacement; readonly corners: SurfaceQuad; readonly snappedEdges: boolean; readonly lightW: number; readonly lightH: number; readonly lightRgba: Uint8Array; readonly shineRgba: Uint8Array | null; readonly warped: WarpedCylinder | null }
  | { readonly kind: 'warped'; readonly id: number; readonly warped: WarpedCylinder | null }
  | { readonly kind: 'error'; readonly id: number; readonly message: string };

let state: { backdrop: RgbaBuffer; small: RgbaBuffer; artwork: RgbaBuffer; docWidth: number; docHeight: number; isOpaqueRect: boolean } | null = null;
const reply = (msg: SurfaceWorkerReply, transfer: Transferable[] = []) => self.postMessage(msg, { transfer });

self.onmessage = ({ data }: MessageEvent<SurfaceWorkerRequest>) => {
  try {
    if (data.kind === 'init') {
      const { crop: c, isOpaqueRect, rgba: artwork } = trimTransparentArtwork(data.rawArtwork);
      const kx = data.artOrigW / Math.max(1, c.originalWidth), ky = data.artOrigH / Math.max(1, c.originalHeight);
      const crop: SurfaceArtworkCrop = { cropX: c.cropX * kx, cropY: c.cropY * ky, trimmedWidth: c.trimmedWidth * kx, trimmedHeight: c.trimmedHeight * ky, originalWidth: data.artOrigW, originalHeight: data.artOrigH };
      state = { backdrop: data.backdrop, small: data.small, artwork, docWidth: data.docWidth, docHeight: data.docHeight, isOpaqueRect };
      reply({ kind: 'inited', crop, artAspect: crop.trimmedWidth / Math.max(1, crop.trimmedHeight) });
      return;
    }
    if (!state) { reply({ kind: 'error', id: data.id, message: 'Surface worker not ready.' }); return; }
    const { artwork, backdrop, docHeight, docWidth, isOpaqueRect, small } = state;
    if (data.kind === 'pick') {
      const sx = docWidth / small.width, sy = docHeight / small.height, seedA = { x: data.seedDoc.x / sx, y: data.seedDoc.y / sy };
      const hit = detectSurfaceAtPress(small, seedA, artwork.width / Math.max(1, artwork.height), isOpaqueRect);
      const finer = backdrop.width / small.width, mask = new Uint8Array(backdrop.width * backdrop.height);
      for (let y = 0; y < backdrop.height; y += 1) for (let x = 0, row = Math.min(small.height - 1, Math.floor(y / finer)) * small.width; x < backdrop.width; x += 1) mask[y * backdrop.width + x] = hit.mask[row + Math.min(small.width - 1, Math.floor(x / finer))]!;
      const maps = buildSurfaceLightMaps(backdrop, mask, { x: seedA.x * finer, y: seedA.y * finer }, hit.spanPx * finer, { isCylinder: hit.mode === 'cylinder', planarFrameOnly: hit.planarFrameOnly });
      const cornersDoc: SurfaceQuad = [{ x: hit.corners[0].x * sx, y: hit.corners[0].y * sy }, { x: hit.corners[1].x * sx, y: hit.corners[1].y * sy }, { x: hit.corners[2].x * sx, y: hit.corners[2].y * sy }, { x: hit.corners[3].x * sx, y: hit.corners[3].y * sy }];
      const cylDoc = hit.cylinder ? scaleCylinder(hit.cylinder, sx, sy) : null, placement: CylinderPlacement = { cx: 0.5, cy: 0.5, scale: 0.78 };
      const warped = cylDoc ? warpArtworkToCylinder(artwork, cylDoc, placement, docWidth, docHeight, 0) : null;
      const transfer: Transferable[] = [maps.lightRgba.buffer, ...(maps.shineRgba ? [maps.shineRgba.buffer] : []), ...(warped ? [warped.rgba.buffer] : [])];
      reply({ kind: 'picked', id: data.id, mode: hit.mode, cylinder: cylDoc, placement, corners: cornersDoc, snappedEdges: hit.snappedEdges, lightW: maps.width, lightH: maps.height, lightRgba: maps.lightRgba, shineRgba: maps.shineRgba, warped }, transfer);
      return;
    }
    const warped = warpArtworkToCylinder(artwork, data.cylinder, data.placement, docWidth, docHeight, data.fullRes ? 0 : 640);
    reply({ kind: 'warped', id: data.id, warped }, warped ? [warped.rgba.buffer] : []);
  } catch (err) { reply({ kind: 'error', id: 'id' in data ? data.id : 0, message: err instanceof Error ? err.message : 'Surface work failed.' }); }
};
