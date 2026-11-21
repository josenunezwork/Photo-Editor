import { cropRgba, type RgbaImage } from './imageIo';
import type { EvalBox, EvalTaskDefinition } from './types';

export interface PreservationCropLocation {
  readonly label: string;
  readonly source: EvalBox;
  readonly result: EvalBox;
}

export function selectPreservationCrops(task: EvalTaskDefinition, source: RgbaImage, result: RgbaImage) {
  return (task.preservationCrops ?? []).map(({ label, x, y, width, height }) => {
    if (x + width > source.width || y + height > source.height) {
      throw new Error(`Task ${task.id}: preservation crop "${label}" is outside the ${source.width} × ${source.height} source.`);
    }
    const sourceBox = { x, y, width, height };
    // Map both edges to the result's grid so each crop keeps its own original pixels.
    const resultX = Math.floor(x * result.width / source.width);
    const resultY = Math.floor(y * result.height / source.height);
    const resultBox = {
      x: resultX,
      y: resultY,
      width: Math.ceil((x + width) * result.width / source.width) - resultX,
      height: Math.ceil((y + height) * result.height / source.height) - resultY,
    };
    const location: PreservationCropLocation = { label, source: sourceBox, result: resultBox };
    return { location, source: cropRgba(source, sourceBox), result: cropRgba(result, resultBox) };
  });
}
