import type { Point } from '@/model/types';
import type {
  FontMatches, FontOption, LineFindResult, PixelBox, Quad4, WordAnalysisResult, WordStyleReading,
} from '@/lib/text/changeWords/types';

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
      /** The box was drawn by hand, and may take in more than its words. */
      readonly drawn: boolean;
      readonly pixels: ArrayBuffer;
    }
  | {
      readonly kind: 'fonts';
      readonly requestId: number;
      readonly style: WordStyleReading;
      readonly options: readonly FontOption[];
    };

export type ChangeWordsWorkerResponse =
  | ({ readonly kind: 'line-found'; readonly requestId: number; readonly result: LineFindResult })
  | ({ readonly kind: 'analyzed'; readonly requestId: number } & WordAnalysisResult)
  | ({ readonly kind: 'fonts-ranked'; readonly requestId: number; readonly matches: FontMatches })
  | ({ readonly kind: 'failed'; readonly requestId: number });
