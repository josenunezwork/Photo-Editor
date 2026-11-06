import { checkPdf } from './pdf';
import { decodedOutput } from '../../graphicsPack/render';
import { CAPS, SIZES, requireThat, sha256 } from './contract';
import type { ReleaseFile } from '../types';

export function checkArtifact(bytes: Buffer, file: ReleaseFile, pages: number): void {
  requireThat(bytes.length === file.bytes && sha256(bytes) === file.sha256, 'approved-artifact-bytes-mismatch');
  if (file.kind === 'channel') {
    requireThat(file.channel && bytes.length <= CAPS.png, 'channel-byte-cap');
    decodedOutput(bytes, { id: file.channel, ...SIZES[file.channel], background: 'white' });
  } else {
    requireThat(bytes.length <= CAPS.pdf, 'pdf-byte-cap');
    checkPdf(bytes, pages);
  }
}
