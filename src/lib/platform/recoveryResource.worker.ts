import {
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
} from './recoveryResourceCodec';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';

interface WorkerGlobalScopeLike {
  onmessage: ((event: MessageEvent<RecoveryResourceWorkerRequest>) => void) | null;
  postMessage: (message: RecoveryResourceWorkerResponse, transfer?: Transferable[]) => void;
}

const workerScope = self as unknown as WorkerGlobalScopeLike;

workerScope.onmessage = (event: MessageEvent<RecoveryResourceWorkerRequest>): void => {
  const message = event.data;
  try {
    if (message.type === 'encode') {
      const pixels = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
      const encoded = encodeRecoveryPixelResource({
        kind: message.kind,
        width: message.width,
        height: message.height,
        pixels,
        knownHashes: message.knownHashes.length > 0 ? new Set(message.knownHashes) : undefined,
      });
      const buffer = encoded.compressed ? (encoded.compressed.buffer as ArrayBuffer) : null;
      const response: RecoveryResourceWorkerResponse = {
        type: 'encoded',
        requestId: message.requestId,
        contentHash: encoded.contentHash,
        format: encoded.format,
        ...(encoded.recordVersion !== undefined ? { recordVersion: encoded.recordVersion } : {}),
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        alreadyStored: encoded.alreadyStored,
        compression: encoded.compression,
        byteLength: encoded.byteLength,
        compressedChecksum: encoded.compressedChecksum,
        buffer,
      };
      workerScope.postMessage(response, buffer ? [buffer] : []);
      return;
    }

    const compressed = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
    const decoded = decodeRecoveryPixelResource({
      contentHash: message.contentHash,
      format: message.format,
      recordVersion: message.recordVersion,
      width: message.width,
      height: message.height,
      rawByteLength: message.rawByteLength,
      compression: message.compression,
      compressedChecksum: message.compressedChecksum,
      compressed,
    });
    if (!decoded) {
      workerScope.postMessage({
        type: 'decoded',
        requestId: message.requestId,
        ok: false,
      });
      return;
    }
    if (message.verifyOnly) {
      workerScope.postMessage({
        type: 'decoded',
        requestId: message.requestId,
        ok: true,
      });
      return;
    }
    const rawBuffer = decoded.data.buffer as ArrayBuffer;
    workerScope.postMessage(
      {
        type: 'decoded',
        requestId: message.requestId,
        ok: true,
        format: decoded.format,
        width: decoded.width,
        height: decoded.height,
        buffer: rawBuffer,
        byteLength: decoded.data.byteLength,
        byteOffset: decoded.data.byteOffset,
      },
      [rawBuffer],
    );
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      requestId: message.requestId,
      message: error instanceof Error ? error.message : 'Recovery resource worker failed.',
    });
  }
};
