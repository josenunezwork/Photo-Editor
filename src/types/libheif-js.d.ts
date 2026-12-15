/** libheif's JavaScript glue; `foreignImageDecode.ts` narrows the module it returns. It starts synchronously when given the binary. */
declare module 'libheif-js/libheif-wasm/libheif.js' {
  const factory: (options: { wasmBinary: Uint8Array }) => unknown;
  export default factory;
}
