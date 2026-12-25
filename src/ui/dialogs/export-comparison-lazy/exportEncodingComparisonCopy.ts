export const EXPORT_ENCODING_COMPARISON_COPY = {
  title: 'Compare Formats',
  pictures: ['Left picture', 'Right picture'],
  otherFormat: 'Format of the other picture',
  compareWith: 'Compare with',
  choose: 'Click a picture to export that one.',
  quality: (picture: string) => `Quality, ${picture.toLocaleLowerCase()}`,
  lossless: 'Keeps every pixel exactly as it is.',
  part: 'Middle of the photo',
  working: 'Making the picture…',
  failed: 'This picture could not be made. Choose another format.',
  close: 'Done',
};
