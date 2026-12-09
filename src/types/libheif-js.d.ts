/** The pre-bundled WebAssembly build of libheif; `foreignImageDecode.ts` narrows the module it returns. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  const factory: () => unknown;
  export default factory;
}
