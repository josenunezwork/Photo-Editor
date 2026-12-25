import type { RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { SelectionBounds } from '@/model/Selection';
import type { SelectCriterion } from '@/model/ToolValueTypes';
import type { ColorSampleReference } from './colorSamples';
import type { SelectByColorReference, WandSelectOptions } from './fuzzy';

export interface WandSelectJobIdentity {
  readonly requestId: number;
  readonly generation: number;
  readonly documentId: string;
  readonly revision: number;
}

export interface WandSelectSourceUpload {
  readonly sourceKey: string;
  readonly width: number;
  readonly height: number;
  readonly pixels: ArrayBuffer;
}

export interface WandSelectLayerToDocumentSpec {
  readonly layer: RasterLayerGeometry;
  readonly documentWidth: number;
  readonly documentHeight: number;
}

export type WandSelectWorkerOperation =
  | {
      readonly kind: 'wand';
      readonly x: number;
      readonly y: number;
      readonly options: WandSelectOptions;
      readonly layerToDocument: WandSelectLayerToDocumentSpec | null;
      readonly featherRadius: number;
      readonly buildBlockSummary: boolean;
    }
  | {
      readonly kind: 'color-range';
      readonly reference: SelectByColorReference;
      readonly samples?: readonly ColorSampleReference[];
      readonly antialias: boolean;
      readonly criterion: SelectCriterion;
      readonly threshold: number;
      readonly featherRadius: number;
      readonly buildBlockSummary: boolean;
    };

export interface WandSelectWorkerRequest {
  readonly kind: 'run';
  readonly identity: WandSelectJobIdentity;
  readonly sourceKey: string;
  readonly uploadSource: WandSelectSourceUpload | null;
  readonly operation: WandSelectWorkerOperation;
}

export interface WandSelectWorkerTimings {
  readonly fillMs: number;
  readonly transformMs: number;
  readonly featherMs: number;
  readonly summaryMs: number;
  readonly totalMs: number;
}

export type WandSelectWorkerFailureReason =
  | 'bad-request'
  | 'missing-source'
  | 'kernel-threw';

export type WandSelectWorkerResponse =
  | {
      readonly kind: 'ok';
      readonly identity: WandSelectJobIdentity;
      readonly width: number;
      readonly height: number;
      readonly feather: number;
      readonly bounds: SelectionBounds | null;
      readonly maskBuffer: ArrayBuffer;
      readonly blockSummary: {
        readonly cols: number;
        readonly rows: number;
        readonly statesBuffer: ArrayBuffer;
      } | null;
      readonly timings: WandSelectWorkerTimings;
    }
  | {
      readonly kind: 'failed';
      readonly identity: WandSelectJobIdentity;
      readonly reason: WandSelectWorkerFailureReason;
    };
