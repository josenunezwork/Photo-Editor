// Keep chunks separate and search each once before joining: concatenating multi-MB chunks and calling indexOf repeatedly flattens V8 strings on every piece.
export class LineBuffer {
  private pieces: string[] = [];
  private searched = 0;
  private held = 0;
  get length(): number { return this.held; }
  push(chunk: Buffer): void {
    if (chunk.byteLength === 0) return;
    this.pieces.push(chunk.toString('latin1')); // Decode chunks as latin1 (one char per byte) so multi-byte sequences split across chunks are not corrupted before joining.
    this.held += chunk.byteLength;
  }
  next(): string | null {
    for (; this.searched < this.pieces.length; this.searched++) {
      const piece = this.pieces[this.searched]!, end = piece.indexOf('\n');
      if (end < 0) continue;
      const head = piece.slice(0, end), rest = piece.slice(end + 1);
      const line = this.searched === 0 ? head : [...this.pieces.slice(0, this.searched), head].join('');
      this.pieces.splice(0, this.searched + 1, ...(rest ? [rest] : []));
      this.searched = 0;
      this.held -= line.length + 1;
      return line;
    }
    return null;
  }
  clear(): void { this.pieces = []; this.searched = 0; this.held = 0; }
}
