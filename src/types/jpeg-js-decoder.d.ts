declare module 'jpeg-js/lib/decoder.js' {
  const decode: (bytes: Uint8Array, options: {
    useTArray: true; formatAsRGBA: true; tolerantDecoding: false;
    maxResolutionInMP: number; maxMemoryUsageInMB: number;
  }) => { width: number; height: number; data: Uint8Array };
  export default decode;
}
