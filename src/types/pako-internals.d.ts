declare module 'pako/lib/inflate.js' {
  export function inflate(data: Uint8Array): Uint8Array;
}

declare module 'pako/lib/deflate.js' {
  export function deflate(data: Uint8Array): Uint8Array;
}
