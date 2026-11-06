import jpeg from 'jpeg-js';

export function photo(): Buffer {
  const width = 19, height = 11, data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    data[i] = x * 11; data[i + 1] = y * 21; data[i + 2] = (x + y) * 7; data[i + 3] = 255;
  }
  return jpeg.encode({ width, height, data }, 92).data;
}
export function segment(marker: number, payload: Buffer): Buffer {
  const header = Buffer.from([255, marker, 0, 0]); header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}
export function prepend(bytes: Buffer, ...segments: Buffer[]): Buffer {
  return Buffer.concat([bytes.subarray(0, 2), ...segments, bytes.subarray(2)]);
}
export function exif(orientation: number, little = true): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write(little ? 'II' : 'MM', 0, 'ascii');
  const u16 = (value: number, at: number) => little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) => little ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at);
  u16(42, 2); u32(8, 4); u16(1, 8); u16(0x112, 10); u16(3, 12); u32(1, 14); u16(orientation, 18);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff]));
}
export function removeJfif(bytes: Buffer): Buffer {
  if (bytes[3] !== 0xe0) throw new Error('fixture-jfif-required');
  return Buffer.concat([bytes.subarray(0, 2), bytes.subarray(4 + bytes.readUInt16BE(4))]);
}

export function srgbExif(): Buffer {
  const tiff = Buffer.alloc(134);
  tiff.write('II'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  const directory = (offset: number, tags: { id: number; type: number; count: number; value: number | Buffer }[]) => {
    tiff.writeUInt16LE(tags.length, offset);
    for (const [i, tag] of tags.entries()) {
      const at = offset + 2 + i * 12;
      tiff.writeUInt16LE(tag.id, at); tiff.writeUInt16LE(tag.type, at + 2); tiff.writeUInt32LE(tag.count, at + 4);
      if (typeof tag.value === 'number') tiff.writeUInt32LE(tag.value, at + 8); else tag.value.copy(tiff, at + 8);
    }
  };
  directory(8, [{ id: 0x112, type: 3, count: 1, value: 6 }, { id: 0x213, type: 3, count: 1, value: 1 }, { id: 0x8769, type: 4, count: 1, value: 50 }]);
  directory(50, [{ id: 0x9000, type: 7, count: 4, value: Buffer.from('0220') }, { id: 0x9101, type: 7, count: 4, value: Buffer.from([1, 2, 3, 0]) },
    { id: 0xa001, type: 3, count: 1, value: 1 }, { id: 0xa005, type: 4, count: 1, value: 104 }]);
  directory(104, [{ id: 1, type: 2, count: 4, value: Buffer.from('R98\0') }, { id: 2, type: 7, count: 4, value: Buffer.from('0100') }]);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff]));
}

export function privateExif(kind: 'gps' | 'exif', tag: number, type: number, value: Buffer): Buffer {
  const tiff = Buffer.alloc(44);
  tiff.write('II'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); tiff.writeUInt16LE(kind === 'gps' ? 0x8825 : 0x8769, 10);
  tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(tag, 28); tiff.writeUInt16LE(type, 30);
  tiff.writeUInt32LE(type === 4 ? 1 : value.length, 32); value.copy(tiff, 36);
  return segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), tiff]));
}
