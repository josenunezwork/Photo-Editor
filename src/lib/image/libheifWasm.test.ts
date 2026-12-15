/** What a HEIC open does when the decoder itself cannot be downloaded, as on a first open offline. */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openDecodeFailureMessage, openDecodeReason } from '@/ui/canvas/hooks/openImportCopy';

const heic = () => new Uint8Array(readFileSync('tests/fixtures/formats/heic.heic'));

describe('a HEIC decoder that cannot be downloaded', () => {
  afterEach(() => {
    vi.doUnmock('./libheifWasm');
    vi.resetModules();
  });

  it('says a one-time download is needed, never that the photo is damaged, and works on the next try', async () => {
    const real = await vi.importActual<typeof import('./libheifWasm')>('./libheifWasm');
    let online = false;
    vi.resetModules();
    vi.doMock('./libheifWasm', () => ({ default: () => online ? real.default() : Promise.reject(new Error('libheif.wasm: HTTP 503')) }));
    const { decodeHeic, ForeignImageDecodeError } = await import('./foreignImageDecode');

    const failure: unknown = await decodeHeic(heic()).catch((error: unknown) => error);
    expect(failure).toMatchObject({ name: 'HeicDecoderUnavailableError', cause: { message: 'libheif.wasm: HTTP 503' } });
    expect(failure).not.toBeInstanceOf(ForeignImageDecodeError);
    const reason = openDecodeReason(failure, 'IMG_1.heic');
    expect(reason).toBe('heic-download');
    expect(openDecodeFailureMessage(reason!, 'IMG_1.heic')).toContain('Check your internet connection');

    online = true;
    expect(await decodeHeic(heic())).toMatchObject({ width: 64, height: 48 });
  });

  it('does not blame the connection when the decoder arrives but will not start', async () => {
    vi.resetModules();
    vi.doMock('./libheifWasm', () => ({ default: () => Promise.resolve(() => { throw new WebAssembly.CompileError('unsupported'); }) }));
    const { decodeHeic } = await import('./foreignImageDecode');
    const failure: unknown = await decodeHeic(heic()).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(WebAssembly.CompileError);
    expect(openDecodeReason(failure, 'IMG_1.heic')).toBeNull();
  });
});
