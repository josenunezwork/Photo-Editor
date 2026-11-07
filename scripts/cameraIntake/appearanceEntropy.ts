import { refuse } from './contract';

export interface FrameComponent { id: number; h: number; v: number; q: number }
export interface Frame { width: number; height: number; progressive: boolean; components: FrameComponent[] }
interface Component extends FrameComponent { cols: number; rows: number; stride: number; nonzero: Uint8Array; planes: Int8Array }
interface Huffman { min: number[]; max: number[]; base: number[]; values: Buffer }

/** Entropy-only T.81 validation: no inverse transform or pixel generation. No restart recovery. */
export class EntropyGuard {
  private frame: Frame | null = null;
  private components: Component[] = [];
  private readonly quant = new Set<number>();
  private readonly huffman = new Map<number, Huffman>();
  private scans = 0;
  private work = 0;
  private mcusX = 0;
  private mcusY = 0;
  private readonly started = performance.now();
  private tick(n = 1): void {
    this.work += n;
    if (this.work > 600_000_000 || performance.now() - this.started > 30_000) refuse('entropy-work-limit');
  }
  defineFrame(chunk: Buffer, progressive: boolean): Frame {
    if (this.frame || chunk.length !== 15 || chunk[0] !== 8 || chunk[5] !== 3) refuse('jpeg-frame-unsupported');
    const width = chunk.readUInt16BE(3), height = chunk.readUInt16BE(1);
    if (!width || !height || width > 8192 || height > 8192 || width * height > 16_000_000) refuse('jpeg-pixel-limit');
    const components: FrameComponent[] = [];
    for (let i = 0; i < 3; i++) {
      const at = 6 + 3 * i, id = chunk[at]!, h = chunk[at + 1]! >> 4, v = chunk[at + 1]! & 15, q = chunk[at + 2]!;
      if (id !== i + 1 || q > 3 || (i ? h !== 1 || v !== 1 : ![1, 2].includes(h) || ![1, 2].includes(v))) refuse('jpeg-sampling-or-colour-unsupported');
      components.push({ id, h, v, q });
    }
    const maxH = components[0]!.h, maxV = components[0]!.v;
    this.mcusX = Math.ceil(width / (8 * maxH)); this.mcusY = Math.ceil(height / (8 * maxV));
    this.components = components.map(c => ({ ...c, cols: Math.ceil(width * c.h / (8 * maxH)), rows: Math.ceil(height * c.v / (8 * maxV)),
      stride: this.mcusX * c.h, nonzero: new Uint8Array(this.mcusX * c.h * this.mcusY * c.v * 64), planes: new Int8Array(64).fill(-1) }));
    this.frame = { width, height, progressive, components };
    return this.frame;
  }
  defineQuant(chunk: Buffer): void {
    if (this.scans || !chunk.length || chunk.length % 65) refuse('jpeg-quantization-unsupported');
    for (let at = 0; at < chunk.length; at += 65) {
      const id = chunk[at]!;
      if (id > 3 || this.quant.has(id) || chunk.subarray(at + 1, at + 65).includes(0)) refuse('jpeg-quantization-invalid');
      this.quant.add(id);
    }
  }
  defineHuffman(chunk: Buffer): void {
    if (!chunk.length) refuse('jpeg-huffman-invalid');
    const defined = new Set<number>();
    for (let at = 0; at < chunk.length;) {
      if (at + 17 > chunk.length) refuse('jpeg-huffman-invalid');
      const spec = chunk[at++]!;
      if (spec > 0x13 || (spec & 15) > 3 || defined.has(spec)) refuse('jpeg-huffman-invalid');
      defined.add(spec);
      const counts = chunk.subarray(at, at + 16); at += 16;
      let count = 0, code = 0;
      const min: number[] = [], max: number[] = [], base: number[] = [];
      for (let size = 1; size <= 16; size++) {
        const n = counts[size - 1]!;
        min[size] = code; max[size] = n ? code + n - 1 : -1; base[size] = count;
        code += n; count += n;
        // All-one words are reserved for padding; a complete tree is not a JPEG table.
        if (code >= 2 ** size) refuse('jpeg-huffman-oversubscribed-or-padding-code');
        code *= 2;
      }
      if (!count || count > 256 || at + count > chunk.length) refuse('jpeg-huffman-invalid');
      const values = chunk.subarray(at, at + count), symbols = new Set<number>();
      for (const s of values) {
        if (symbols.has(s) || (spec < 16 ? s > 11 : (s & 15) > 10)) refuse('jpeg-huffman-symbol-invalid');
        symbols.add(s);
      }
      this.huffman.set(spec, { min, max, base, values }); at += count;
    }
  }
  scan(chunk: Buffer, data: Buffer): void {
    const frame = this.frame;
    if (!frame || ++this.scans > 64 || chunk.length < 6 || chunk.length !== 4 + 2 * chunk[0]!) refuse('jpeg-scan-invalid');
    const n = chunk[0]!, ss = chunk[1 + 2 * n]!, se = chunk[2 + 2 * n]!, ah = chunk[3 + 2 * n]! >> 4, al = chunk[3 + 2 * n]! & 15;
    if (n < 1 || n > 3 || ah > 13 || al > 13) refuse('jpeg-scan-invalid');
    if (frame.progressive ? (ss === 0 ? se !== 0 : n !== 1 || ss > se || se > 63) || (ah !== 0 && al !== ah - 1)
      : n !== 3 || ss !== 0 || se !== 63 || ah !== 0 || al !== 0 || this.scans !== 1) refuse('jpeg-scan-order-invalid');
    const selected: { c: Component; dc: number; ac: number }[] = [], seen = new Set<number>();
    for (let i = 0; i < n; i++) {
      const id = chunk[1 + i * 2]!, table = chunk[2 + i * 2]!, c = this.components.find(c => c.id === id);
      if (!c || seen.has(id) || (table >> 4) > 3 || (table & 15) > 3 || !this.quant.has(c.q)) refuse('jpeg-scan-components-invalid');
      seen.add(id);
      // T.81 B.2.3/G.1 uses Td for DC-first, Ta for AC, and neither for DC refinement; unused nibbles still obey 0–3.
      if (frame.progressive && ss > 0 && c.planes[0] === -1) refuse('jpeg-scan-selectors-invalid');
      for (let k = ss; k <= se; k++) if (ah === 0 ? c.planes[k] !== -1 : c.planes[k] !== ah) refuse('jpeg-scan-refinement-invalid');
      selected.push({ c, dc: table >> 4, ac: 16 | (table & 15) });
    }
    let pos = 0, remaining = 0, byte = 0, eob = 0, bits = 0;
    const bit = (): number => {
      if (++bits % 65536 === 0) this.tick(65536);
      if (!remaining) {
        if (pos >= data.length) refuse('jpeg-entropy-truncated');
        byte = data[pos++]!;
        if (byte === 255 && data[pos++] !== 0) refuse('jpeg-entropy-stuffing-invalid');
        remaining = 8;
      }
      return (byte >> --remaining) & 1;
    };
    const receive = (count: number): number => { let v = 0; for (let i = 0; i < count; i++) v = v * 2 + bit(); return v; };
    const symbol = (id: number): number => {
      const t = this.huffman.get(id); if (!t) refuse('jpeg-huffman-missing');
      let code = 0;
      for (let size = 1; size <= 16; size++) {
        code = code * 2 + bit();
        if (code >= t.min[size]! && code <= t.max[size]!) return t.values[t.base[size]! + code - t.min[size]!]!;
      }
      return refuse('jpeg-entropy-code-invalid');
    };
    const block = (c: Component, index: number, dc: number, ac: number): void => {
      const base = index * 64, nz = c.nonzero;
      this.tick(se - ss + 1);
      if (ss === 0) {
        if (ah) bit();
        else { const size = symbol(dc); receive(size); }
        if (frame.progressive) return;
      }
      let k = Math.max(1, ss);
      if (!ah) {
        if (eob) { eob--; return; }
        while (k <= se) {
          const rs = symbol(ac), r = rs >> 4, size = rs & 15;
          if (!size) {
            if (r === 15) { if (k + 16 > se + 1) refuse('jpeg-ac-run-overflow'); k += 16; }
            else {
              if (!frame.progressive && r !== 0) refuse('jpeg-baseline-eob-invalid');
              eob = (1 << r) + receive(r) - 1; break;
            }
          } else {
            k += r;
            if (k > se) refuse('jpeg-ac-run-overflow');
            receive(size); nz[base + k++] = 1;
          }
        }
        return;
      }
      if (!eob) {
        while (k <= se) {
          const rs = symbol(ac), size = rs & 15;
          let zeros = rs >> 4;
          if (size > 1) refuse('jpeg-refinement-symbol-invalid');
          if (!size && zeros !== 15) { eob = (1 << zeros) + receive(zeros); break; }
          if (size) bit(); else zeros = 16;
          let inserted = false;
          while (k <= se) {
            if (nz[base + k]) { bit(); k++; }
            else if (zeros) { zeros--; k++; if (!size && zeros === 0) break; }
            else { nz[base + k++] = 1; inserted = true; break; }
          }
          if (zeros || (size && !inserted)) refuse('jpeg-refinement-run-overflow');
        }
      }
      if (eob) {
        for (; k <= se; k++) if (nz[base + k]) bit();
        eob--;
      }
    };
    if (n === 1) {
      const { c, dc, ac } = selected[0]!;
      for (let y = 0; y < c.rows; y++) for (let x = 0; x < c.cols; x++) block(c, y * c.stride + x, dc, ac);
    } else {
      for (let y = 0; y < this.mcusY; y++) for (let x = 0; x < this.mcusX; x++) for (const { c, dc, ac } of selected) {
        for (let v = 0; v < c.v; v++) for (let h = 0; h < c.h; h++) block(c, (y * c.v + v) * c.stride + x * c.h + h, dc, ac);
      }
    }
    if (eob || pos !== data.length || (byte & ((1 << remaining) - 1)) !== (1 << remaining) - 1) refuse('jpeg-entropy-incomplete-or-excess');
    for (const { c } of selected) for (let k = ss; k <= se; k++) c.planes[k] = al;
  }
  finish(): { frame: Frame; scans: number } {
    if (!this.frame || !this.scans || this.components.some(c => c.planes.some(p => p !== 0))) refuse('jpeg-scan-incomplete');
    this.tick();
    return { frame: this.frame, scans: this.scans };
  }
}
