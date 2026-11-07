import { checkPdf } from './pdf';
import { decodedOutput } from '../../graphicsPack/render';
import { CAPS, SIZES, requireThat, sha256 } from './contract';
import type { ReleaseFile } from '../types';

function checkedBytes(bytes: Buffer, file: ReleaseFile): void {
  requireThat(bytes.length === file.bytes && sha256(bytes) === file.sha256, 'approved-artifact-bytes-mismatch');
}

export function checkArtifact(bytes: Buffer, file: ReleaseFile, pages: number): void {
  checkedBytes(bytes, file);
  if (file.kind === 'channel') {
    requireThat(file.channel && bytes.length <= CAPS.png, 'channel-byte-cap');
    decodedOutput(bytes, { id: file.channel, ...SIZES[file.channel], background: 'white' });
  } else {
    requireThat(bytes.length <= CAPS.pdf, 'pdf-byte-cap');
    checkPdf(bytes, pages);
  }
}

/** One adjacent reuse operation; full decoded output remains private and is released after staging. */
export function openArtifactCapsule() {
  let closed = false;
  let proof: { sha: string; length: number; channel: NonNullable<ReleaseFile['channel']>; path: string; rowId: string | undefined; pixels: Buffer } | undefined;
  function verify(bytes: Buffer, file: ReleaseFile): void {
    requireThat(!closed, 'artifact-capsule-closed');
    checkedBytes(bytes, file);
    requireThat(file.kind === 'channel' && file.channel && bytes.length <= CAPS.png, 'channel-byte-cap');
    requireThat(proof && proof.sha === file.sha256 && proof.length === bytes.length && proof.channel === file.channel
      && proof.path === file.path && proof.rowId === file.rowId, 'artifact-capsule-mismatch');
  }
  return Object.freeze({
    admit(bytes: Buffer, file: ReleaseFile): void {
      requireThat(!closed, 'artifact-capsule-closed');
      proof = undefined; checkedBytes(bytes, file);
      requireThat(file.kind === 'channel' && file.channel && bytes.length <= CAPS.png, 'channel-byte-cap');
      const pixels = decodedOutput(bytes, { id: file.channel, ...SIZES[file.channel], background: 'white' });
      proof = { sha: file.sha256, length: bytes.length, channel: file.channel, path: file.path, rowId: file.rowId, pixels };
    },
    verify,
    copyWell(bytes: Buffer, file: ReleaseFile, well: { x: number; y: number; width: number; height: number }): Buffer {
      verify(bytes, file);
      const size = SIZES[file.channel!];
      requireThat(Number.isSafeInteger(well.x) && Number.isSafeInteger(well.y) && Number.isSafeInteger(well.width) && Number.isSafeInteger(well.height)
        && well.x >= 0 && well.y >= 0 && well.width > 0 && well.height > 0
        && well.x + well.width <= size.width && well.y + well.height <= size.height, 'artifact-well-bounds');
      const result = Buffer.allocUnsafe(well.width * well.height * 4);
      for (let y = 0; y < well.height; y++) {
        const start = ((well.y + y) * size.width + well.x) * 4;
        proof!.pixels.copy(result, y * well.width * 4, start, start + well.width * 4);
      }
      return result;
    },
    close(): void { closed = true; proof = undefined; },
  });
}
export type ArtifactCapsule = ReturnType<typeof openArtifactCapsule>;
