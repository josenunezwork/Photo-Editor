export const OPENAI_AUTOMATION_VISION_GRID_COLUMNS = 6;
export const OPENAI_AUTOMATION_VISION_GRID_ROWS = 6;

export interface OpenAiAutomationVisionGridCell {
  column: number;
  id: string;
  normalized: { height: number; width: number; x: number; y: number };
  row: number;
}

export interface OpenAiAutomationVisionGrid {
  cells: OpenAiAutomationVisionGridCell[];
  columns: number;
  /** Coordinates apply only to this request's annotated planning-image derivative. */
  coordinateSystem: 'normalized-planning-image-v1';
  height: number;
  rows: number;
  width: number;
}

/** The intentionally compact grid context sent alongside its painted image. */
export interface OpenAiAutomationVisionGridProviderMetadata {
  columns: number;
  coordinateSystem: OpenAiAutomationVisionGrid['coordinateSystem'];
  height: number;
  labelRange: 'A1-F6';
  rows: number;
  transferableCoordinates: false;
  width: number;
}

export interface AnnotateOpenAiAutomationVisionGridOptions {
  dataUrl: string;
  documentRef?: Document;
  height: number;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  quality?: number;
  width: number;
}

export interface AnnotatedOpenAiAutomationVisionGrid {
  dataUrl: string;
  visionGrid: OpenAiAutomationVisionGrid;
}

function columnLabel(column: number): string {
  return String.fromCharCode('A'.charCodeAt(0) + column);
}

export function createOpenAiAutomationVisionGrid(width: number, height: number): OpenAiAutomationVisionGrid {
  const cells: OpenAiAutomationVisionGridCell[] = [];

  for (let row = 0; row < OPENAI_AUTOMATION_VISION_GRID_ROWS; row += 1) {
    for (let column = 0; column < OPENAI_AUTOMATION_VISION_GRID_COLUMNS; column += 1) {
      cells.push({
        column,
        id: columnLabel(column) + (row + 1).toString(),
        normalized: {
          height: 1 / OPENAI_AUTOMATION_VISION_GRID_ROWS,
          width: 1 / OPENAI_AUTOMATION_VISION_GRID_COLUMNS,
          x: column / OPENAI_AUTOMATION_VISION_GRID_COLUMNS,
          y: row / OPENAI_AUTOMATION_VISION_GRID_ROWS,
        },
        row,
      });
    }
  }

  return {
    cells,
    columns: OPENAI_AUTOMATION_VISION_GRID_COLUMNS,
    coordinateSystem: 'normalized-planning-image-v1',
    height,
    rows: OPENAI_AUTOMATION_VISION_GRID_ROWS,
    width,
  };
}

/**
 * Keep the visual grid's cell geometry local. The provider only needs the
 * painted A1-F6 labels, image dimensions, and an explicit non-transferability
 * boundary to reason about the image.
 */
export function openAiAutomationVisionGridProviderMetadata(
  grid: OpenAiAutomationVisionGrid,
): OpenAiAutomationVisionGridProviderMetadata {
  return {
    columns: grid.columns,
    coordinateSystem: grid.coordinateSystem,
    height: grid.height,
    labelRange: 'A1-F6',
    rows: grid.rows,
    transferableCoordinates: false,
    width: grid.width,
  };
}

function loadImage(documentRef: Document, dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = documentRef.createElement('img');
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the automation snapshot.'));
    image.src = dataUrl;
  });
}

export async function annotateOpenAiAutomationVisionGrid(
  options: AnnotateOpenAiAutomationVisionGridOptions,
): Promise<AnnotatedOpenAiAutomationVisionGrid | null> {
  const documentRef = options.documentRef ?? (typeof document === 'undefined' ? undefined : document);

  if (!documentRef || options.width <= 0 || options.height <= 0 || options.dataUrl.length === 0) {
    return null;
  }

  try {
    const image = await loadImage(documentRef, options.dataUrl);
    const canvas = documentRef.createElement('canvas');
    canvas.width = options.width;
    canvas.height = options.height;
    const context = canvas.getContext('2d');

    if (!context) {
      return null;
    }

    context.drawImage(image, 0, 0, options.width, options.height);
    const cellWidth = options.width / OPENAI_AUTOMATION_VISION_GRID_COLUMNS;
    const cellHeight = options.height / OPENAI_AUTOMATION_VISION_GRID_ROWS;
    const fontSize = Math.max(10, Math.round(Math.min(cellWidth, cellHeight) * 0.16));
    context.lineWidth = Math.max(1, Math.round(Math.min(options.width, options.height) / 600));
    context.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    context.fillStyle = 'rgba(8, 12, 20, 0.72)';
    context.font = '600 ' + fontSize.toString() + 'px system-ui, sans-serif';
    context.textBaseline = 'top';

    for (let column = 0; column <= OPENAI_AUTOMATION_VISION_GRID_COLUMNS; column += 1) {
      const x = Math.round(column * cellWidth);
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, options.height);
      context.stroke();
    }

    for (let row = 0; row <= OPENAI_AUTOMATION_VISION_GRID_ROWS; row += 1) {
      const y = Math.round(row * cellHeight);
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(options.width, y);
      context.stroke();
    }

    for (let row = 0; row < OPENAI_AUTOMATION_VISION_GRID_ROWS; row += 1) {
      for (let column = 0; column < OPENAI_AUTOMATION_VISION_GRID_COLUMNS; column += 1) {
        const label = columnLabel(column) + (row + 1).toString();
        const x = Math.round(column * cellWidth) + 4;
        const y = Math.round(row * cellHeight) + 3;
        const labelWidth = Math.ceil(context.measureText(label).width) + 8;
        context.fillRect(x - 2, y - 1, labelWidth, fontSize + 4);
        context.fillStyle = 'rgba(255, 255, 255, 0.96)';
        context.fillText(label, x + 2, y + 1);
        context.fillStyle = 'rgba(8, 12, 20, 0.72)';
      }
    }

    return {
      // JPEG/WebP keep low-resolution photographic planning inputs small.
      // The grid is drawn before encoding, so any returned format remains a
      // truthful visual coordinate aid rather than metadata-only decoration.
      dataUrl: canvas.toDataURL(options.mimeType ?? 'image/png', options.quality),
      visionGrid: createOpenAiAutomationVisionGrid(options.width, options.height),
    };
  } catch {
    return null;
  }
}
