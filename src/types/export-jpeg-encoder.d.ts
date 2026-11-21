declare module 'jpeg-js/lib/encoder.js' {
  const encode: (image: { width: number; height: number; data: Uint8Array }, quality: number) => { data: Uint8Array };
  export default encode;
}
