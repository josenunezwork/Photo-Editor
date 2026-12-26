import type { Point } from '@/model/types';
import type { LineFindResult, PixelBox, Quad4, StrokeExtractionResult, WordStyleReading } from '@/lib/text/changeWords/types';

export type ChangeWordsWorkerRequest =
  | {
      readonly kind: 'find-line';
      readonly requestId: number;
      readonly cropRect: PixelBox;
      readonly click: Point;
      readonly pixels: ArrayBuffer;
    }
  | {
      readonly kind: 'analyze';
      readonly requestId: number;
      readonly cropRect: PixelBox;
      readonly quad: Quad4;
      readonly pixels: ArrayBuffer;
    };

export type ChangeWordsWorkerResponse =
  | {
      readonly kind: 'line-found';
      readonly requestId: number;
      readonly result: LineFindResult;
    }
  | {
      readonly kind: 'analyzed';
      readonly requestId: number;
      readonly stroke: StrokeExtractionResult;
      readonly style: WordStyleReading;
    }
  | {
      readonly kind: 'failed';
      readonly requestId: number;
    };
