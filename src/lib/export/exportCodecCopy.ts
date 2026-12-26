export const EXPORT_CODEC_COPY = {
  lossyWhite: 'Compression can make pixels near the edge off-white.',
  useWhitePng: 'Use PNG for Exact White',
  transparentFilled: (fill: 'white' | 'black') => `Transparent areas turn ${fill} in a JPEG.`,
  useTransparentPng: 'Use PNG to Keep Them',
  lossyTones: 'WebP compression can flatten subtle tones.',
  useLosslessWebp: 'Use Lossless WebP',
  losslessQuality: '100% · Lossless',
  losslessWebpEncoding: 'WebP lossless',
};
