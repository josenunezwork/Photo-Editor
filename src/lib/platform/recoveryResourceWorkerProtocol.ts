import type {
  RECOVERY_RESOURCE_RECORD_VERSION,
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
      /** The stored row's version, passed through so the worker's codec refuses an unknown one. */
      readonly recordVersion?: number;
      readonly width: number;
      readonly height: number;
      readonly rawByteLength: number;
      readonly compression: RecoveryPixelResourceCompression;
      readonly compressedChecksum?: number;
      readonly buffer: ArrayBuffer;
      readonly byteOffset: number;
      readonly byteLength: number;
      /** When true, verify content integrity only and omit transferring decoded pixels back. */
      readonly verifyOnly?: boolean;
    };

export type RecoveryResourceWorkerResponse =
  | {
      readonly type: 'encoded';
      readonly requestId: number;
      readonly contentHash: string;
      readonly format: RecoveryPixelResourceFormat;
      /** Set on deep (`rgba16f-half`) records only, as the codec returns it. */
      readonly recordVersion?: typeof RECOVERY_RESOURCE_RECORD_VERSION;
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
