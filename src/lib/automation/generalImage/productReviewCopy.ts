const signed = (value: number) => value > 0 ? `+${value}` : String(value);

export const PRODUCT_REVIEW_COPY = {
  ranker: 'Use the device measurements alongside the contact sheet. Each listed measurement is available for every candidate.',
  geometry: (width: number, height: number, x: number, y: number) =>
    `Product silhouette change: ${signed(width)}% width, ${signed(height)}% height, centre ${signed(x)} px horizontally and ${signed(y)} px vertically.`,
  landmarks: (moved: number, resized: number, matched: number, displacement: number, width: number, height: number) =>
    `Of ${matched} matched part landmarks, ${moved} shifted and ${resized} changed size beyond tolerance. Largest changes: ${displacement} px in position, ${width}% in width and ${height}% in height.`,
  rim: (kind: 'rim' | 'base', before: number, after: number, inside: number, gain: number, interiorGain: number, samples: number) =>
    `${kind === 'base' ? 'Base seam' : 'Product edge fringe'}: 3 px band texture energy ${before.toFixed(1)} before and ${after.toFixed(1)} after, versus ${inside.toFixed(1)} inside the product. Largest local upper-decile increase ${gain} at the edge and ${interiorGain} inside (${samples} samples).`,
  paint: (share: number, pocket: number, count: number) =>
    `${share}% of sampled paint still matches the original colour, with up to ${pocket}% in a local patch (${count} samples).`,
  swatch: (error: number, count: number) =>
    `Median paint distance from the requested swatch is ${error.toFixed(1)} ΔE00 across ${count} samples.`,
  hardware: (share: number, count: number) =>
    `${share}% of sampled hardware changed hue or picked up a tint (${count} samples).`,
  contact: (before: number, after: number, peer: number | null, peers: number, samples: number) =>
    `Floor darkening directly below the product: ${before}% before and ${after}% after (${samples} columns).`
    + (peer === null ? '' : ` Nearby grounded objects: ${peer}% median darkening (${peers} objects).`),
};
