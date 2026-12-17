/** Bounded baseline and optional progressive (ITU T.81 SOF2) table definitions, checked before handing bytes to the decoder. */
export class JpegTables {
  private readonly quantization = new Set<number>();
  private readonly huffman = new Set<number>();
  private progressiveOnlyHuffman = false;

  defineQuantization(chunk: Buffer): void {
    if (!chunk.length) throw new Error('jpeg-invalid-quantization-table');
    for (let offset = 0; offset < chunk.length; offset += 65) {
      const spec = chunk[offset]!;
      // ITU T.81 Table B.4: 8-bit, nonzero entries and Tq 0..3.
      if (spec > 3 || offset + 65 > chunk.length) throw new Error('jpeg-invalid-quantization-table');
      for (let i = offset + 1; i < offset + 65; i++) {
        if (chunk[i] === 0) throw new Error('jpeg-invalid-quantization-table');
      }
      this.quantization.add(spec);
    }
  }

  defineHuffman(chunk: Buffer, progressive = false): void {
    if (!chunk.length) throw new Error('jpeg-invalid-huffman-table');
    const maxTableId = progressive ? 3 : 1;
    for (let offset = 0; offset < chunk.length;) {
      if (offset + 17 > chunk.length) throw new Error('jpeg-invalid-huffman-table');
      const spec = chunk[offset++]!;
      const tableClass = spec >> 4, tableId = spec & 15;
      if ((tableClass !== 0 && tableClass !== 1) || tableId > maxTableId) throw new Error('jpeg-invalid-huffman-table');
      if (tableId > 1) this.progressiveOnlyHuffman = true;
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
        if (tableClass === 0) {
          if (symbol > 11) throw new Error('jpeg-invalid-huffman-table');
        } else if (progressive) {
          // ITU T.81 Table G.1: progressive AC allows EOB0..EOB14 (0x00..0xe0) and ZRL (0xf0) with size === 0.
          if (size > 10) throw new Error('jpeg-invalid-huffman-table');
          if (size === 0 && symbol !== 0 && symbol !== 0xf0) this.progressiveOnlyHuffman = true;
        } else if (size > 10 || (size === 0 && symbol !== 0 && symbol !== 0xf0)) {
          throw new Error('jpeg-invalid-huffman-table');
        }
      }
      offset += count;
      this.huffman.add(spec);
    }
  }

  hasProgressiveOnlyHuffman(): boolean {
    return this.progressiveOnlyHuffman;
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

  requireProgressiveDcHuffman(dc: number): void {
    if (dc > 3 || !this.huffman.has(dc)) {
      throw new Error('jpeg-invalid-or-missing-huffman-table');
    }
  }

  requireProgressiveAcHuffman(ac: number): void {
    if (ac > 3 || !this.huffman.has(0x10 | ac)) {
      throw new Error('jpeg-invalid-or-missing-huffman-table');
    }
  }
}
