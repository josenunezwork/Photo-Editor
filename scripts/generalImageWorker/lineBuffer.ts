/**
 * Splits a child's stdout into lines. A 5.6 MB answer arrives in 90 to 700 pieces: they are kept apart, each is searched
 * for the newline once, and they are joined once when it comes. Appending every piece to one string and searching that
 * string again copies the whole answer per piece (`indexOf` flattens it).
 */
export class LineBuffer {
  private pieces: string[] = [];
  /** Leading pieces already known to hold no newline. */
  private searched = 0;
  private held = 0;
  /** Bytes received and not yet returned as a line, newlines included. */
  get length(): number { return this.held; }
  push(chunk: Buffer): void {
    if (chunk.byteLength === 0) return;
    this.pieces.push(chunk.toString('latin1')); // one character per byte, so a piece may end anywhere
    this.held += chunk.byteLength;
  }
  /** The next whole line without its newline, or null until one is complete. */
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
