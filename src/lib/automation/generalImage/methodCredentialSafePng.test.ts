import { crc32 } from 'node:zlib';
import { zlibSync } from 'fflate';
import { expect, it } from 'vitest';
import { inspectCredentialSafePlainPngBase64 } from './methodCredentialSafePng';

/** A one-row RGBA PNG whose pixels are stored uncompressed, so its bytes hold `pixels` as written. */
function storedPng(pixels: string): string {
  const row = Buffer.from(pixels, 'latin1');
  const chunk = (type: string, data: Uint8Array) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const length = Buffer.alloc(4), check = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    check.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, check]);
  };
  const header = Buffer.from([0, 0, 0, row.length / 4, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', zlibSync(Buffer.concat([Buffer.from([0]), row]), { level: 0 })), chunk('IEND', new Uint8Array())]).toString('base64');
}

it('admits a plain logo and refuses one whose bytes carry a sign-in token', () => {
  expect(inspectCredentialSafePlainPngBase64(storedPng('Painter abcdefgh'))).toMatchObject({ width: 4, height: 1 });
  expect(inspectCredentialSafePlainPngBase64(storedPng('Bearer abcdefghi'))).toBeNull();
});
