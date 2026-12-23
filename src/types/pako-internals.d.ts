declare module 'pako/lib/inflate.js' {
  export class Inflate {
    err: number;
    msg: string;
    result: Uint8Array;
    onData(chunk: Uint8Array): void;
    push(data: Uint8Array): boolean;
  }
}

declare module 'pako/lib/deflate.js' {
  export function deflate(data: Uint8Array): Uint8Array;
}
