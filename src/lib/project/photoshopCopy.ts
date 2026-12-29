export const photoshopExportCopy = {
  drawnAsShown: 'Written the way it looks here. Its size, turn and adjustments can no longer be changed on their own in Photoshop.',
  mixedOtherwise: 'Photoshop mixes this layer with the ones below in its own way, so it can look different there.',
  smartObjectRasterized: 'The layer’s raster preview is exported. Smart Object structure is omitted from the PSD, and the embedded source is unavailable.',
} as const;

export const photoshopImportCopy = {
  fillInOpacity: 'Photoshop’s Fill became part of the layer’s Opacity, which looks the same.',
  fillPainted: 'This color fill came in as a painted layer. To change its color, fill it again.',
} as const;

export const photoshopSupportCopy = {
  unavailable: 'Photoshop support needs one online visit. Connect to the internet and try again.',
  retry: 'Retry',
} as const;
