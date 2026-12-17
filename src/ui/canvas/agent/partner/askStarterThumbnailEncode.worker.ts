/**
 * Encodes one Ask look thumbnail off the main thread. Same types and quality as the main-thread path in
 * `askStarterThumbnails.ts`: opaque pixels become JPEG 0.88, anything with alpha becomes PNG, returned as a data URL.
 */
export interface AskThumbnailEncodeRequest {
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
  readonly opaque: boolean;
}

export interface AskThumbnailEncodeResponse {
  readonly id: number;
  readonly url: string | null;
}

interface WorkerScopeLike {
  onmessage: ((event: MessageEvent<AskThumbnailEncodeRequest>) => void) | null;
  postMessage: (message: AskThumbnailEncodeResponse) => void;
}

function blobToDataUrl(blob: Blob): Promise<string | null> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

export async function encodeAskThumbnailRequest(request: AskThumbnailEncodeRequest): Promise<AskThumbnailEncodeResponse> {
  try {
    const canvas = new OffscreenCanvas(request.width, request.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return { id: request.id, url: null };
    ctx.putImageData(new ImageData(new Uint8ClampedArray(request.buffer), request.width, request.height), 0, 0);
    const blob = request.opaque
      ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 })
      : await canvas.convertToBlob({ type: 'image/png' });
    return { id: request.id, url: await blobToDataUrl(blob) };
  } catch {
    return { id: request.id, url: null };
  }
}

if (typeof self !== 'undefined' && typeof (self as { document?: unknown }).document === 'undefined') {
  const scope = self as unknown as WorkerScopeLike;
  scope.onmessage = event => {
    void encodeAskThumbnailRequest(event.data).then(response => scope.postMessage(response));
  };
}
