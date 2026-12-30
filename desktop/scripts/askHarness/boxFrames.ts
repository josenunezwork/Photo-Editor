/** How the runner and Electron speak over its standard input and output: one byte that says what it is, four of length, then the bytes. */
export const BOX_OPS = { start: 1, step: 2, end: 3, frame: 4, failed: 5, ready: 6 } as const;

export function packed(op: number, bytes: Uint8Array = new Uint8Array()): Uint8Array {
  const out = new Uint8Array(5 + bytes.byteLength);
  out[0] = op;
  new DataView(out.buffer).setUint32(1, bytes.byteLength);
  out.set(bytes, 5);
  return out;
}

/** Puts pieces of a stream together, and calls `take` for each whole message. */
export function frameReader(take: (op: number, bytes: Uint8Array) => void): (piece: Uint8Array) => void {
  const head = new Uint8Array(5);
  let filled = 0, body: Uint8Array | null = null, at = 0;
  return (piece) => {
    for (let from = 0; from < piece.byteLength || (body && at === body.byteLength);) {
      if (!body) {
        const some = piece.subarray(from, from + 5 - filled);
        head.set(some, filled); filled += some.byteLength; from += some.byteLength;
        if (filled < 5) return;
        body = new Uint8Array(new DataView(head.buffer).getUint32(1)); at = 0;
      }
      const some = piece.subarray(from, from + body.byteLength - at);
      body.set(some, at); at += some.byteLength; from += some.byteLength;
      if (at < body.byteLength) return;
      const whole = body;
      body = null; filled = 0;
      take(head[0]!, whole);
    }
  };
}
