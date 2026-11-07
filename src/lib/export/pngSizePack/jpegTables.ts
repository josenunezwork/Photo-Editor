/** Bounded baseline table definitions, checked before handing bytes to the decoder. */
export class JpegTables {
  private readonly quantization = new Set<number>();
  private readonly huffman = new Set<number>();

  defineQuantization(chunk: Uint8Array): void {
    if (!chunk.length) throw new Error('jpeg-invalid-quantization-table');
    for (let offset = 0; offset < chunk.length; offset += 65) {
      const spec = chunk[offset]!;
      // ITU T.81 Table B.4: baseline uses 8-bit, nonzero entries and Tq 0..3.
      if (spec > 3 || offset + 65 > chunk.length) throw new Error('jpeg-invalid-quantization-table');
      for (let i = offset + 1; i < offset + 65; i++) {
        if (chunk[i] === 0) throw new Error('jpeg-invalid-quantization-table');
      }
      this.quantization.add(spec);
    }
  }

  defineHuffman(chunk: Uint8Array): void {
    if (!chunk.length) throw new Error('jpeg-invalid-huffman-table');
    for (let offset = 0; offset < chunk.length;) {
      if (offset + 17 > chunk.length) throw new Error('jpeg-invalid-huffman-table');
      const spec = chunk[offset++]!;
      if (![0x00, 0x01, 0x10, 0x11].includes(spec)) throw new Error('jpeg-invalid-huffman-table');
      let count = 0, available = 1;
      for (let i = 0; i < 16; i++) {
        const n = chunk[offset + i]!;
        count += n;
        available = available * 2 - n;
        if (available < 0) throw new Error('jpeg-invalid-huffman-table');
      }
      offset += 16;
      if (!count || count > 256 || !available || offset + count > chunk.length) throw new Error('jpeg-invalid-huffman-table');
      for (let i = offset; i < offset + count; i++) {
        const symbol = chunk[i]!;
        const size = symbol & 15;
        if (spec < 0x10 ? symbol > 11 : size > 10 || (size === 0 && symbol !== 0 && symbol !== 0xf0)) {
          throw new Error('jpeg-invalid-huffman-table');
        }
      }
      offset += count;
      this.huffman.add(spec);
    }
  }

  requireQuantization(id: number): void {
    if (!this.quantization.has(id)) throw new Error('jpeg-missing-quantization-table');
  }

  requireHuffman(selectors: number): void {
    const dc = selectors >> 4, ac = selectors & 15;
    if (dc > 1 || ac > 1 || !this.huffman.has(dc) || !this.huffman.has(0x10 | ac)) {
      throw new Error('jpeg-invalid-or-missing-huffman-table');
    }
  }
}
