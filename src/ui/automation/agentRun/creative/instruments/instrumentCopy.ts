export const CREATIVE_INSTRUMENT_COPY = Object.freeze({
  title: 'Light Balance',
  balance: 'Region ↔ rest of photo',
  lift: 'Overall lift',
  scope: 'Changes the light inside the reviewed region and in the rest of the photo.',
  preparing: 'Preparing your preview…',
  ready: 'Preview ready',
  unavailable: 'This instrument is unavailable for the current photo.',
  insideValue: (value: number) => `Region ${value.toFixed(2)} EV`,
  outsideValue: (value: number) => `Rest of photo ${value.toFixed(2)} EV`,
});
