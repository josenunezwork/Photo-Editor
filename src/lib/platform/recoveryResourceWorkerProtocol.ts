import type {
  RecoveryPixelEncodeInputKind,
  RecoveryPixelResourceCompression,
  RecoveryPixelResourceFormat,
} from './recoveryResourceHash';

export type RecoveryResourceWorkerRequest =
  | {
      readonly type: 'encode';
      readonly requestId: number;
      readonly kind: RecoveryPixelEncodeInputKind;
      readonly width: number;
      readonly height: number;
      readonly buffer: ArrayBuffer;
      readonly byteOffset: number;
      readonly byteLength: number;
      readonly knownHashes: readonly string[];
    }
  | {
      readonly type: 'decode';
      readonly requestId: number;
      readonly contentHash: string;
      readonly format: RecoveryPixelResourceFormat;
      readonly width: number;
      readonly height: number;
      readonly rawByteLength: number;
      readonly compression: RecoveryPixelResourceCompression;
      readonly compressedChecksum?: number;
      readonly buffer: ArrayBuffer;
      readonly byteOffset: number;
      readonly byteLength: number;
    };

export type RecoveryResourceWorkerResponse =
  | {
      readonly type: 'encoded';
      readonly requestId: number;
      readonly contentHash: string;
      readonly format: RecoveryPixelResourceFormat;
      readonly width: number;
      readonly height: number;
      readonly rawByteLength: number;
      readonly alreadyStored: boolean;
      readonly compression: RecoveryPixelResourceCompression;
      readonly byteLength: number;
      readonly compressedChecksum: number;
      readonly buffer: ArrayBuffer | null;
    }
  | {
      readonly type: 'decoded';
      readonly requestId: number;
      readonly ok: boolean;
      readonly format?: RecoveryPixelResourceFormat;
      readonly width?: number;
      readonly height?: number;
      readonly buffer?: ArrayBuffer;
      /** Length of the decoded raster inside `buffer` (the buffer may be longer when it could not be trimmed). */
      readonly byteLength?: number;
      readonly byteOffset?: number;
    }
  | {
      readonly type: 'error';
      readonly requestId: number;
      readonly message: string;
    };
